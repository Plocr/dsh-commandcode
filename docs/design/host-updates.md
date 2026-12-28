# 宿主插件管理更新适配层设计

状态：随 0.15.0 宿主更新卡片接入。本文记录当前 `lib/host-updates.js` 的公开 API，以及它与现有 `/manage` 路由、GitHub Release 只读检查和客户端更新卡片的接入边界；不修改现有集成文件。

## 1. 结论与边界

- `lib/host-updates.js` 是只依赖注入 `pluginManager` 的适配层。`state()` 只调用 `listBundles` / `listVersions`，不发起安装、卸载、替换或重启；替换只在显式调用 `apply(version, options?)` 时交给宿主的 `updateBundle` 完成。
- 适配层不写 profile、package.json、锁文件或插件目录，不读取 API key，不持有模块级可变状态，也不创建定时器。
- 目前只接受宿主报告 `installed === true && update === 'registry'` 且可写的情况。Git、本地路径、release tgz 等安装返回 `not-registry-install`，继续使用 GitHub Release 只读检查或人工下载，不做隐式自动更新。
- 宿主真实执行替换时会按 HMR 能力卸载/重装插件；旧进程或进行中的请求可能消失。恢复旧版本由宿主负责，适配层只汇总宿主返回的 `restore` 信息。

## 2. 已核实的宿主服务契约

2026-12-28 通过 `cordis_inspect`（`host` / `Service` / `service: "pluginManager"`）核对运行中 DSH 宿主的签名：

```ts
listBundles(options?: { names?: readonly string[] }): Promise<BundleInfo[]>

listVersions(
  name: string,
  options?: { registry?: string | null },
  signal?: AbortSignal,
): Promise<PluginVersionList>

updateBundle(
  name: string,
  version: string,
  options?: {
    registry?: string | null
    spec?: string
    requestId?: string
    approvedBuilds?: string[]
  },
): Promise<{
  from: string
  to: string
  step: 'check' | 'remove' | 'install'
  result: ChangeResult
  restore?: ChangeResult
}>
```

相关类型的关键字段：

- `BundleInfo`：`name`、`version?`、`installed`、`availability: 'installation' | 'profile' | 'missing'`、`update?: 'registry' | 'git'`、`source?`、`readOnlyReason?: 'management-required' | 'unaddressable'`、`installTarget?`、`error?` 等。
- `PluginVersionList`：`status: 'listed'` 时包含 `versions`（每项含 `version`、`publishedAt?`、`tags`、`prerelease`、`deprecated?`、`bundle`、`incompatible?`）、`installed`、`omitted`、`registry`；`status: 'refused'` 时包含 `problem: 'not-updatable' | 'not-found' | 'network' | 'unknown'`、`reason`、`attempts`。
- `ChangeResult`：`changed`、`application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'`、`stage`、`target`、`restartReason?`、`warnings?`、`error?`；失败结果还可能带 `packageResult`（含 `output`、`logPath` 等）。
- 宿主说明：Registry 更新会先验证目标版本存在、声明 bundle、兼容当前 DSH 版本；失败或取消时撤销目标安装并恢复旧版本。Git 更新需要 `options.spec` 固定完整 commit；本适配层当前未接入 Git 更新。

## 3. `createHostUpdates` API

```js
import { createHostUpdates } from './host-updates.js'

const updates = createHostUpdates(ctx.get('pluginManager'), {
  name: 'dsh-commandcode',
  currentVersion,
  // versionLimit?: 1..50，默认 20
  // now?: () => number，默认 Date.now，用于返回新的 checkedAt 时间戳
})
```

同时导出 `compareVersions(left, right)`，用于严格的 SemVer 2.0 优先级比较（包含 prerelease；build metadata 被校验但不参与优先级）。非法版本输入会抛 `TypeError`。

### 3.1 构造与返回对象

