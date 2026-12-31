# 多账号凭据池设计（P1）：现状边界、已实现模块与接线方案

> **0.17.0 更新（按套餐分组的账号选择器）**：
> `lib/index.js` 按账号探测只读账户接口，缓存/持久化身份、套餐（Go / GOAT / Pro / Max）与各自 5 小时/每周/月度额度；
> `account-pool add-account` 只填 API Key 即可校验并自动生成名称/ID/凭据引用，`import-current` 自动导入当前主账号。
> 账号池按套餐分组：`multi-account-host getAccountSource(account)` 对非当前套餐组返回 `null`，当前组合路由只注册当前组
> 账号，`commandcode-pool` 内的自动换号因此严格限定在同套餐组；`account-pool select` 切换组时更新插件 `plan`、重建当前组
> 路由并按需同步模型源，若当前模型不在目标组则自动选择可用模型并返回 `modelSwitch` 提示。
> 全局 `/usage` **不聚合**，只返回当前选中账号自己的报告；侧栏、底栏与总览显示单个账号独立额度。顶部原“刷新用量”按钮
> 改为多账户入口，按套餐列出账号及其独立额度；设置页只做账号管理，新增账号只有一个 API Key 输入框。
>
> 多账户激活时，模型选择器只显示 `commandcode-pool` 分组，DSH「设置 → 模型」仍保留官方生成的 pi-ai 供应商行供核对路由；
> 仅隐藏内部 `commandcode-pool-acct-*` 账号路由。
> `getAccountSource` 的套餐分组过滤、`accountSupportsModel`、Go/标准适配器、`skipMissingCredentials`、失败回滚与
> `unauthorized` 自动恢复均已接入。下方 0.15 原型状态块与 10.3 缺口保留为历史记录。
> `lib/index.js` 现已改用 `getSourceProfiles`，把当前套餐已生成的 openai / anthropic / responses 三套源 profile
> 全部交给多账户宿主；组合路由合并并去重模型目录，调用时按模型归属源转到对应协议的内部账号路由。

> **Post-0.15 main 更新（宿主集成原型）**：在 [`lib/multi-account-router.js`](../../lib/multi-account-router.js)
> 之上新增 [`lib/multi-account-host.js`](../../lib/multi-account-host.js)，并已以**默认关闭**方式接入
> `lib/index.js`：通过 `manage` 的 `account-pool` action 显式启用/配置账户池后，为每个 enabled 账号用
> `piAiProviders.register(provider, profile)` 注册内部 pi-ai 路由（仅把 `apiKeyEnv` 换成该账号的
> credentialRef，不保存/记录密钥），再以 `llm.registerAdapter(['commandcode-pool'], adapter)` 暴露组合路由。
> 组合 adapter 的每次 stream 里，路由通过 `account-pool.select()` 选号并调用宿主 `llm.stream()` 走对应内部
> pi-ai 路由；只有尚未产生任何可见输出（非 `usage`/`finish` chunk）且上游为显式账号拒绝
> （RATE_LIMIT / QUOTA / AUTH）时才换下一个账号，已输出后不重放，非账号失败不重试/不换号；
> 失败 attempt 的 usage 丢弃，成功 attempt 的 usage 在 finish 前原样输出；组合路由声明零宿主重试
> （`MULTI_ACCOUNT_RETRY_POLICY`）。宿主模块还支持可选的 `getSourceProfiles()` 多协议源 profile 组合
> （openai/anthropic/responses 合并目录、按模型归属 source 路由、每账号每 source 一条内部路由；默认单
> `getSourceProfile()` 行为不变）。缺失选中账号凭据默认仍直接 `MISSING_CREDENTIAL`（零上游、不回落、池状态
> 不变）；router 与 host 提供默认关闭的 `skipMissingCredentials` opt-in，启用后仅在首个请求前用 pool 的
> `availability.accounts[id]=false` 仅为本次请求排除不可用凭据账号并尝试下一个 ready/eligible 账号，不记录
> 账号失败、不选择禁用/冷却/未授权账号、不泄露旧/新密钥；全部候选都不可用时仍返回 `MISSING_CREDENTIAL`。
> 源 profile 带字面凭据头（Authorization/x-api-key 等）时多账号 fail-closed；sync 进行中被 dispose 不再注册
> 任何路由。`tests/multi-account-router.test.mjs` 14 项 + `tests/multi-account-host.test.mjs` 14 项
> （13 项 host 模块 + 1 项经 `apply`/`/manage` 的接线测试）通过；`tests/account-pool.test.mjs` 29 项不变。
> 仍**没有账号池 UI、没有账号级模型选择/冷却展示、没有用两条真实 Command Code 凭据验收 429/quota/AUTH**；
> 宿主的 `llm.listProviders()` 与 configurable-provider 目录仍会列出内部账号路由（宿主 0.4.0-rc.1 无隐藏/
> 别名扩展点）；`getSourceProfiles` 与 `skipMissingCredentials` 在 host 模块内已实现并测试；0.16.2 后 `lib/index.js`
> 已接入 `skipMissingCredentials: true` 与按账号 `getAccountSource`（见顶部更新；该句保留为 0.15 原型时点记录）。详见第 9、10 节；以下原始状态块
> 保留为 0.15.0 时点记录。

> 状态：**纯逻辑模块与测试已落地，尚未接入运行时**。本次只编写/维护：
> [lib/account-pool.js](../../lib/account-pool.js)、
> [tests/account-pool.test.mjs](../../tests/account-pool.test.mjs) 与本文件。
> 未修改 `lib/index.js`、`lib/pi-ai.js`、`lib/usage.js`、`src/client/*`、`README*`、`package.json`、`CHANGELOG.md` 或既有文档；没有 commit/push。
>
> 结论先行：在本次检查的 DSH 版本里，现有 `llm-pi-ai` 配置只能为每条 provider route 指定**一个** `apiKeyEnv`，宿主在每个流调用开始时解析该引用一次并把凭据冻结到本次调用；账号级失败（429/quota/401/403）都在同一个流内产生，插件拿不到“换一个账号再发”的流内回调。因此，**不能只靠现有 provider 配置、请求头钩子或重试策略直接实现“流开始前选账号 + 429/quota 后自动切下一账号”**。需要宿主扩展点（推荐）或自建 provider/adapter 包装层。详见第 3、6 节。

## 1. 调查依据

以下事实来自本机 Desktop 安装（`E:\DSH-Desktop\resources\app.asar\dsh`）中运行版本的 README 与源码，以及本仓库现有实现：

- `@deepseek-ai/dsh@0.4.0-rc.1`
- `@deepseek-ai/dsh-llm-pi-ai@0.4.0-rc.1`
- `@deepseek-ai/dsh-credentials@0.4.0-rc.1`
- `@deepseek-ai/dsh-llm-retry@0.4.0-rc.1`
- 本仓库 `lib/index.js`、`lib/pi-ai.js`、`lib/usage.js`、`lib/model-management.js`、`lib/recovery.js`、`src/client/controller.js`、`src/client/components.js`

宿主包位于 `app.asar` 内，下文以“包名 + 文件”标注出处；仓库文件使用相对路径。

## 2. 现有架构事实

### 2.1 `llm-pi-ai` 是“每条 route 一个 `apiKeyEnv`”的配置发布目标

本插件不是 LLM adapter。`lib/pi-ai.js` 把 provider 配置写进第一方插件 `llm-pi-ai` 的 settings section：

