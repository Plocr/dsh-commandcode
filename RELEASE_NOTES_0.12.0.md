# Command Code for DSH 0.12.0

本版处理三件事：**复核 GitHub issue #5 的目录歧义修复**、**对照 npm 上的更新 DSH 版本验证插件要求**，以及新增**插件内只读更新检测**。当前离线回归为 **672 tests / 94 suites / 672 pass**，客户端构建为 `lib/client.js` **555693 bytes**。

> 文档展示更新：README 头部改成黑底高挑拼块像素字标 `CommandCode`（`Command` 纯白、`Code` 浅灰），原有圆角方形插件图标移至标题左侧与 `Command Code for DSH` 同行。对应图 `assets/commandcode-wordmark.png` 已加入发行白名单；仅展示资产与文档变化，运行时代码不变。

## 1. Issue #5：重复 API id 不再丢掉 DeepSeek V4.1 Flash

GitHub 上 [Plocr/dsh-commandcode issue #5](https://github.com/Plocr/dsh-commandcode/issues/5) 在同步前仍为 OPEN，仓库远端 main 还停在 `0.8.3`，因此报告者看到的 `ambiguous capability catalog match` 确实仍是公开版本的行为。

本地源码已经包含修复，0.12.0 再次检查并验证：

- `lib/catalog.js` 的 `matchCatalogEntry()` 在 `byId` 命中歧义（`null`）时继续尝试 `bySlug` 与 `byName`，不再立即返回 `null` 把模型整体丢掉。查找顺序仍是 `id → slugify(id) → display name`。
- 修复比“回退成功后直接采用”更保守：**只有回退条目仍携带该 live model 的同一 API id 才确认**。若同名条目属于另一个 API id，它不能把别的模型的能力／档位绑到这个模型；所有匹配仍无同 id 的具体条目时继续返回 `null` 和原诊断。这一点覆盖并加固了外部 PR #6 的简单回退方案。
- 当两条目录行同时使用 `deepseek/deepseek-v4.1-flash`（`deepseek-v4-1-flash-1214 / DeepSeek V4.1 Flash 1214` 与 `deepseek-v4-1-flash / DeepSeek V4.1 Flash (latest)`）而 live 列表名称是 `DeepSeek V4.1 Flash (latest)` 时，`buildEntries()` 现在发布该模型，保留 `input: ['text','image']` 等能力，不再输出 `ambiguous capability catalog match`。
- 负向用例继续拒绝：若重复 id 仅为 `(preview)`，没有任何同 id 名称/slug 能唯一解析，模型仍不发布并保留诊断，不会静默挑一行。另一个易误绑用例（歧义 id + 不同 API id 的同名模型）继续被拒绝。

复核证据：

1. `tests/catalog.test.mjs` 的歧义／重复 id 聚焦回归 **6/6 通过**（全量目录测试亦通过），既有“不能把改名模型静默绑到歧义显示名”的防线仍在。
2. 使用真实运行 Desktop 当前同步快照（`facts.apiList` 119 条、`facts.catalog` 122 条）直接调用 `buildEntries({plan:'goat'})`：真实列表里 V4.1 Flash 已只返回一条合并后的 `DeepSeek V4.1 Flash 1214 (latest)`（slug `deepseek-v4-1-flash`），生成的 OpenAI 路由 **80** 条，其中 `deepseek/deepseek-v4.1-flash` 正常发布，`input: ['text','image']`、启用推理，诊断中该 id **无任何 ambiguous 记录**。上游实时目录与 issue 报告时的两行重复形态已经不同，因此两行场景由上面的确定性测试持续覆盖。
3. GitHub 上仍 OPEN 的外部 PR #6（`dmitrievichh`）只改了 `matchCatalogEntry` 和两项测试。本版不直接合并较弱实现，主线已具有等效回退及更严格的同 id 约束；同步 main 后会在 issue 回信并在 PR 说明。

## 2. 新版 DSH 插件要求与真实兼容性

对照了当前正在运行的 `0.4.0-alpha.1`、npm 上较新的 `0.4.0-alpha.3` 以及官方升级指南 `v0.4.0-alpha.1 → alpha.2 → alpha.3`：

- alpha.2 的迁移项包括 agent loop 创建、std timer 键、workspace files hostId、transcript 宽度变量、input trigger、Remote 流等；alpha.3 主要影响在 `@deepseek-ai/dsh-llm/types` 上声明类型映射的 TypeScript 插件。本插件是纯 JavaScript bundle，只经官方公开的 `sidebar.panellist`、`main`、`sidebar.footer.action`、`conversation.composer.dock`、`conversation.input.model.label` 与 `webServer.register(auth:'required')` 协作，不注入 `timer`、不调用 `agentLoop.create()`／workspace files／transcript 私有结构，不受这些破坏性变化影响。
- 清单继续满足新版 bundle 要求：包名唯一 `dsh-commandcode`；`type: module`、`main`、`./client`、`./locale/*.json`、`./icon`、`./package.json` 显式导出；声明 `dsh.bundle.patch`、`dsh.client.platform: web`、图标、plain-text 描述、`engines.dsh: ^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`；补丁只插入自己的 `commandcode` 行；发行包显式白名单。
- **真实隔离宿主 DSH 0.4.0-alpha.3**：从 npm 临时安装完整 alpha.3 CLI（Node 24.15.0 对官方 `^24.22.3` 的 engine 警告不影响此临时验证），`verify-host` 基础 **55 项全部通过**。验证实际 0.12.0 bundle 清单加载、模型路由、设置保存、真实 fixture、五页工作区、底栏/侧栏公开槽位、引导、更新卡空闲状态等；未使用版本豁免、未改用户 Desktop 的安装或 profile 升级。
- 当前已安装 Desktop 仍是 `0.4.0-alpha.1`，真实宿主深／浅主题各 **58 项**通过；每主题计算对比度 **144 行**全部 AA（新增插件更新标题、版本、按钮、说明）。
- **最新正式候选版 `0.4.0-rc.1` 已用 0.12.0 最终 tarball 重新实测**：从 npm 在临时目录完整安装 rc.1 CLI，实际通过 `verify-host --packed` 实装最终 tarball。基础 **55 项通过**，深色与浅色各 **58 项通过**、每主题 **144 行**对比度全部 AA；插件加载、五页工作区、公开槽位、模型/用量/设置/个性化、引导与插件更新卡均正常，未发现需要额外改码的 rc.1 不兼容项。本次使用 Node 24.15.0，低于 rc.1 官方声明的 `^24.22.3 || >=26.13.1`，npm 仅给出 engine 警告；属于临时验证，不代替按官方要求版本部署。

## 3. 新增「插件更新」：只读检测，不自动安装

![设置页的插件更新卡片（隔离真实宿主 DSH alpha.1，深色）](assets/workspace-0.12.0/dark/update-card.png)

真实 Desktop 0.12.0 热重载后已实际点击「检查更新」：宿主请求 GitHub Releases，返回 `up-to-date`，卡片显示绿色「已是最新版本 v0.12.0」与检查时间，没有写入配置：

![真实 Desktop 0.12.0：检查更新返回已是最新版本](assets/workspace-0.12.0/live-desktop-update-check.png)

### 为什么不用 DSH 自带的更新检查

查看了 DSH 的官方 `dsh-plugin-manager`：它确实有 `listVersions(name, options)` 与 `updateBundle(name, version)`，客户端插件页对 `registry` 或固定在完整提交的 Git 安装可显示／执行更新。它会按本插件包名到 npm registry 查版本，然而：

1. 本插件当前以本地目录链接和发行 tarball 分发，插件管理器将这类来源视为不可按 registry 更新；
2. npm 上名为 `dsh-commandcode` 的包是 `codetin/dsh-commandcode-provider` 的另一个项目，并不是本仓库，查询它会比较错对象。

因此没有把官方 npm 查询结果冒充本插件更新，也没有自动运行 `dsh plugin add` 覆盖安装。新增独立、只读的 GitHub Releases 来源。

### 实现与安全边界

- **宿主侧模块** `lib/update-check.js`：公共仓库常量 `Plocr/dsh-commandcode`，`GET https://api.github.com/repos/Plocr/dsh-commandcode/releases/latest`，12 秒超时，无 Authorization、无 GitHub 令牌、不发送 Command Code 密钥或账户信息。手动点击才发起请求，无启动轮询。
- **SemVer 比较**：严格解析 `major.minor.patch[-prerelease]`，按 SemVer 数字 identifier／字母 identifier 优先级比较；区分 `update-available`、`up-to-date`、`current-newer`（本地版本领先最新稳定发布）、`no-release`。例如当前 `0.12.0` 看到 GitHub 上尚未同步的 v0.8.2 时会诚实报告“当前版本领先于最新正式版 v0.8.2”，不会谎称已是最新或乱提示降级。
- **只输出可信字段**：只接受 GitHub 返回的 tag、名称、发布时间，以及以 `https://github.com/Plocr/dsh-commandcode/releases/` 开头且无凭据的 HTTPS 发布页；发行包链接必须是同仓库 `/releases/download/` 下的 `.tgz`。release body 不送入浏览器渲染，非 tarball 或外域资产丢弃。网络错误、超时、限流403/429、HTTP错误、非JSON、无效版本／链接均返回稳定错误码，不把上游正文或堆栈显示给用户。
- **鉴权管理路由**：客户端只调用既有 POST `/api/dsh-commandcode/manage` 的 `{action:'check-update'}`；宿主在 `manage` 中执行检测。沿用 `auth:'required'` 的浏览器会话与 trusted-host 防线。动作不取写锁、不改 profile、不安装、不删除、不重载、不重启、不写任何设置或凭据。
- **界面**：工作区「设置」底部新增可见卡片「插件更新」，显示 `已安装 v0.12.0` 与「检查更新」按钮；状态区 `role=status aria-live=polite`，按钮加载时 `aria-busy`、禁用重复点击并保留箭头可达说明。成功时按状态显示「已是最新版本 vX」「发现新版本 vY」或「当前版本领先于最新正式版」及检查时间；有更新时只提供「查看发布说明」「下载发行包」链接（新标签 `noopener noreferrer`）。失败用 `role=alert` 和可操作的中文／英文原因，旧成功结果及链接立即清空，不残留误导。
- **边界**：这是通知／发现机制，不是自动更新器。用户需按发行说明手动安装新 tarball，或未来正式 npm 发布后由 DSH 插件管理器更新；本版未向任何 npm registry 推送本仓库包。

## 4. 回归与最终包

| 项目 | 结果 |
|---|---|
| 离线全量 | **672 tests / 94 suites / 672 pass / 0 fail** |
| 新增更新单测 | SemVer含预发布比较、available/current/equal/no-release、403限流、网络异常与abort超时、无效JSON/链接/资产链接过滤、无凭据请求 |
| 宿主集成 | 真实 `/manage` 鉴权 route 的 `check-update` 通过；mock GitHub 只收到1次GET，未产生配置写入；DOM 验证 idle→loading→available→network error→up-to-date、链接、重试、无写入 |
| 客户端构建 | `lib/client.js` **555693 bytes**，`npm run verify:client` 通过 |
| 真实宿主 alpha.1 | 深／浅各 **58 项通过**，对比度各 **144 行**通过；更新卡加载版本 v0.12.0、只读提示、按钮空闭状态与实时区域语义均核验；截取 update-card 深／浅图 |
| 真实 Desktop 实点 | 同命名空间热重载到 0.12.0，实际点击「检查更新」，GitHub `v0.12.0` release 已发布并返回 `up-to-date`；卡片显示已安装 v0.12.0、绿色已是最新版本、检查时间，无配置写入 |
| 真实宿主 alpha.3 | 完整安装的 npm alpha.3 基础 **55 项通过**，确认新版插件清单／槽位可用 |
| 最新正式候选版 rc.1 | 与 alpha.3 相比互不影响：rc.1 是该发布线更新的候选版。0.12.0 最终 tarball 在临时完整 rc.1 宿主实装：基础 **55 项**、深／浅各 **58 项**通过、各 **144 行**对比度通过，无需版本豁免或额外兼容补丁 |
| 最终发行 | `release/dsh-commandcode-0.12.0.tgz`，最终大小与 SHA‑256见交付消息；旧版 tar/notes 不随当前发行保留 |

版本、README、CHANGELOG、发行说明与截图统一为 0.12.0；既有索引、配置和用户选择不迁移、不重置。实际 GitHub 同步与 issue #5 回信结果见交付消息。未执行 git push之外的历史改写，不删除远端旧版 release。