- `name` 必须是合法 npm 包名（支持 `@scope/name`，总长不超过 214，禁止 `..`、空白、路径分隔和注入字符）；`currentVersion` 必须是严格 SemVer 字符串（不接受 `v` 前缀、前后空白、前导零数字段、空 prerelease/build 标识符）。
- 构造参数不合法时直接抛 `TypeError`，不带着无效包名或版本继续执行。
- 返回对象：

```js
{
  name,
  currentVersion,
  available, // 构造时是否发现具备 listBundles/listVersions/updateBundle 的 manager
  state,     // async () => Promise<HostUpdateState>
  apply,     // async (version, options?) => Promise<HostUpdateApplyResult>
}
```

`available` 是构造时快照；`state()` / `apply()` 每次调用都会重新检查 manager 方法是否可用。

### 3.2 `state()`：只读状态

无可用 manager 时不调用宿主任何方法，返回：

```js
{
  available: false,
  name: 'dsh-commandcode',
  currentVersion: '0.15.0',
  installedVersion: null,
  source: null,
  updateMode: null,
  versions: [],
  status: 'unavailable',
  reason: 'plugin-manager-unavailable',
  message: '当前 DSH 宿主未提供可用的插件管理服务，未执行更新。',
}
```

`reason` 分类：

| reason | 含义 |
| --- | --- |
| `plugin-manager-unavailable` | 宿主没有可用 `pluginManager`，或缺少三个方法之一 |
| `not-installed` | 找不到本包，或 bundle 行 `installed !== true` |
| `read-only` | 宿主给出 `readOnlyReason`（`management-required` / `unaddressable` 等） |
| `not-registry-install` | `update !== 'registry'`（Git、本地路径、tgz 等）；也用于映射 Registry 的 `not-updatable` |
| `network` / `not-found` / `unknown` | `listVersions` 返回 `refused` 的 problem，或读取异常归类 |
| `version-list-failed` / `state-read-failed` | 无法解析/读取列表或 bundle 时的兜底分类 |

读取流程：

1. `manager.listBundles({ names: [name] })`，精确取 `bundle.name === name` 的行；读取异常时返回分类 `reason` 与脱敏的 `refused.reason`。
2. 没有 bundle 行时返回 `not-installed`。
3. bundle 有非空 `readOnlyReason` 时返回 `read-only`，带上 `installedVersion`、`source`、`updateMode`、`readOnlyReason`（保留合法枚举，其余脱敏）与 `status: 'read-only'`，不请求版本列表。
4. bundle 的 `installed !== true` 时返回 `not-installed`，带 `status: 'not-installed'` 和来源摘要。
5. 只有 `update === 'registry'` 才继续调用 `manager.listVersions(name)`；其他模式返回 `not-registry-install` / `status: 'not-registry'`，不会请求版本列表，也不会调用 `updateBundle`。
6. `listVersions` 返回 `status: 'listed'` 时，把 `versions` 过滤、去重、按 SemVer 降序排序，截断到 `versionLimit`（默认 20，最多 50）；返回 `status: 'refused'` 或抛错时返回 `available: false` 的脱敏拒绝状态。

可用的 Registry 列表状态（成功字段）：

```js
{
  available: true,
  name: 'dsh-commandcode',
  currentVersion: '0.15.0',
  installedVersion: '0.15.0', // bundle.version 合法时取它，否则用 currentVersion
  source: 'registry',         // 或 git / tarball / installation / unknown（基于 update/source/installTarget 分类）
  updateMode: 'registry',     // 仅 'registry' | 'git' | null
  installed: true,
  availability: 'profile',    // installation | profile | missing | unknown
  status: 'listed',
  registry: 'https://registry.npmjs.org/', // string | null；字符串经脱敏，宿主不返回时省略
  versions: [
    {
      version: '0.16.0',
      publishedAt: '2026-12-30T00:00:00.000Z', // 可解析时规范化为 ISO，否则省略
      tags: ['latest'],                        // 最多 8 个、每个最多 32 字，已脱敏
      prerelease: false,
      bundle: true,
      deprecated: 'use [redacted] instead',    // 仅宿主提供时出现；字符串最多 160 字并脱敏，true 保留为 true
      compatible: true,
      // 宿主报告 incompatible 时改为：
      // compatible: false,
      // incompatible: true,
      // incompatibility: {
      //   runtimeVersion: '[redacted 前最多 64 字]',
      //   requirements: { 'dsh': '>=0.5.0' }, // 最多 12 项，key/value 已脱敏截断
      // },
      eligible: true, // bundle && compatible；仅表示可尝试更新，不构成宿主将接受的保证
    },
  ],
  versionLimit: 20,
  omitted: 0,          // 宿主 omitted + 本地因上限截断的数量（封顶 1,000,000）
  noUpdates: false,    // versions.length === 0 时为 true
  checkedAt: 1800000000000, // now() 的返回值，默认 Date.now 的数字时间戳
  refused: null,
}
```