- `LLM_PI_AI_NS = 'llm-pi-ai'`（`lib/pi-ai.js:32`）。
- `buildRouteProfile()` 生成带 `apiKeyEnv`、`displayName`、`api`、`baseURL`、`models` 等字段的 profile（`lib/pi-ai.js:205-222`）。
- 一条 profile 的 `apiKeyEnv` 只是一段字符串，例如 `COMMANDCODE_API_KEY`；它不能是数组，也没有“账号池/回落引用列表”字段（`lib/pi-ai.js:205-214`；DSH `dsh-llm-pi-ai` README “Configure provider routes” 字段表也只列出单个 `apiKeyEnv`）。
- `refreshOps()` 对已有 route 保留读者手写的 `apiKeyEnv`（仅当缺失或为空时才写入生成的默认值，`lib/pi-ai.js:337-341`），但同样只有一个引用。
- `syncPlan()` 为 `openai` / `anthropic` / `responses` 三个协议槽各生成一条 route profile（`lib/pi-ai.js:807-853`），它们默认共享 `cfg.targetApiKeyEnv`。因此现有插件发布的所有“Command Code”route 在凭据维度上等价于同一个账号。

DSH `dsh-llm-pi-ai` README 的 Implementation 一节也说明：一个 route 的 `apiKeyEnv` 通过 credential seam 解析，作为该请求的 `apiKey` option 传给 pi-ai；profile 是一个不可变快照，配置变化会构建新 collection，已经开始的请求不会中途换配置（`dsh-llm-pi-ai/README.md:180`）。

### 2.2 宿主对 `apiKeyEnv` 的解析时机与冻结语义

宿主 `@deepseek-ai/dsh-llm-pi-ai/src/index.ts:175-211` 的 `resolveApiKey(provider, profile)`：

1. 取 `profile.apiKeyEnv`；
2. 调用 `ctx.credentials.resolve(ref)`（无 seam 时读 launch environment）；
3. 命中空值抛 `MISSING_CREDENTIAL`，格式非法抛 `INVALID_CREDENTIAL`，**不会因为引用缺失而回退到其他凭据**；
4. 返回单个 `apiKey` 字符串。

`@deepseek-ai/dsh-llm-pi-ai/src/adapter.ts:420-447` 的流路径显示：

- 一次 stream 调用在第一个 `await` 之前捕获 profile、model 与 models collection 快照；
- 调用 `this.config.resolveApiKey(options.provider, profile)` 得到本次请求的 `apiKey`；
- 该 `apiKey` 随后传入 `snapshot.models.streamSimple(model, context, { ...profileOptions(profile, reasoning, apiKey), ... })`；
- README（`dsh-llm-pi-ai/README.md:317-318`）与 adapter 注释进一步说明：失败事实来自本次流最后收到的 provider response，SDK 自身重试被关闭，可见重试由上层重试执行器负责。

这意味着：

- **不是每次模型 step 自动轮询池子**：只有配置里的那个 `apiKeyEnv` 被解析一次。
- 若要换账号，必须让下一次 stream 调用使用不同的 `apiKeyEnv`（改 settings）或在更外层提供新 profile/adapter；在同一个流内无法由现有 `llm-pi-ai` 改选凭据。
- 修改 `llm-pi-ai` settings 的 `apiKeyEnv` 是**全局 route 配置**且改变需要经过 settings 更新与快照重建；它不适合作为并发请求间的账号状态容器。

### 2.3 失败分类与重试：现有链路不会自动切账号

- 宿主 `dsh-llm-pi-ai/src/stream.ts:76-99` 把 provider 流错误分类为稳定代码：`401/403 → AUTH`，`quota` 文案或 `insufficient_quota` 等 → `QUOTA`（`ACCOUNT_QUOTA` 另属账号余额类），`429`/`rate limit` → `RATE_LIMIT`，`400/413` → `INVALID_REQUEST`，`5xx` → `SERVER` 等。分类结果在本次 stream 的终止 `error` chunk 里返回，而不是一个可在发送前阻止计费的同步钩子。注意宿主先判 quota 文案、再判 `429`，因此 `QUOTA` + status 429 应保持 quota 分类。
- `@deepseek-ai/dsh-llm-retry` 在 **agent 的 durable step 边界** 通过 `agent/request-finish` waterfall 决定是否重试；重试是重新运行同一失败 step，**保留同一个 provider**，并且 README 明确提示“Each retry is another billed provider request”（`dsh-llm-retry/README.md:12, 50, 54, 72, 119`）。
- `dsh-llm-retry` 的 normal 默认重试代码包括 `RATE_LIMIT`，不包括 `QUOTA` 与 `AUTH`；always 模式则连永久失败也重试（`dsh-llm-retry/README.md:50, 133`）。
- 本插件写入 `llm-pi-ai` 的 `COMMAND_CODE_RETRY_POLICY`（`lib/pi-ai.js:63-68`）把 `RATE_LIMIT` 列为可重试（最多 8 次），但没有“重试前换一个 `apiKeyEnv`”的语义。它只处理传输/限流等临时失败，并不能替代账号池切换。
- 本插件现有 `lib/recovery.js:493-567` 也监听 `agent/request-finish`，但只用于“上下文过大时裁剪/压缩后 retry”，并不是账号路由层。

因此：**失败发生后要切到下一账号，只靠现有 `llm-pi-ai` 的 profile + `dsh-llm-retry` 不够**。特别是把“读到失败后改全局 `apiKeyEnv`、指望下一次 retry 使用新 key”做成插件行为，会有以下问题：

- 没有可靠的“先更新 settings 再让 retry 使用新快照”的顺序保证（`llm-retry` 与其它 `agent/request-finish` 监听器的 waterfall 顺序决定行为）；
- 会把全局 route 切走，影响并发中的其他请求；
- 不区分“首包前失败（可安全换号）”与“已经输出部分文本后失败（重放会重复计费/重复输出）”；
- 仍绕不开每个 retry 是新的、会重新计费的 provider request 这一事实。

### 2.4 credentials seam：引用名与密钥分离

`@deepseek-ai/dsh-credentials` 的约定（README 与 `src/index.ts`）：

- reference 是环境变量形状的 POSIX 标识符：`REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/`（`dsh-credentials/src/index.ts:21`）；
- `ctx.credentials.resolve(ref)` 每次按需返回 `{ value, source }`，不在 consumer 侧跨操作缓存（README `:54-58, 115-117`）；
- `describe(ref)` 只返回 `{ configured, source?, writable, masked? }`，不返回值；
- 配置只保存引用名，密钥值留在 credential provider；stored value 优先于 launch environment（README `:97-99`）。

本模块的 `validateCredentialRef()` 使用与 DSH 相同的正则，并在入口处拒绝空串、空格、控制字符、斜杠以及 `sk-...` 之类非引用形状的值，避免把 inline secret 误当引用写进配置。

### 2.5 现有插件与客户端的账号/模型偏好现状

- **单账号配置**：本插件 config schema 只有一个 `targetApiKeyEnv`（`lib/index.js:317-320`，默认 `COMMANDCODE_API_KEY`），以及单 key 的 `apiKey` secret 输入（`:302-307`）。
- **单 key 写入**：`saveApiKey()` 校验后调用 `credentials.set(envName, checked.value)` 写入同一个 `envName`（`lib/index.js:661-706`）；`clearApiKey()`/`verifyApiKey()` 同理（`:709-749`）。`keyState()` 的 `verified` 绑定也以 `envName + fingerprint` 为键（`:597-653`）。
- **单 key 解析**：`resolveKey(envName)` 按操作解析（`lib/index.js:575-585`），用于读取用量和同步后的 route probe（`:1219-1247, 1945`）；生成 route 时 `apiKeyEnv` 取 `carried.apiKeyEnv ?? cfg.targetApiKeyEnv`（`:1234`）。
- **route 生命周期**：插件监听 `ctx.on('llm/adapters-updated', ...)` 只做生成 route 的恢复（`lib/index.js:859-863`），没有 provider/adapter 层的请求前或请求后回调。
- **用量读取**：`lib/usage.js` 的只读 account endpoint 请求把“所有路径均返回 401/403”归类为 `blocked: 'invalid-key'`，全 429 归类为 `blocked: 'rate-limited'`，全 402 归类为 `blocked: 'quota-exhausted'`，不发送模型请求；混合失败不命名原因，失败响应体也不读取配额文案。它仍没有生成请求级 429 感知，也不参与生成流选号或重试。
- **HTTP 管理面**：客户端通过 `/manage` 的 `action: 'api-key'` 做 `save`/`clear`/`verify`（`lib/index.js:1858-1869`；`src/client/controller.js:438-495`），一次只操作单个 key，不回显 key；没有账号列表或池管理 UI。
- **模型偏好**：`lib/model-management.js` 的 `modelPreferences` 只支持 `favorite`、`hidden`、`reasoningPreset`、`reasoningEfforts`、`contextWindow`、`maxTokens` 等偏好字段（`:6, 50-80`）。`favorite/hidden` 与 `onlyFavorites` 在同步时决定**哪些模型 id 被发布**（`:83-120`；`lib/index.js:1841-1849`；`src/client/controller.js:1209-1227`），而不是“同一模型请求由哪个账号承接”。客户端的 `commandcode-*` 模型选择器装饰只基于 provider id 渲染标签（`src/client/components.js:2961-2981`）。
- **手动改 route**：现有 `lib/pi-ai.js:337-341` 会保留用户手动改过的 `apiKeyEnv`，但生成流程本身没有任何“多账号”概念；改单个字段无法表达冷却、优先级或模型明细路由。