版本条目规则：

- 只保留 `entry.bundle === true`、版本号严格符合 SemVer 且严格高于 `installedVersion` 的条目；重复版本去重；按 SemVer 降序排列，包含 prerelease 优先级。
- 不兼容版本不会被静默丢弃，而是保留并标记 `compatible: false`、`incompatible: true`、`eligible: false`；客户端据此禁用选择/更新。弃用说明同样保留并脱敏，供界面提示。
- `publishedAt` 只有在 `Date.parse` 可解析时才输出规范化 ISO；避免复制任意长字符串。
- `listVersions` 拒绝或异常时，`state()` 返回 `available: false`、`versions: []`、可映射到客户端提示的 `reason`，以及脱敏后的拒绝对象：
  - `refused.problem`：仅 `not-updatable` / `not-found` / `network` / `unknown`，非法值归纳为 `unknown`；
  - `refused.reason`：宿主 `reason` 或异常 message 经 `redact` 截断至 240 字；为空时用对应分类的固定中文兜底；
  - 例如 `problem: 'not-updatable'` 会映射为兼容既有客户端的 `reason: 'not-registry-install'`，同时 `refused.problem` 保留 `'not-updatable'`。
- 不返回 `attempts` 原始数组，也不返回宿主 `error.diagnostic` 的整段文本；列表阶段不返回任何安装日志。

### 3.3 `apply(version, options?)`：委托宿主替换

执行顺序：

1. manager 不可用时返回统一失败摘要，`reason`/`code` 为 `plugin-manager-unavailable`，不会访问宿主。
2. 校验 `version` 为严格 SemVer；非法返回 `invalid-version`，不调用宿主，`to: null`。
3. 只接受严格高于 `currentVersion` 的版本；等于或更旧返回 `not-newer`（带 `from` / `to`），不调用宿主。
4. 校验 `options`：必须为普通对象（原型为 `Object.prototype` 或 `null`，不能是数组/类实例）；只允许自有键 `acceptUnverified`，若提供则必须是布尔值；否则返回 `invalid-options`，不调用宿主。
5. 若实例已有 `apply` 正在等待宿主（实例内 `applying` 标志），返回 `busy`。
6. 默认情况下重新调用 `state()`，目标必须精确出现在当前 `versions` 中；否则返回 `not-listed`，不调用 `updateBundle`。若列表中的目标为 `compatible: false` / `incompatible: true`，返回 `incompatible-version`，不调用 `updateBundle`。弃用版本允许更新，但成功/失败摘要会追加一条脱敏的弃用提示 warning。
7. `options.acceptUnverified === true` 是显式的宿主侧逃生口，可跳过第 6 步的列表归属与兼容性预检，用于调用方已经在别处验证过目标版本的场景；它仍强制执行 SemVer 和“必须更新到更新版本”检查。`/manage` 不转发任何客户端选项，浏览器不能打开此逃生口。
8. 通过后调用 `manager.updateBundle(name, requestVersion)`（当前仅传两个参数，不转发 `registry` / `spec` / `requestId` / `approvedBuilds`）；适配层不自行删除/安装。
9. 把宿主 `PluginUpdateResult` 收敛为脱敏摘要；任何异常转成稳定分类与固定中文提示，不把原始堆栈、诊断或日志直接交给调用方。

统一的 `apply` 返回摘要字段：

```js
{
  ok: false,                  // application 为 'applied' 或 'restart-required' 时才为 true
  reason: '...',              // 失败时的稳定分类（既有客户端字段）
  code: '...',                // 与 reason 相同的稳定分类（新增别名）
  message: '...',             // 固定中文提示；状态拒绝时来自 state().message，绝不含原始密钥/日志
  from: '0.15.0',             // 宿主返回的合法 SemVer，回退 currentVersion / state().installedVersion
  to: '0.16.0',               // 合法请求版本；非法版本输入时为 null
  step: 'install',            // 宿主 step 仅允许 check | remove | install，否则 null
  application: 'applied',     // applied | restart-required | overridden | failed | cancelled，否则 null
  restartRequired: false,     // application === 'restart-required'
  cancelled: false,           // application === 'cancelled'，或异常归类为 cancelled
  restored: false,            // 宿主返回 restore 且恢复结果确认成功
  warnings: [],               // 已脱敏、去重，最多 8 条、每条最多 180 字
  // 可选：restore / refused / restartReason
}
```

成功与宿主返回 `restore` 时：

- `ok: true`（`application` 为 `applied` 或 `restart-required`），`message` 为成功提示；`restart-required` 提示需要重启 DSH 才能生效。
- 宿主返回 `restore` 对象时附加 `restore: { application, changed, restartRequired, restored }`；`application` 仅接受宿主 `ChangeResult.application` 枚举，否则为 `'unknown'`。
- `restored` 仅在 `restore.application` 为 `applied` / `restart-required`，或缺少 application 但 `changed === true` 时为 `true`；若宿主返回了 `restore` 但无法确认成功，`restored: false` 且追加一条“旧版本恢复也未确认成功，请重新打开 DSH 核对当前版本”的 warning。
- 宿主提供合法的 `restartReason` 时保留（`no-hmr` / `package-moved` / `host-module` / `unmanaged-plugin` / `module-comparison`）；该字段当前客户端不展示。

宿主返回 `failed` / `cancelled` / `overridden` 时：

- `ok: false`；`reason`/`code` 取值顺序：
  - `application: 'cancelled'` → `cancelled`；
  - `application: 'overridden'` → `overridden`；
  - 否则从 `result.error.code` 白名单映射（如 `incompatible-version`、`not-bundle`、`not-removable`、`bundle-in-use`、`stale-approval`、`unsupported-platform`、`unexpected-package`、`stop-profile`、`permission`、`not-found`、`network`、`cancelled`、`busy`），未知 code 归为 `update-failed`。
- `message` 为固定中文提示，不复述宿主 `diagnostic`；`warnings` 从 `result.warnings` 与 `restore.warnings` 脱敏去重收集（含已选弃用版本提示）。
- 抛出异常时，同样返回统一摘要（`from: currentVersion`、`to: requestVersion`、`step/application` 为 `null`），`reason`/`code` 从 `error.code` 映射（含 `plugin-manager/` 前缀剥离、AbortError 归为 `cancelled`、超时/网络错误归为 `network`），未知错误归为 `update-failed`；异常原文/堆栈不返回。

### 3.4 生命周期、并发与脱敏边界

- 模块没有模块级可变闭包变量或定时器，不保留跨请求状态；插件被宿主卸载后没有需要清理的适配层资源。
- 实例内部有 `let applying = false` 防重入：同一实例在等待 `state()` 或 `updateBundle` 期间收到第二次 `apply` 会得到 `reason/code: 'busy'`。它不持全局锁，避免宿主卸载插件后留下死锁。
- 当前 `/manage` 每个请求都会调用 `hostUpdateService()` 创建新实例，因此该实例内标志不跨 HTTP 请求加锁；重复点击由客户端 pending 引用和宿主 `updateBundle` 自身约束阻止。若未来将服务提升为插件生命周期内单例，这个标志会覆盖并发请求。
- 真实更新时插件可能先被卸载，旧路由/旧进程可能消失。请求失败或页面中断后应重新打开 DSH，再查询 `host-update-state` 确认版本；不能假设更新完成后旧插件闭包仍存在。
- 脱敏函数 `redact` 处理：ANSI 控制序列、PEM 私钥块、`github_pat_` / `gh*_` / `npm_` / `sk-` / `pk-` token、AWS/AIza/Slack/JWT、Bearer/Basic 凭证、URL userinfo、查询参数和赋值式 token/password/auth、折叠空白并截断到上限。
- 绝不返回：`packageResult.output`、`packageResult.logPath`、`PluginVersionList.attempts`、完整异常对象、宿主 `error.diagnostic` 或安装日志。`apply` 的 `message` 一律是代码对应的固定中文提示；`state` 的 `refused.reason` 是唯一保留的宿主自由文本，但仍经脱敏并截断 240 字。