## 3. 可行性边界

### 3.1 直接接入现有 `llm-pi-ai` 能做到/不能做到

**无需改宿主、只改配置即可做到的有限部分**：

- 可以发布多条 `llm-pi-ai` provider row（每条不同 provider key、各自一个 `apiKeyEnv` 和模型列表），从而让不同模型或不同 provider 条目绑定不同账号引用。用户仍须在模型选择器里选中某条 provider/model；这是**静态路由**。
- 可以让同一模型 id 出现在两条 provider route 中，但它们对宿主是不同 provider，替换的是整个模型选择项，不是同一个 step 内部的透明故障转移。
- 可以在流开始前调用本模块的 `select()`，自行决定该发哪条 route/哪个引用；但现有官方 `llm-pi-ai` 不会调用这个池子，插件当前也没有把它接入发送路径。

**现有 `llm-pi-ai` 无法直接做到的**：

1. 在单个 route 内用多个 `apiKeyEnv` 做优先级回落；
2. 在收到 429/quota 后，在同一个 agent step 中自动换号重发（且不重复计费/不重复输出）；
3. 以并发请求为粒度冻结选中的引用（宿主只在 profile 上持久化一个固定引用）；
4. 把账号冷却/失效状态反馈给宿主重试策略。

### 3.2 可用的替代路径与各自限制

| 路径 | 是否需改宿主/自建 adapter | 能实现流前选号 | 能感知 429/quota 后切号 | 主要问题 |
|---|---|---|---|---|
| A. 多条静态发布 provider route | 不改宿主；本插件需扩展同步/配置 | 部分（调用方手动选 route） | 否 | 不透明；模型选择器出现重复模型；用户切 provider；无法自动 cooldown 恢复；生成 route 的清理/ownership（`parseGeneratedKey`、`pruneGeneratedRoutes`）也按当前 plan 工作 |
| B. `agent/request-finish` 监听失败 → 改 `llm-pi-ai` settings 的 `apiKeyEnv` → 依赖 `dsh-llm-retry` 重试 | 不改宿主；但插件需全局改 settings | 否（仍是失败后补救） | 仅下一次 retry 可能换号 | 全局污染并发请求；waterfall 顺序；不能保证首包前；每次 retry 仍计费；quota/auth 不在 normal 重试集合 |
| C. `llm-pi-ai/request-headers` 注入/替换 Authorization | 不改宿主 | 否（头钩子是同步的，无法 `await ctx.credentials.resolve`） | 否 | 头钩子只看请求、看不到响应失败；README 还明确警告 `headers` 是明文配置且不应放凭据（`dsh-llm-pi-ai/README.md:187-189, 307`）；显式 `apiKey` 仍是最高优先级覆盖（README `:180`） |
| D. 自建 LLM provider/adapter 包装 pi-ai（或新增宿主扩展点） | 需要本插件新增 adapter/route，或宿主 `llm-pi-ai` 增加回调 | 是 | 是（首包前失败可换号/交给上层新 attempt） | 需实现/托管流式协议、凭据解析、失败分类与重试边界；要防重复计费；工作量最大但语义最干净 |

### 3.3 为什么不能用请求头钩子“顺手切号”

`llm-pi-ai/request-headers` waterfall 只允许同步修改本次请求的 header 副本，在推理分发前运行；它不接收 provider 的失败结果，也不能把 `apiKeyEnv` 换成另一个引用。宿主同时仍会使用 `profile.apiKeyEnv` 解析出的 `apiKey` 传入 pi-ai（README `:180`），所以头钩子既不是选号点，也不是 429 观测点。且 profile 的 `headers` 是明文配置，凭据应通过 `apiKeyEnv` 引用（README `:307`）。

### 3.4 建议采用的接线方向（尚未实现）

推荐 **D + 最小宿主扩展**：在宿主 `llm-pi-ai` 增加“每次 stream 尝试的凭据提供者/回调和失败回传”扩展点，或者在本插件内新增一个自有 provider/adapter，明确调用本池。它能同时满足：

- 流开始前同步 `select()`，冻结该 attempt 的账号与引用；
- 用 `ctx.credentials.resolve(ref)` 取密钥，不改全局 route；
- 收到终态失败后把显式分类（`RATE_LIMIT`/`QUOTA`/`AUTH`/HTTP status）回传 `reportFailure()`；
- 进入安全的重试/下一账号逻辑，或把失败留给 `dsh-llm-retry` 作为新的 attempt。

## 4. 已实现模块：`lib/account-pool.js`

模块是纯同步逻辑，不依赖 Cordis、不访问 `ctx.credentials`、不发起网络、不打开流、不接触密钥值。API 由 `createAccountPool(options)` 创建，默认导出同一工厂，并导出 `AccountPoolError`、`classifyFailure`、校验函数与常量。

### 4.1 条目模型与校验

每个条目：

```js
{
  id: 'primary',                 // 1..64 字符，^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$
  label: '主账号',                // 或 name（二者都可用，输出同时有 label/name）
  credentialRef: 'COMMANDCODE_PRIMARY_KEY', // DSH ref 形状，不是密钥值
  priority: 0,                   // 有限数字；越小越优先
  enabled: true,                 // 布尔
  modelRules: '*',               // '*' 或精确模型 id 数组；[] 表示不服务任何模型
  status: { state: 'ready' },    // 运行状态：ready/cooldown/unauthorized
}
```

校验规则（失败统一抛 `AccountPoolError`，`code` 稳定，`details` 不含密钥）：

- `credentialRef`：必须匹配 `^[A-Za-z_][A-Za-z0-9_]*$`。空串、空格、控制字符、斜杠、`sk-...` 形状、非字符串都拒绝。
- 重复：`duplicate-id`（同 id）、`duplicate-ref`（同引用名，即便已有条目处于 disabled 状态）。id 与引用名分别唯一。
- 危险 ref/id/name：`__proto__`/`constructor`/`prototype` 不可作 id；label 为空、纯空白、含控制字符（`\u0000-\u001f`、`\u007f`）或超长（>120）拒绝；`credentialRef` 不接受 secret-shaped 值。
- 安全字段：条目只允许 `id,label,name,credentialRef,priority,enabled,modelRules,status`；任何 `apiKey`/`api_key`/`secret`/`token`/`password`/`authorization`/`credential` 字段直接以 `invalid-entry` 拒绝，错误信息与 `details` 不回显字段值。
- `priority` 必须是有限数字；省略时按“所有显式 priority 之后、按列出顺序”追加编码。
- `modelRules`：`'*'`、`undefined` 或字符串数组（条目为非空字符串；重复项去重）；字符串只接受 `'*'`，避免单个模型 id 被误解成通配符。
- `status` 只允许 `ready`、`cooldown`、`unauthorized` 三种状态及受限字段。