## 4. 现有桥接与客户端接入方案

以下片段记录当前接入方式；本次文档任务不修改这些文件。

### 4.1 `lib/index.js`：`manage` 动作与宿主服务创建

```js
const hostUpdateService = () => createHostUpdates(ctx.get('pluginManager'), {
  name: PLUGIN_PACKAGE_NAME,       // package.json 的 name: 'dsh-commandcode'
  currentVersion: PLUGIN_VERSION,  // 当前包版本，不直接由适配层读取 package.json
})

// inside manage(body):
if (action === 'host-update-state') return await hostUpdateService().state()
if (action === 'host-update-apply') {
  const version = typeof body.version === 'string' ? body.version.trim() : ''
  if (version === '' || version.length > 80) throw new TypeError('version is required')
  // 适配层的 ok 与 bridge 的 { ok, value } 信封同名，故放进具名字段，
  // 保证失败/恢复摘要能原样到达客户端，而不是被 bridge 当成错误吞掉。
  return { update: await hostUpdateService().apply(version) }
}
```

当前 `/manage` 的 apply 动作只转发 `version`，不会把客户端 body 里的其他字段传给适配层；因此 `acceptUnverified` 只能由受信任的宿主侧代码显式调用。

### 4.2 `lib/bridge.js`：`/manage` POST 路由

`makeBridgeRoutes` 在传入 `deps.manage` 时注册 `/manage`：

```js
...typeof deps.manage === 'function' ? [route('/manage', (body) => deps.manage(body))] : [],
```

- 路径为 `/api/dsh-commandcode/manage`，`kind: 'exact'`、`auth: 'required'`；
- 统一 `route` 只允许 POST，拒绝无认证 Peer，读取 JSON 对象 body，并将 handler 返回值包装成 `{ ok: true, value: result }` 或 `{ ok: false, code, message }`；
- `sendJson` 设置 `application/json; charset=utf-8` 与 `Cache-Control: no-store`。

浏览器继续使用现有 `callBridge('/manage', { action, ... })`；`callBridge` 把非 200 / `ok:false` 转为带 `code` 的 Error。

### 4.3 `src/client`：宿主更新卡片

现有控制器动作：

```js
hostUpdateState: () => request('host-update-state'),
hostUpdateApply: async (version) => {
  const result = await request('host-update-apply', { version })
  return result?.update ?? result
},
```

客户端当前行为：

1. 点击“检查 npm 更新”调用 `host-update-state`，结果放入 `hostUpdateCheck`；若 `result.available === true`，选中 `versions[0]?.version`。
2. `result.available !== true` 时按 `result.reason` 显示提示：
   - `plugin-manager-unavailable`：宿主未提供插件管理；
   - `not-registry-install` / `not-installed`：非 npm Registry 安装，提示走 GitHub Release / tgz；
   - `read-only`：宿主插件管理只读；
   - `network` / `not-found` / `unknown` / `version-list-failed`：检查注册表失败；
   - 其他原因回退通用失败提示。