### 4.2 管理 API

工厂返回：

- `add(entry)`：添加并返回安全视图；按 priority 稳定插入。
- `remove(id)`：删除；若删除的是 `lastSelected`，清除上一次选中端点。
- `rename(id, label | {label}|{name})`：改 display label，id/ref 不变。
- `reorder(ids)`：必须是当前全部 id 的排列；重新编号 priority 为 `0..n-1`；非法排列抛 `invalid-order`。
- `move(id, index)`：移动并重排。
- `enable(id)` / `disable(id)` / `setEnabled(id, bool)`：禁用保留引用和状态；启用不会绕过 `unauthorized`（修密钥后要显式 `reset`）。
- `setModelRules(id, rules)`：更新模型资格。
- `reset(id)` / `markReady(id)`：显式清除冷却/未授权状态，回到 ready（用于运营修复或凭据更新后的主动恢复）。
- `list()` / `get(id)` / `snapshot()`：按 priority 顺序返回安全视图；`snapshot()` 另含 `lastSelected`（只有 id/label）。
- `serialize()` / `restore(state)` / `refresh()`：见 4.6。

返回的账号视图包含 `credentialRef` 引用名（发送前解析需要），但不含任何密钥值；切换摘要 `from`/`to` 只含 `{id,label}`。

### 4.3 选择算法、模型路由与切换原因

`select({ model, requestId?, allowRecovery?, availability? })` 在**流开始前**调用：

1. 校验 `model` 为非空、无控制字符的精确模型 id；`requestId` 若提供必须唯一，若省略则生成 `req-N`（不会与已存在 id 冲突）。
2. 先处理可用性：
   - `availability === false` 或 `{ global: false }` → 抛 `global-unavailable`；
   - `{ models: { [model]: false } }` → 抛 `model-unavailable`；
   - `{ accounts: { [id]: false } }` → 仅排除该账号（原因 `unavailable`）。
3. 按 **priority 升序**（相同 priority 按插入顺序）遍历所有条目：
   - `enabled === false` → 排除 `disabled`；
   - `modelRules` 不匹配该模型 → 排除 `model-not-served`；
   - 账号级可用性为 false → 排除 `unavailable`；
   - 余下为 `availableEnabled`，按状态分成 `ready` / `cooled` / `unauthorized`。
4. 有 ready 条目时取 priority 最前者（`recovered = false`）。
5. 没有 ready 且 `allowRecovery === true` 且有 cooled（`rate-limit` 或 `quota-exhausted`）条目时，取 priority 最前的 cooled 条目，标记 `recovered: true`、`cooldownBypassed: true`，`reason: 'recovery-override'`。
   - **不会**用 allowRecovery 复用 `unauthorized`、disabled、不可用或模型不匹配的账号。
6. 都没有时抛明确错误：
   - 池中无 enabled 且匹配模型的账号 → `no-eligible-account`；
   - 有匹配条目但全被账号级可用性排除 → `no-available-account`；
   - 匹配且可用但全部未授权 → `all-unauthorized`；
   - 其余全部处于冷却/未授权且没有可恢复的 cooled（`allowRecovery` 只在有 cooled 时生效）→ `all-exhausted`。
   - 错误 `details` 含 `model` 与 `excluded: [{id,label,reason,cooldownUntil?}]`，不含密钥或 `credentialRef`。**不静默复用已冷却账号**。

**`modelRules` 是资格过滤，不是自动抢占的专用路由。** 同一模型匹配到的多个账号仍按 priority 固定顺序选择；若希望某模型总是先走“专用账号”，该专用账号的 priority 必须小于通用账号（例如 `-10` vs `0`），否则通用账号先被选中。同一模型的后续回退就是“按 priority 的下一个匹配账号”。同一模型在账号可用、状态正常时始终落到相同优先级的账号（固定路由），只有故障/冷却/可用性/配置变化才改变选择。

选择结果的 `reason` 与 `from`/`to`：

| `reason` | 含义 |
|---|---|
| `initial` | 自本次创建/恢复后第一次选择（无上一次选中端点），或上一次选中账号已被移除后清空 |
| `unchanged` | 选中的仍是上一次同一个账号（`switched: false`） |
| `failover` | 上一次账号当前不可用：disabled、cooling、unauthorized、账号级 availability=false，或上一次端点已不可用 |
| `model-route` | 上一次账号仍启用且可用，但它的 `modelRules` 不服务本次模型，于是选中另一个匹配账号 |
| `priority` | 上一次账号仍启用、可用、服务该模型且 ready，但另一个更高优先级账号现在被选中（常见于冷却到期恢复、重新排序、可用性恢复） |
| `recovery-override` | `allowRecovery: true` 显式绕过了冷却；此时即使账号与上次相同也可能 `switched: false`，但 `recovered` 为 true |

结果字段：

```js
{
  requestId: 'req-2',
  account: { id, label, name, credentialRef, priority, enabled, modelRules, status },
  reason: 'failover',
  from: { id: 'primary', label: '主账号' } | null,
  to: { id: 'backup', label: '备用账号' },
  switched: true,
  recovered: false,
  cooldownBypassed: false,
  excluded: [{ id, label, reason, cooldownUntil? }, ...], // 不含 credentialRef
}
```

`from`/`to` 严格只带 `id` 与 `label`（测试有断言）。

### 4.4 失败分类、冷却与恢复

`reportFailure(requestId, failure)` 只接受 `select()` 标记过的 requestId；分类由导出的 `classifyFailure(failure)` 明确完成：

| 输入信号 | 分类 | 状态与默认冷却 |
|---|---|---|
| `status: 429`；`failureCode/code: RATE_LIMIT`；`kind: 'rate-limit'` | `rate-limit` | `state: 'cooldown'`，`reason: 'rate-limit'`，默认 `DEFAULT_RATE_LIMIT_COOLDOWN_MS = 60_000` |
| `failureCode/code: QUOTA | ACCOUNT_QUOTA`；`kind: 'quota-exhausted'` 等 | `quota-exhausted` | `cooldown`，`reason: 'quota-exhausted'`，默认 `DEFAULT_QUOTA_COOLDOWN_MS = 300_000` |
| `status: 401 | 403`；`failureCode/code: AUTH | INVALID_CREDENTIAL`；`kind: 'unauthorized'` | `unauthorized` | `state: 'unauthorized'`，`reason: 'unauthorized'`，**无时间自动恢复** |
| `status: 400/500/504`、`SERVER`、`INVALID_REQUEST`、`timeout`、空对象等 | 抛 `unsupported-failure` | 不改变账号状态；不把任意错误当耗尽 |

分类优先级为：显式 `kind`/`classification`/`failureKind` → 显式 `failureCode`/`errorCode`/`code` → HTTP `status`。因此宿主已分类的 `{ code: 'QUOTA', status: 429 }`（网关在 429 里转述上游 `insufficient_quota` 的形态）会得到 `quota-exhausted`，而不是被泛化的 429 误判为 rate-limit；`{ code: 'SERVER', status: 429 }` 则仍按 429 得到 rate-limit。

冷却时间优先级：

- 若是 `cooldownUntil` / `until` / `resetAt`（毫秒时间戳）且 > 当前时间，直接使用；
- 否则若 `cooldownMs` / `retryAfterMs` / `providerRetryAfterMs` 给出正数，使用 `now + delay`；非正数或非有限数抛 `invalid-cooldown`，且**不会**把该 request 记为已失败；
- 否则用该分类默认值。
- 如果账号已在更长的 cooldown 中，同一账号的后续失败不会把 `cooldownUntil` 缩短（取 `max(新到期, 已有到期)`）。
- 已是 `unauthorized` 的账号不会被后续 `429` 降级成可过期冷却；`unauthorized` 可覆盖 cooldown。
- 对同一 requestId 重复调用 `reportFailure` 是幂等的：返回首次结果加 `alreadyReported: true`，不延长冷却。
- 失败记录只保留安全的 `lastFailureAt`、`lastStatus`、规范化 `lastCode`（`RATE_LIMIT`/`QUOTA`/`AUTH`）；不保存上游原始错误 message/body，避免其携带凭据或请求内容。

恢复：

- `cooldown` 是时间型状态；在 `select()`、`list()`、`get()`、`snapshot()`、`serialize()`、`refresh()` 时若 `now >= cooldownUntil`，惰性清除回 `ready`。
- `unauthorized` 必须显式 `reset(id)`（或 `markReady(id)`）才会恢复；单纯等待、`enable()`/`disable()` 都不会清零。
- 注意：冷却到期后回到 ready 只是让该账号重新可被选择；下一个 `select()` 是否立即用它取决于 priority——若它原本优先，会立刻被选中（`reason: 'priority'`）。

### 4.5 避免重复计费：请求选择标记

- `select()` 同步地在内存 ledger 中记录 `requestId → {accountId, model}`，并在同一调用返回选中账号；不进行任何异步等待。
- 同一 `requestId` 第二次 `select()` 立即抛 `request-already-selected`，防止调用方在未开始新 attempt 的情况下重复选号/重复计费。
- ledger 有界（默认 `1024`，可配 `maxLedger`），超出时淘汰最早条目；ledger 是运行时状态，**不写入序列化配置**。
- 接口职责是“每次 provider 发送 attempt 前调用一次、每次 attempt 用新的唯一 `requestId`”。一次失败后的新 attempt（如由上层重试或显式 failover 触发）应是新的 `requestId`，而不是复用已选的 id；模块本身不关心是否真的发送了流，调用方必须保证在流开始前调用且不把同一 attempt 重发当作两次选择。

### 4.6 序列化与恢复

`serialize()` 输出仅含配置与安全状态：

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "主账号",
      "credentialRef": "COMMANDCODE_PRIMARY_KEY",
      "priority": 0,
      "enabled": true,
      "modelRules": "*",
      "status": {
        "state": "cooldown",
        "reason": "rate-limit",
        "cooldownUntil": 1790000000000,
        "lastFailureAt": 1789999940000,
        "lastStatus": 429,
        "lastCode": "RATE_LIMIT"
      }
    }
  ]
}
```

- 不包含密钥值、`apiKey` 字段、请求 ledger、`requestId`、`lastSelected`、上游错误文本。
- `restore(state)` 校验 `version`、字段集合、条目合法性与 id/ref 唯一性；校验失败抛 `invalid-state`/`invalid-entry`/`duplicate-*`，**保留原有池状态**。
- 恢复后清空运行时 ledger 与 `lastSelected`（都是进程内会话状态），但保留持久化的 cooldown/unauthorized 状态及 `cooldownUntil`，重启后不会立刻把耗尽账号当 ready。
- `createAccountPool({ state, now })` 或 `createAccountPool(serializedState)` 可直接从序列化状态构建；`now` 可注入用于测试/可控时钟。
- 过期 cooldown 在恢复后的首次读取/选择时惰性清除。
- 由于模块只保存驱动账号状态所需字段，**不会也不可能**把密钥写进配置。

### 4.7 当前模块未做/未验证的事

- 不调用 `ctx.credentials.resolve/describe/set/unset`，不验证引用当前是否真的配置了值；这些必须在接线层做（引用缺失不能静默回退）。
- 不实现 streaming、HTTP provider 调用、429 响应解析；`classifyFailure()` 依赖调用方传入显式 `status`/`failureCode`/`code`/`kind`，不会解析上游错误文本。
- 不做多账号用量聚合、额度查询或通知；现有 `lib/usage.js` 只读单个 key。
- 不处理“已输出部分文本后的失败”：池子支持显式换号，但接线层需确保这种重放不造成重复输出/重复计费（见第 6 节）。
- 默认时钟 `Date.now()`；没有任何持久化 I/O，`serialize()` 只返回普通对象，插件配置写入由接线层负责。

## 5. 模型专用路由与回落规则（目标设计）

建议的配置/语义（JSON 形态，作为未来 `config.accountPool` 或独立状态文件的内容；不包含密钥）：

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "general",
      "label": "通用主账号",
      "credentialRef": "COMMANDCODE_API_KEY",
      "priority": 0,
      "enabled": true,
      "modelRules": "*"
    },
    {
      "id": "claude-dedicated",
      "label": "Claude 专用账号",
      "credentialRef": "COMMANDCODE_CLAUDE_KEY",
      "priority": -10,
      "enabled": true,
      "modelRules": ["claude-sonnet-4-6", "claude-opus-4"]
    },
    {
      "id": "fallback",
      "label": "兜底账号",
      "credentialRef": "COMMANDCODE_FALLBACK_KEY",
      "priority": 10,
      "enabled": true,
      "modelRules": ["claude-sonnet-4-6"]
    }
  ]
}
```

选定与回落规则：

1. **全局可用性**：`availability.global === false` → 不发请求，`global-unavailable`。
2. **模型可用性**：`availability.models[model] === false` → 不发请求，`model-unavailable`。
3. **资格**：仅 `enabled` 且 `modelRules === '*'` 或精确包含该 model id 的账号参与；`modelRules: []` 不服务任何模型；不做正则/前缀隐式匹配。
4. **账号可用性**：`availability.accounts[id] === false` 排除该账号；该排除不是账号故障，不写 cooldown。
5. **优先级**：在资格账号中按 `priority` 升序（相同 priority 按插入顺序）选第一个 `ready` 账号；`modelRules` 只是过滤器，所以“专用模型账号”必须配更小的 priority 才能在通用账号之前被选中。
6. **明确回落**：`429` / quota 使账号进入冷却；`401/403` 使账号进入未授权。下一次选择跳过它们，依次尝试下一个匹配账号；没有 ready 时抛 `all-exhausted` 或 `all-unauthorized`，不静默复用。
7. **显式恢复**：`allowRecovery: true` 只允许在无 ready 候选时复用冷却中的账号；不会复用未授权/禁用/不可用/模型不匹配账号，也不会自动把账号状态清零。冷却到期或显式 `reset` 后恢复正常优先级顺序。
8. **尝试粒度**：每个新的 provider 发送 attempt 在**流开始前**调用一次 `select()`；切换到下一账号是一次显式的新 attempt，必须有新的 `requestId`，且仅当尚未向用户/会话输出任何内容且失败可归类为账号拒绝（429/quota/401/403）时才可安全重放；已输出内容的流失败不应靠账号池透明重放。

## 6. 若要真正接入 `llm-pi-ai` 所需改动

**当前没有接入**。`lib/account-pool.js` 在运行时没有被任何现有入口 import 或调用；下面的改动均尚未实现，列出是为了给出可落地边界。

### 6.1 推荐：宿主扩展 + 本插件接线（或自建 provider/adapter）

#### 宿主 `llm-pi-ai` / LLM 服务侧（不改无法透明切换）

1. **凭据选择扩展点**：把 `resolveApiKey(provider, profile)`（`dsh-llm-pi-ai/src/index.ts:175-211`）扩展为能拿到“本次 attempt 的上下文/请求 id”，由外部 resolver 决定返回哪个 credential 引用；或允许一个 profile/adapter 声明由外部选号器提供 `apiKey`。需要保持“每次 attempt 只解析一次，并冻结到该 attempt”。
2. **失败回传扩展点**：在 stream 终止错误被分类后（`src/stream.ts:76-99` 附近），把 provider、model、HTTP status、failure code（`RATE_LIMIT`/`QUOTA`/`ACCOUNT_QUOTA`/`AUTH`）与 attempt 元数据回传给选号器/插件，供 `reportFailure()` 标记冷却/未授权；最好在首包前失败的路径上提供重试/换号回调。
3. **重试策略协调**：明确区分：
   - 可安全换号的账号级拒绝（429/quota/401/403），以及是否在首包前；
   - 普通瞬态失败（5xx/timeout）由 `dsh-llm-retry` 处理，不应被选号器误判为账号耗尽；
   - 每次重试是否新计费、是否可重放（参考 `dsh-llm-retry/README.md:12, 50, 119`）。
   仅改 `retryPolicy.retryableCodes`（如把 `QUOTA` 加进去）不解决换号/计费问题。