3. `available === true && versions.length === 0` 时显示“宿主显示已是最新 v…”。
4. `available === true && versions.length > 0` 时：
   - 用适配层的降序 `versions` 渲染下拉框，显示 `v<version>`，附加 `latest` 与 `prerelease` 标记；
   - `entry.incompatible === true` 的选项禁用并显示不兼容提示；
   - `entry.deprecated` 非空时显示 npm 弃用说明（当前适配器输出脱敏字符串，`true` 时禁用按钮）；
   - 点击“通过宿主更新到 v…”前用 `hostApplyPending` 防重复提交，调用 `host-update-apply` 并传入当前选择版本。
5. 更新结果：
   - `answer.ok === true`：显示成功标签（`answer.to ?? apply.version`）；`answer.restartRequired === true` 时追加“需要重启 DSH 后生效”；
   - `answer.restored === true`：显示宿主已恢复旧版本；
   - 否则显示失败提示并附带 `answer.reason ?? 'update-failed'`（适配层同时提供的 `code`/`message` 暂未被现有客户端直接显示）；
   - 请求本身失败（桥接连不上/页面收到非预期响应）时显示桥接失败。卡片提示插件可能暂时卸载或重载，页面若中断请重新打开 DSH 确认版本。
6. 适配层新增字段（`updateMode`、`compatible`、`eligible`、`incompatibility`、`restored/restore` 等）是向后兼容的附加信息；现有客户端继续依赖 `available`、`reason`、`installedVersion`、`versions[].version/tags/prerelease/incompatible/deprecated`、`answer.ok/to/restartRequired/restored/reason`。

### 4.4 `lib/update-check.js`：只读 GitHub Release fallback

宿主更新与 GitHub 更新检查是两条独立路径：

```js
if (action === 'check-update') {
  return await checkForPluginUpdate({ currentVersion: PLUGIN_VERSION })
}
```

- `checkForPluginUpdate` 只 `GET` `Plocr/dsh-commandcode` 的 GitHub Releases latest API，带超时、无 GitHub 凭证；只读取版本和经过校验的 HTTPS release/asset 链接，不下载、不安装、不覆盖、不重启。
- 它返回 `update-available` / `up-to-date` / `current-newer` / `no-release` 或稳定错误码（`network`、`rate-limited`、`http-error`、`invalid-response`、`invalid-release`、`invalid-current`）；不会触碰本地 profile 或 npm Registry。
- 客户端更新卡片下方继续保留 GitHub 只读检查按钮和“查看发布说明 / 下载发行包”链接。宿主状态返回 `not-registry-install`、`not-installed`、`read-only`、`plugin-manager-unavailable` 或 Registry 检查失败时，用户仍可使用该只读 fallback；提示文案与卡片一致。
- 对 release tarball / 本地链接 / Git 安装，宿主 `updateBundle` 路径不可用或被宿主拒绝，GitHub Release fallback 是实际可用的发现与人工升级路径。

## 5. 测试覆盖与已运行验证

测试文件 `tests/host-updates.test.mjs` 使用 fake `pluginManager`，不访问网络，不写 profile。当前 9 项测试覆盖：

- 无可用 manager：`available === false` / `reason === 'plugin-manager-unavailable'`，且不调用宿主；apply 返回失败分类与 `message`；
- 非 Registry 安装（Git）、未安装、只读：返回 `not-registry-install` / `not-installed` / `read-only`，Git 时不请求版本列表；
- Registry `listed`：只保留更新版本、去重、降序（最多 20 项）；标签/弃用说明脱敏；`incompatible` 保留标记；
- `refused` 与读取异常：返回分类后的 `reason` 与脱敏消息，不泄漏 URL 密码或 Bearer/token；
- `apply` 成功：调用 `updateBundle(name, version)`，返回成功摘要，不返回安装日志；
- `apply` 失败且宿主返回 `restore`：返回 `ok:false`、分类原因、`restored:true`、`restore.changed` 与脱敏 warnings，不泄漏 `packageResult.output` 或 `diagnostic`；
- invalid / older / unlisted 版本：在调用 `updateBundle` 前拒绝；`acceptUnverified: true` 仅作为显式选项绕过列表检查；
- 抛出的宿主错误归类、`restart-required`、`cancelled` 结果摘要与脱敏；
- `compareVersions` 的 SemVer / prerelease 比较与非法输入抛错。