4. **可选 route/profile 字段**：若不想让第三方插件自建 adapter，可在 `llm-pi-ai` route profile 中增加“凭据策略/池”声明（仍不存密钥），并让 adapter 在尝试间回调；但需同步 `lib/pi-ai.js` 的 profile schema 校验/清理/`hasCustomRouteConfiguration`/`refreshOps`，以免生成配置被当成手写 override 或误删。

#### 本插件侧

1. **配置与状态**：在 `lib/index.js` 的 config schema 增加账户池配置（如 `accountPool`：数组/结构化字段，只有引用、标签、priority、enabled、modelRules、status），或在 `lib/profile-state.js`/独立状态文件中持久化 `serialize()` 结果；按第 2.4 节要求不写入密钥。启动时 `createAccountPool({ state })`，配置变更时校验后替换/局部操作。
2. **凭据读写路径**：
   - 发送前对选中账号的 `credentialRef` 调用 `ctx.credentials.resolve(ref)`，用与宿主一致的 `normalizeApiKey` 校验；缺失/非法要显式报错，不能回退到 `process.env` 的其他 key 或别的账号；
   - 若 UI 允许保存/清除每账号密钥，需把当前单 key 的 `/manage action:'api-key'` 流程（`lib/index.js:1858-1869`；`src/client/controller.js:438-495`）扩成按引用操作（或明确 UI 只管理引用名，密钥仍由 DSH credentials 界面写入）；状态反馈仍只能用 `describe`/脱敏值，不能回显密钥；
   - 现有 `resolveKey`/`keyState`/`verifyApiKey`/生成 route probe 都围绕单个 `targetApiKeyEnv`，需要改为“按引用解析/验证”或明确账号池与单 key 设置的优先级/互斥。
3. **生成流接线点（二选一）**：
   - **自建 provider/adapter**：在插件内新增一条 LLM route（独立 provider key），实现 `stream()`：选号 → 解析引用 → 调上游（pi-ai 或手写协议）→ 分类终态失败 → `reportFailure()`；在首包前可安全换号时重试下一个账号，必要时把重试决定交回/配合 `dsh-llm-retry`。代价是实现/维护协议与流式转换，并处理 `LLM` 服务要求的终止 chunk、reasoning/tool 兼容等。
   - **宿主扩展后的 `llm-pi-ai`**：保留 `lib/pi-ai.js` 发布 route，新增的宿主回调使用本池选号/回传失败；更省协议实现，但依赖宿主 API 升级。
4. **避免重复计费/重复输出**：`select()` 在 dispatch 前完成；一个 attempt 一个 `requestId`；收到 `RATE_LIMIT`/`QUOTA`/`AUTH` 且尚未输出用户可见内容时才允许更换账号重发；一旦已经产生可见 delta（或请求可能已被上游计费但尚未明确账号拒绝），不要静默重放；请求最终失败交给 `dsh-llm-retry` 时，重试是新的 attempt/可能再次计费，需在 UI/文档说明。
5. **UI 与模型偏好**：
   - 在设置卡片增加账号列表（label、预算可见的凭证引用名、priority、enabled、modelRules、状态/冷却到期时间），支持添加/移除/改名/重排/启停；不可显示密钥。
   - 现有 client 的 `favorite/hidden`/`onlyFavorites` 只决定发布哪些模型（`lib/model-management.js:50-120`），应与“模型到账号的资格路由”解耦；若需要在模型列表展示账号/冷却，只能读取安全状态；
   - 管理面需要新增账户池 action（读安全状态、改配置、显式 reset/verify 单引用）；`src/client/` 需新组件与本地化文案，但这超出本次只写三个文件的约束。
6. **验证/诊断/用量**：
   - `probeRoutes` 当前用 route 上的 `apiKeyEnv` 逐个探测（`lib/index.js:1219-1261`），接线后需对池中每个引用分别探测或标注只探测了选中账号；
   - `lib/usage.js` 及通知/余额面板仍按单 key 读取；多账号额度/冷却展示如需要要新增聚合逻辑，本次未做。

### 6.2 备选：静态多 provider route（改动较小但不满足自动切换）

如果只要求“不同模型固定用不同账号，由用户选择 provider/model”，可在 `lib/pi-ai.js` 之外扩展同步器发布多条 provider profile（不同 `apiKeyEnv`）；但：

- 模型选择器会出现多条同模型 route，需要手动切换；
- 现有生成 key 的归属/清理逻辑（`parseGeneratedKey` / `pruneGeneratedRoutes`，`lib/pi-ai.js:688-745`）按 tier 生成，需重新设计 route key 和清理规则；
- 没有 429/quota 自动回落，`all-exhausted` 也不会作用于宿主；
- 不能实现本任务要求的“下一次选择自动切到下一账户”的无感语义。

### 6.3 仍需补的验收/测试

- 本次已通过的测试覆盖模块自身（见第 7 节），但**没有** adapter/host 集成测试，因为尚未改宿主或自建流路径。
- 接线后至少需要补充：
  1. mock 上游返回 429 / `insufficient_quota` / 401 / 403：断言首包前切换、冷却生效、未授权不自动恢复、相同模型按 priority 路由；
  2. 单个 attempt 只 `select()` 一次/只发一次请求；已输出内容后的失败不重复计费重放；
  3. 并发两个请求：一个账号 429 不影响另一个已冻结在旧引用的流，且 settings 不被全局篡改；
  4. 序列化配置/日志中不出现任何测试密钥哨兵；`credentials.describe` 仅显示脱敏状态；
  5. 重启恢复：冷却时间戳生效、过期后恢复、未授权需显式 reset；只读/不可写 credential store 下的报错路径；
  6. 宿主版本兼容（本仓库 `engines.dsh` 允许 0.3 与 0.4）：DSH 0.4 的 `agent/request-finish` envelope 与 0.3 不同（`lib/recovery.js:496-567` 已有兼容先例），新接线需同样处理。

## 7. 已执行验证

命令（在仓库根目录）：

```text
node --test --test-timeout=60000 tests/account-pool.test.mjs
```

结果：**4 个 suite、29 项测试全部通过**（`pass 29 / fail 0`）。覆盖：

- 条目字段/重复/危险 ref/空名/控制字符/secret-bearing 字段拒绝；
- 添加、移除、改名、重排、移动、启停、模型规则更新；
- priority 与模型资格固定路由、disabled/不可用/全局/模型/账号可用性；
- 429 → 冷却 → 下一账号 failover（`from`/`to` 仅 id+label）、quota 分类与更长冷却、`QUOTA` + 429 优先按显式代码分类；
- 401/403 未授权与冷却分离、只有显式 reset 恢复、allowRecovery 不复用未授权；
- 全部耗尽抛 `all-exhausted`、显式 `allowRecovery` 复用冷却并记录 `recovery-override`；
- 冷却到期自动恢复、`reason: priority`；
- 同一 requestId 重复选择拒绝、ledger 有界、未支持失败不改变状态；
- `serialize()` 不含密钥/请求 id/lastSelected，`restore()`/`createAccountPool(state)` 恢复优先级、规则与 cooldown，过期状态惰性清除；
- 非法/含 secret/重复状态的恢复被拒绝且不破坏原状态。

## 8. 明确未声称的事项

- 没有把账户池接入 `lib/index.js` 的 provider 同步、bridge、usage、诊断或客户端 UI。
- 没有把账户池接入官方 `llm-pi-ai` 或自建 LLM provider/adapter。
- 没有修改 DSH 宿主包，也未验证未发布的宿主扩展点。
- 没有在真实 Command Code 账号上验证 429/quota/401/403 的网关行为；模块只处理调用方显式传入的分类，按 DSH 当前 stable failure code 语义设计映射。

## 9. Post-0.15 进展：隔离复合适配器原型

`lib/multi-account-router.js` exports `createMultiAccountRouter`, `MULTI_ACCOUNT_ROUTE_ID = 'commandcode-pool'` and `MULTI_ACCOUNT_RETRY_POLICY` (`maxRetries: 0`, no RATE_LIMIT/QUOTA/AUTH in retryable codes; the host retry coordinator is never asked to replay this composite route).

### 9.1 行为边界

- **每次 attempt**：`requestId = <instanceId>-<counter>` → `pool.select({model, requestId})`（同步，发起任何异步等待或上游调用之前）→ 只对选中账号调用 `resolveApiKey(credentialRef)` → 传给 `streamUpstream({request, account, apiKey, requestId, attempt, signal})`。调用方提供上游流实现；本模块自身不 fetch、不把 key 持久化或写日志。
- **按模型/优先级**：专用路由完全依赖 pool 的 `priority` + `modelRules` 精确过滤；多个匹配账号仍按 priority 固定顺序选择，不是抢占式。
- **首包前账号拒绝才换号**：仅当本次 attempt 尚未输出任何非 `usage`/非 `finish` chunk，且上游 `finish.reason.kind === 'error'` 的 failure（或抛出异常）经 pool 分类为 `RATE_LIMIT`/`QUOTA`/`AUTH` 时，`reportFailure(requestId, …)` 标记冷却/未授权并继续下一 attempt；最多 `min(input.maxAttempts ?? accountCount, accountCount)` 次。失败 attempt 缓冲的 `usage` 不发给下游；只有成功/最终 attempt 的 usage 在 finish 之前输出。
- **已输出后不重放**：一旦输出过 `block-start`/文本/reasoning/tool-call delta/block-end 等任一非 usage 块，账号拒绝只记录失败并转发脱敏后的错误 finish，绝不调用第二个账号，避免重复输出/重复计费风险。
- **非账号失败不误判**：SERVER/INVALID_REQUEST/timeout 等 `reportFailure` 抛出 unsupported-failure，不改变账号状态、不换号，错误 finish 原样（脱敏后）交给上层；显式 `signal` aborted 返回 aborted finish，不换号。
- **凭据缺失（默认，`skipMissingCredentials: false`）**：选中账号的 reference 解析抛错/空值/控制字符时立即返回 `MISSING_CREDENTIAL`（消息只含账号 label 和 reference 名，不包含任何 key），不调用上游、不静默切换到另一账号、不改变账号池状态。
- **凭据缺失（opt-in，`skipMissingCredentials: true`）**：在首个上游请求前，仅对本次请求通过 `pool.select({..., availability: { accounts: { [id]: false } } })` 排除凭据不可用（解析抛错/空值/控制字符）的账号，再选下一个 ready 且模型/可用性/启停合格的账号；不写入 cooldown/unauthorized、不修改源 profile、不选择禁用/冷却/未授权账号。所有候选都不可用时返回 `MISSING_CREDENTIAL`（消息只含被跳过账号的 label/reference 与脱敏后的池错误，不含任何密钥），零上游调用。若内部 pi-ai 路由在首个可见 chunk 前返回 `MISSING_CREDENTIAL`/`INVALID_CREDENTIAL`（预检后凭据变化的 TOCTOU），也仅在该选项下丢弃该 attempt 的 usage 并跳过；可见输出后不跳过、不重放。默认 `false`，未启用时行为与旧版完全一致。
- **全部耗尽**：边界次数用尽后若有后续调用，`pool.select()` 抛出 `all-unauthorized`/`all-exhausted` 等，router 输出显式错误码（`ALL_ACCOUNTS_UNAUTHORIZED` / `ALL_ACCOUNTS_EXHAUSTED` / `NO_ELIGIBLE_ACCOUNT` 等），不再次访问上游。
- **并发冻结**：两路并发流在同一账号仍 ready 时都会选中同一账号并各自持有该 attempt 的 key；一路失败冷却并换到 backup，不影响另一路已冻结在 primary key 的流（测试覆盖）。
- **脱敏**：上游错误/异常消息中的当前 apiKey 经 shared redactor 处理后才可出现在 finish failure；safeFailure 只保留 message/code/status，不转发额外字段；失败消息长度限制 300。
- **路由 id/模型校验**：错误 provider 返回 `UNSUPPORTED_PROVIDER`；空 model 返回 `INVALID_REQUEST`；禁用池返回 `NO_ELIGIBLE_ACCOUNT`，均在解析凭据/上游前。

### 9.2 测试

`tests/multi-account-router.test.mjs`（14 项）覆盖：

1. 零宿主重试策略 + 专用模型按 priority/modelRules 固定路由；
2. 首包前 RATE_LIMIT → 换号成功，失败 attempt usage 丢弃、请求 id 不同、key 不串；
3. QUOTA 长冷却与 AUTH 未授权，未授权拒绝自动恢复，显式 `reset` 后重试；
4. 已输出部分文本后失败 → 不换号、记录冷却、错误脱敏，下一次才走备份；
5. SERVER 失败/抛出异常 → 不误判、不换号、账号仍 ready、错误脱敏；
6. 全部 AUTH → 边界耗尽后继续调用直接得到 `ALL_ACCOUNTS_UNAUTHORIZED` 且不再发上游；
7. 凭据缺失/解析抛错 → `MISSING_CREDENTIAL`、零上游调用、不回落、不改变池状态；
8. 并发两流冻结各自 attempt key，一路冷却换号不影响另一路；
9. 错 provider、空 model、全禁用池在凭据/上游之前拒绝。
10. `skipMissingCredentials: true` 且主账号凭据 undefined/抛错含密钥/含控制字符 → 跳过主账号，只请求备账号（attempt 计数从 1 起、各 requestId 不同），状态不变，输出/消息不含旧/新密钥或解析错误文本；
11. 全部候选缺凭据且 opt-in → `MISSING_CREDENTIAL`（列出被跳过账号 label/reference）、零上游、两账号状态仍 ready；
12. 跳过缺凭据时不会进入 unauthorized 或 cooldown 账号，只进入下一个 ready/eligible 账号；
13. 内部路由在首包前返回 `MISSING_CREDENTIAL`/`INVALID_CREDENTIAL`：默认仍直接错误且不换号；opt-in 时丢弃失败 usage 并换号成功；account 失败状态不被误写；
14. 非布尔 `skipMissingCredentials` 被拒绝。

### 9.3 仍未完成

- 以上是第 9 节纯 router 原型阶段的缺口；宿主 wiring/内部路由/管理操作见第 10 节。

## 10. 宿主集成原型（post-0.15，默认关闭）

### 10.1 接线结构

`lib/multi-account-host.js` 导出 `createMultiAccountHost(options)`、`internalAccountProviderId(routeId, accountId)`、`MULTI_ACCOUNT_ROUTE_ID` 与 `MULTI_ACCOUNT_PROVIDER_NAME`。传入：`pool`、宿主 `llm`（`registerAdapter` + `stream`）、`piAiProviders`（`register`）、`resolveApiKey(ref)`、`getSourceProfile()`、可选 `enabled()`、`resolveSourceModel`/`listSourceModels` 与 `maxAttempts`。