此外，`tests/plugin.test.mjs` 新增 1 项 **host-update bridge 集成测试**：通过 `/manage` 的 `host-update-state` / `host-update-apply` 与 fake `pluginManager` 验证桥接转发、成功摘要与拒绝旧版本；全量离线为 **796 tests / 114 suites / 796 pass**（其中 plugin 83 项）。

本地验证命令与结果：

```powershell
node --test --test-timeout=60000 tests/host-updates.test.mjs
```

9 项适配层测试通过、0 失败；bridge 集成测试 1 项通过（Windows Node 24.15.0，fake manager；0.16.0 已把该 fixture 更新为 scoped 包名和新版本）。它们验证适配层与桥接转发，**不是**真实 npm Registry / `updateBundle` 集成测试；本地最终 tarball 隔离宿主验证（0.15.0 当时：DSH 0.4.0-rc.1 58 项；0.3.0-rc.2 与 0.4.0-rc.1 `--no-ui` 各 21 项；0.16.0：本地 packed `--no-ui` 21 项）也不包含真实 npm 更新。0.16.0 已在临时 profile 实测 `dsh plugin add @plocr/dsh-commandcode@0.16.0` 与 `--dump-config`，但真实宿主 `pluginManager.updateBundle` 的 npm 端到端更新/回滚仍未验证。未新增并发/options 白名单的独立测试，但代码路径保留在适配层中供后续扩展。

## 6. npm 包名、认证与真实验证缺口

以下第 1–3 条保留 0.15.0 时点的缺口记录；0.16.0 已解决包名和 npm 发布，真实宿主更新/回滚仍需单独验证：

1. **包名（0.15 时点）**：当时 `package.json` 的 `name` 是 `dsh-commandcode`，没有改为 scoped 名称。0.16.0 已改为 `@plocr/dsh-commandcode`，`cordis.patch.yml` 行名同步更改，适配层仍使用传入的 `PLUGIN_PACKAGE_NAME`（现在自动读取 scoped 包名）。
2. **npm 认证（0.15 时点）**：当时 `npm whoami` 为 `ENEEDAUTH`，全部测试使用 fake `pluginManager`。0.16.0 已通过真实 GitHub `NPM_TOKEN`（限 `@plocr` scope）发布到 npm 并成功发布 provenance；本地一次性临时 npmrc/token 文件在发布后删除，不进入仓库。
3. **npm 归属（0.16.0 已解决）**：`@plocr/dsh-commandcode@0.16.0` 由本项目发布，`latest: 0.16.0`、`gitHead: 834e547bbd17b8fa8ea3cbbf77f809adf2d5d393`，npm 拉取的 tarball 与 GitHub Release 附件 SHA-256 相同（2,245,929 bytes / `b85e2f8d…7029`）。无 scope 的 `dsh-commandcode@0.3.0`（维护者 `code_tin`）仍属于另一个项目，不能作为本插件的更新来源。0.15.0 当时未发布 npm 包（npm job 实际跳过）；0.16.0 的 `pluginManager.updateBundle` 真实更新/回滚仍未实测，因此不能用 `acceptUnverified: true` 直接信任未经验证的版本。
4. **真实宿主生命周期仍未完整执行**。0.16.0 已实测 `dsh plugin add @plocr/dsh-commandcode@0.16.0` 与 `--dump-config`；但 HMR 触发的插件卸载/重载、真实 `updateBundle` 替换、`restore` 回滚、`restart-required` 重启提示、页面在更新过程中断后的行为，仍需要一个已安装为 Registry 依赖且真实执行更新的 profile 才能验证。
5. **Git 更新尚未接入此适配层**。宿主签名支持通过 `options.spec` 锁定完整 commit 更新 Git 安装，但当前 `host-updates.js` 只处理 `update === 'registry'`；Git/本地/压缩包安装返回 `not-registry-install`，使用 GitHub Release 只读 fallback 或人工安装，这是有意缩小的安全范围。