- **内部账号路由**：`sync()` 对 `pool.list()` 中 `enabled === true` 的每个账号，用 `piAiProviders.register(internalAccountProviderId(routeId, account.id), profile)` 注册一条 pi-ai 路由。profile 是当前 Command Code 源 profile 的 `structuredClone`，仅替换 `apiKeyEnv = account.credentialRef`、`displayName`（追加账号 label）和保守零重试 `retryPolicy`；`api`、`baseURL`、`models`、`compat`、`headers` 等保持源 profile 内容。源 profile 对象不被修改。
- **组合路由**：当 `enabled()` 为 true、源 profile 有非空 `models`、`piAiProviders` 可用且至少一个 enabled 账号时，`llm.registerAdapter([routeId], adapter)` 注册 `commandcode-pool`（默认 route id）。`providerInfo` 返回 `{ id, name: 'Command Code Multi-Account (Experimental)' }`；`providerRetryPolicy` 返回 `MULTI_ACCOUNT_RETRY_POLICY`（`mode:'normal', maxRetries:0`，永不含 RATE_LIMIT/QUOTA/AUTH）；`listModels`/`resolveModel`/`prepareCall` 以当前源 profile 为目录，并优先委托注入的宿主源路由 `llm.listModels(sourceKey)` / `llm.resolveModelInfo(sourceKey, model, signal)`（把 metadata 的 `provider` 改回组合 route id），无注入时回退到源 profile 的 models 字段（contextWindow/maxTokens/inputModalities，不臆造 reasoning 能力）。
- **每次尝试**：组合 adapter 的 `stream(options)` 直接交给 `createMultiAccountRouter`。router 的 `streamUpstream` 只通过 `llm.stream({ ...options, provider: internalProviderFor(account.id) })` 调用当前选中账号的内部 pi-ai 路由；router 先调用 index 注入的 `resolveKey(credentialRef)` 确认凭据可用，pi-ai 自己再按内部 profile 的 `apiKeyEnv` 从 credential seam 解析实际 key。`apiKey` 不进入日志/错误/chunk/状态；API key 由 pi-ai 在每次请求重解析，不持有全局单引用。
- **为什么不用 `llm/stream` waterfall 直接换号**：已核实 Cordis `waterfall` 中每个 listener 的 `next()` 只能调用一次（重复调用抛 `next() called multiple times`）。因此不能在同一个 waterfall listener 内对失败 attempt 重新 `next()`；本实现走“组合 adapter → 对每个新 attempt 重新调用 `llm.stream()` 内部路由”的宿主支持路径。
- **默认关闭与生命周期**：`lib/index.js` 中 `accountPoolBundle` 惰性创建；`state.multiAccountEnabled !== true` 时不会创建/注册任何路由。`manage` 的 `account-pool` action 提供：`status`、`enable`/`disable`/`set-enabled`、`add`、`remove`、`reset`、`set-account-enabled`、`reorder`；任何变更经 `persistAccountPool()` 把 `pool.serialize()` 与 `multiAccountEnabled` 写入 profile state（只含凭证引用名/安全状态，不含密钥）。启用时 `sync()` 注册/就绪，停用时注销组合 adapter 与全部内部路由；账号 disable/remove、源 profile 变化（rename/模型列表）通过 `replace()`/dispose 对账。`ctx.effect` 在插件卸载时 `host.dispose()`。使用 `resolveKey` 的事件（保存/清除 key、任务同步、usage 读）会调用 `notifyAccountPool()` 触发 refresh；插件启动时仅当 persisted `multiAccountEnabled === true` 才在 `ctx.inject(['llm','piAiProviders'])` 内 sync。
- **ZDR**：`llm-pi-ai/request-headers` 监听器除生成路由外，也识别本 runtime 注册的内部路由（`host.isInternalProvider(provider)`），使 ZDR opt-in 仍作用于内部 pi-ai 请求。

### 10.2 已验证行为（假宿主/假上游）

`tests/multi-account-host.test.mjs` 9 项：

1. 默认/空池/无 `piAiProviders`/空源目录均不注册（且不读取 key、不调用上游）；
2. 每个 enabled 账号注册一条内部路由、disabled 账号不注册；profile 仅改 `apiKeyEnv`/显示名/零重试，源 profile 未被修改；组合 adapter 元数据/零重试策略/listModels/resolveModel/prepareCall/错 provider/未知模型/abort；
3. 注入源 resolver 时原样采纳精确 metadata（context/defaultMaxTokens/reasoning efforts/defaultEffort/inputModalities）并改 provider；
4. **首包前 failover**：主账号仅产出 usage + RATE_LIMIT(429) error finish → 丢弃失败 usage、切到备账号输出文本+usage+finish(stop)，内部路由只各调一次，主账号进入 cooldown(rate-limit)，返回 chunk/状态不含测试密钥哨兵；
5. **已输出后不切号**：先有 text-delta 后 RATE_LIMIT → 只保留错误 finish 并记录 cooldown、不调用备账号；SERVER(500) 不记为账号失败、不切号；
6. 选中账号凭据缺失/解析失败 → `MISSING_CREDENTIAL`、零上游调用、不尝试备账号、池状态不变；
7. 禁用账号/改名/源 profile 模型与显示名变更的对账（dispose/replace），以及 `dispose()` 幂等清理组合路由与内部路由；
8. 显式 `enabled` 开关关闭/重新开启时注册与注销；宿主 `registerAdapter` 抛错时 fail-closed 并清理已注册内部路由；
9. `apply()` + `/manage` 接线测试：未启用时零注册 → `account-pool.add` 仅存池不注册 → `enable` 后注册 2 条内部 pi-ai 路由与组合 adapter → 通过 adapter 模拟主账号 429、备账号成功并在首包前换号 → `disable` 注销全部路由。

### 10.3 仍存在的缺口/未验收

- **账号管理与状态 UI**：Web/桌面设置页已接入账号增删改、启用/停用、状态、身份/套餐和每账号额度（见顶部更新）；Android `dsh-go` 原生面板仍不管理多账户，仍由 Web/桌面设置页负责。
- **内部路由对外可见**：`piAiProviders.register` 注册的 `commandcode-pool-acct-<base64url(accountId)>` 路由及其模型会出现在宿主 `llm.listProviders()` 与模型目录中；宿主 0.4.0-rc.1 没有 hide/internal-route 扩展点，客户端模型选择器可能重复显示同一模型。需要宿主/客户端的可见性控制才能算完整产品接线。
- **单协议源 profile（已修复）**：原原型每个账号只取 `ROUTE_ORDER` 第一条非空生成 profile；现已通过 `getSourceProfiles` / `getAccountSource` 返回当前套餐全部协议源，同一组合路由可列出并调用 OpenAI、Anthropic、Responses 模型，同时每账号每种协议仍各有独立内部路由。
- **未做真实双账号 429/quota/AUTH 验收**：9 项测试均为假上游；没有两条真实 Command Code 凭据来确认实际网关的 429/insufficient_quota/401/403 响应映射，也没有实测是否会被上游按模型/账号额外限流或计费。
- **按账号用量探测/选中账号显示**：已按 credentialRef 读取各账号独立额度，侧栏/底栏/总览只显示当前选中账号（不跨账号相加；见顶部更新）；`lib/diagnostics.js` 与 `lib/probe.js` 的单模型推理诊断仍只使用当前单账号 `targetApiKeyEnv`，不退化为多账号诊断。
- **凭据缺失/更新恢复**：`createMultiAccountHost` 实参已启用 `skipMissingCredentials: true`；运行前排除缺凭据账号，不写 cooldown/unauthorized。账号状态为 `unauthorized` 时，刷新其只读用量成功后自动 reset；缺凭据的账号仍需重新填入 Key 或删除。
- **组合 adapter 的 call config**：宿主经 `resolveModel` 对 reasoning effort 的校验依赖注入的源路由 metadata；若注入 `llm.resolveModelInfo` 不可用（非真实宿主/源路由未注册），回退 metadata 不声明 reasoning，显式 reasoning effort 会被宿主拒绝。
- **settings 配置字段**：没有新增 `accountPool` 设置项；账户池及启用标志保存在 profile state（`accountPool` / `multiAccountEnabled`），只能通过 `account-pool` manage action 或状态文件管理。
- **真实 Go 账户**：本轮只读实测当前用户凭据为 `individual-goat`（`classifyAccount(...).kind === 'non-go'`, `isGo: false`），因此无法用该账户验证或发现真实 Go 模型目录；Go provider 继续空目录 fail-closed（见 `go-provider.md`）。
