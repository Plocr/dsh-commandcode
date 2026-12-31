# 上游变更应急 runbook（Command Code / Provider API / Go）

> 适用版本：**0.17.0**；核对日期：**2027-01-01**（Asia/Shanghai）。本页是操作手册，不构成对上游稳定性或条款的保证；上游功能与条款以其官方文档/Release 为准。相关背景见 [实验特性](experimental.md)、[Go 兼容设计](design/go-compat.md)、[Go provider 适配器](design/go-provider.md)、[兼容矩阵](compatibility.md) 与 [多账号设计](design/multi-account.md)。

本插件依赖的上游面分三块，应急时必须先判断是哪一块：

| 上游面 | 本插件的接触点 | 影响范围 |
| --- | --- | --- |
| **Command Code 服务 / Provider API** | GOAT / Pro / Max 的官方 Provider API 生成路由、模型目录/同步、只读账户与用量读取（`lib/usage.js` 等）；默认模型 / 辅助模型候选 | 标准路由、多账户（非 Go 组）、dsh-go 原生面板的额度显示 |
| **Go（实验兼容，非官方）** | `commandcode-go` 独立适配器：`POST /v1/generate` + CLI 交互头（`x-cli-surface` 等）、NDJSON（非 SSE）、`individual-go` / `individual-go-v1` 计划识别、70 模型冻结快照、显式同意与 kill switch | Go 档账户、Go 多账户内部/组合路由、Go 的默认模型/会话迁移 |
| **DSH / dsh-go 宿主** | `engines.dsh`（`^0.3.0-rc.2` 或 `>=0.4.0-alpha.1 <0.5.0-0`）、宿主服务与扩展点、`dshGo` v1 原生贡献 | 加载、面板、路由、验证方式；详见 [兼容矩阵](compatibility.md) |

> 术语：**dsh-go** 是社区维护的 Android 客户端；**Go 档** 是 Command Code 的订阅档位。两者不是一回事。Go 档在本插件中属于**非官方实验兼容**，可能违反上游条款；用户勾选同意只表示知情，不是上游授权。

---

## 1. 触发条件（看到什么就进入本 runbook）

| 触发信号 | 典型表现 / 字段 | 可能原因 | 立即动作 |
| --- | --- | --- | --- |
| **401 / 403** | 标准路由：`AUTH` / 密钥被拒；Go 路径：`AUTH` / `unauthorized` / `forbidden`（401→`unauthorized`，403 非配额文案→`forbidden`）；Provider API 对 Go 账户返回 `403 upgrade_required` | Key 失效/被撤销/换号；账户权限或套餐变化；**Go 账户本就不能走 Provider API**；Go 端点/头被上游收紧 | 先核对当前套餐与 Key 是否有效；标准路由按提示重新授权/换 Key；**Go 路径 401/403 不改走 Provider API、不伪装 CLI 头**（`GO_COMPAT_FALLBACK_POLICY`: `fallbackToProviderApiForGo:false`、`fallbackOnAuthError:false`，保留原始状态与 body，展示前脱敏）。若出现新的 401/403 模式或 Go 端点疑似变化 → 按 §2 止血 |
| **429 / 额度耗尽** | `RATE_LIMIT` / `QUOTA` / `quota-exhausted` / `rate-limit`；Go 错误分类：429 带配额文案→`quota-exhausted`，否则 `rate-limit`；402→`quota-exhausted` | 5 小时/周/月窗口用尽、并发/速率限制、Go 的 5h 3 / 周 6 / 月 10 credits 上限 | 若启用了多账户（实验）：只允许在**同一套餐组内、尚未产生任何可见输出**时按优先级换号（首包前 429/quota/AUTH）；已输出后不重放；**跨套餐不会自动换号**，只能用户主动切换。否则提示额度/等待重置。不要为了绕过额度去改 Go 头或跨套餐兜底 |
| **5xx / 服务异常** | `SERVER`、网关 502/503/504、超时/传输错误 | 上游故障、网关变更、网络/代理 | 标准路由按宿主有界重试并提示；多账户组合路由声明**零宿主重试**，且非账号失败不重试/不换号（`SERVER` 不会触发换号）；仅当 Go 端点整体异常或条款变化时按 §2 止血；持续故障按 §5 反馈 |
| **模型目录异常** | `GET /provider/v1/models?view=client` 的 `schemaVersion` / `catalogVersion` / `data` 结构变化；条目数明显偏离（核对时 144 条，按 CLI 1.100.3 Go 规则过滤后 70 条）；同步结果为空/候选模型大量消失；`modelCatalogReady:false`；Go 同步出错；价格/折算表漂移 | 上游目录改版、字段更名、Go 计划规则变化、CLI 版本升级、快照过期 | 暂停任何快照更新，记录脱敏后的 `catalogVersion` 与响应结构；Go 同步异常先按 §2 止血；按 §4 人工核对快照。Provider API 的美元/价格表漂移用 `npm run verify:dollar` 复核（见 §4.3） |
| **Go 条款 / 端点 / 指纹变化** | 官方 Go Plan 文档收紧；官方 CLI 版本超过当前依据 `command-code@1.100.3`；`/v1/generate` 路径、`x-cli-surface` 等请求头、NDJSON 事件结构、计划标识（`individual-go` / `individual-go-v1`）变化；上游新增检测或拒绝；版本指纹不匹配导致需要重确认 | Go 被上游限制/下线，或内部接口变更 | **立即 §2：开启 kill switch 并撤销 Go 同意**；保持默认关闭；在不理解新行为前不要重新启用；更新设计文档与版本指纹后重测，见 §4 |
| **DSH / dsh-go 宿主升级后的异常** | 插件不加载、设置页/面板异常、`verify:host` 失败；dsh-go 原生设置页显示“暂不支持在这里设置”（已知上游 [dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)） | 宿主接口变化（预发布/补丁可能移动公开接口）、原生协议变化 | 对照 [兼容矩阵](compatibility.md) 的版本表；先在隔离 profile 跑 `verify:host -- --no-ui` / 完整 UI；Go 相关问题先保持 kill switch；插件回归可回退上一插件版本（见 §3） |

> 判定原则：**账号级问题优先不动全局**（换 Key/重新授权/等额度）；**Go 通道/条款级问题一律先止血再分析**；无法判断时按最保守路径（Go kill switch + 撤销同意），并在 issue 中脱敏记录。

---

## 2. 立即止血（目标：发现后 15 分钟内）

### 2.1 开启 Go kill switch（`goCompatKillSwitch`）

- **Web / Desktop 界面**：DSH → Command Code 插件 →「设置」→「**Go 档位实验兼容（非官方）**」区域 →「**立即停用（Kill Switch）**」。
- **dsh-go 原生界面**：原生「模型与档位」面板中撤销 Go 同意（「撤销 Go 同意」）；kill switch 的全局开关以 Web / Desktop 设置页为准（原生端当前暴露的是同意/撤销控制）。
- **宿主 manage 动作（排障 / 测试参考，不是新增 CLI）**：请求 `action: 'go-compat'`，body `{ op: 'kill-switch', enabled: true }`（客户端 `src/client/controller.js` → `lib/index.js`）。
- **实际行为（可核对代码）**：
  1. 先 `guard.setKillSwitch(true)` 并 `runtime.refresh()`——**即使配置持久化失败，本次运行也已先停用并注销 `commandcode-go`**；
  2. 再把 `goCompatKillSwitch: true` 写入插件配置（`lib/index.js` 的 `mutateOwn` → 宿主 settings 的插件配置段；该字段默认 `false`，不随便携配置导出）；
  3. 调用 `resyncAccountPool()` 同步多账户宿主，Go 内部账号路由与组合路由立即拆除（0.17.0 发行说明与 `tests/management-host.test.mjs` 覆盖）。
- **配置字段**：`goCompatKillSwitch`（`lib/index.js` schema 描述：开启后立即停用并注销 `commandcode-go`，释放后不会自动恢复用户同意）。运维/排障时把它保持在 `true`，直到确认修复版本已验证。

### 2.2 撤销 Go 兼容同意（与 kill switch 同时做）

- **Web / Desktop**：同一区域 →「**关闭并撤销同意**」；宿主 manage 动作 `action: 'go-compat'`、`{ op: 'disable' }`。
- **dsh-go 原生**：原生「模型与档位」→「**撤销 Go 同意**」（`lib/dsh-go-native.js` 的 `goDisable`）。
- **实际行为**：`guard.disable()` 清空同意状态（内存态立即清空并持久化 `goCompat` 状态）；runtime 注销 `commandcode-go`；`resyncAccountPool()` 让组合路由不再保留 Go 内部路由/模型（测试断言：`multiAccount.registered:false`、`reason: GO_PROVIDER_UNAVAILABLE`、`default-model` 推荐为空、`auxiliary-model` 模型为空）。
- **为什么必须同时撤销，而不是只开 kill switch**：
  - kill switch 本身**不删除已存的同意状态**；现有测试（`tests/go-runtime.test.mjs`、`tests/management-host.test.mjs`）显示：若之前已保存且在有效期/版本匹配的同意仍存在、账户仍为 Go，**释放 kill switch 会重新注册 Go 路由**。
  - 因此应急时不要「开一下 kill switch 再随手释放」；要彻底防止自动恢复，撤销同意（`disable`）或**持续保持 kill switch 为 `true`**。撤销后重新启用必须由用户重新阅读风险并显式勾选同意；不要替用户勾选、不要改状态文件代替同意。

### 2.3 确认 `commandcode-go` 注销与多账户路由清理（逐项核对）

| 核对项 | 期望状态（止血后） | 依据 |
| --- | --- | --- |
| Go 状态（`go-compat` `status` / 设置页） | `registered:false`、`allowed:false`；kill switch 场景 `killSwitch:true`、`reason:'kill-switch'`；撤销场景 `needsConsent:true`（或按账户状态显示 `account-unconfirmed`/`not-go`）；设置页显示「实验兼容已停用」/ Kill Switch 提示 | `lib/go-runtime.js`、`lib/go-compatibility.js`、`lib/index.js`；UI 文案 `goCompatKillActive` / `goCompatDisabled` |
| `commandcode-go` provider | 模型选择器/DSH「设置 → 模型」不再出现 `Command Code Go (Experimental)` 及其 Go 模型；`runtime` 的 `llm.registerAdapter` 注册已 dispose | `tests/go-runtime.test.mjs`、`tests/management-host.test.mjs` |
| 多账户组合路由（若已启用） | `account-pool` `status` / 顶部多账户入口不再列出 Go 内部路由或 Go 模型；组合路由 `registered:false`；只有当前套餐组账号保留；若仍有残留，重开 DSH 或在设置页停用再启用多账户（勿直接改凭据） | `lib/index.js` 的 `resyncAccountPool()`；0.17.0 发行说明「撤销 Go 兼容或触发 kill switch 时立即同步多账户宿主，避免组合路由保留假可用模型」；测试见上 |
| 默认模型 / 辅助模型 | 不再推荐 `commandcode-go`（推荐为空或当前套餐标准路由）；已打开的会话/默认模型若仍指向 `commandcode-go`，需用户手动重选可用路由 | 同上测试断言；`alignDefaultModelForGo` / `migrateGoSessions` 只在启用时做正向迁移，撤销/停用不会自动改回 |
| 原生 dsh-go 面板 | 底栏不再显示 Go 状态；恢复 GOAT/Pro/Max 走标准路径（可能需要重新同步/发布） | `lib/dsh-go-native.js`、[Android 真机复验（0.15.0）](design/android-verification.md) |
| 历史同意状态（备份/排障时） | 状态文件中 `goCompat` 同意已清空，或 `goCompatKillSwitch` 保持 `true`；**不得把旧同意原样带回** | `lib/profile-state.js`、`lib/go-compatibility.js`（`disable()` 重置状态） |

### 2.4 证据留存（脱敏）

- 记录：时间（时区）、插件版本、DSH / dsh-go 版本、操作系统/设备、账号套餐档位（Go/GOAT/Pro/Max，不记账号名）、错误分类（`AUTH`/`QUOTA`/`RATE_LIMIT`/`SERVER`/`TIMEOUT` 等）、HTTP 状态（401/403/429/5xx）、`catalogVersion`（若相关）、操作路径（是否释放过 kill switch、是否撤销过同意）。
- **禁止**：粘贴 API Key、`Authorization` / `x-api-key` / Cookie、完整请求体、对话正文/工具参数、账户名/邮箱；截图遮挡账户信息。Go 的 401/403 原始 body 在展示前需脱敏。
- 不要把真实 Key 写进测试夹具、文档、issue 或提交。

---

## 3. 回退路径

### 3.1 停止 Go 实验兼容，回到官方 Provider API 的 GOAT / Pro / Max 路由

1. **先止血**：按 §2 开启 kill switch 并撤销 Go 同意，确认 §2.3 各项（`commandcode-go` 注销、多账户 Go 路由清理）。
2. **确认档位**：账户套餐由只读账户接口自动识别（0.16.2 起已确认时自动切换）；在概览/设置选择目标档位 **GOAT / Pro / Max**。账户未确认/组织订阅不可用等情况下不会静默切换。
3. **重新同步**：触发同步（或「同步 / 发布模型」）。标准档走官方 Provider API，生成/更新 `Command | goat`、`Command | goat · Claude`、`Command | goat · Responses` 等 pi-ai 供应商行（具体行取决于当前套餐与上游 `supported_endpoints`；某个协议没有可用模型时不生成该协议路由，并在同步结果说明原因）。
4. **重选默认模型与会话模型**：此前 Go 启用时自动切到 `commandcode-go` 的默认模型、以及被迁移过的旧会话，停用后**不会自动改回**；请在模型选择器 / DSH 设置中改回当前套餐的标准路由（若旧会话停在不可用路由，先重新选择模型再发送）。
5. **最小验证**：重启后确认设置页/模型选择器无 `commandcode-go`，默认模型为当前套餐标准路由；发一条最小请求确认 HTTP 200。
6. **纯 Go 账户的边界（必须如实告知）**：Go 订阅**没有 Provider API 访问**，用 Provider API 会收到 `403 upgrade_required`。撤销 Go 兼容后，纯 Go 账户在本插件内**没有可用的生成通道**——应改用 Command Code 官方客户端，或由用户自行升级到含 Provider API 的 GOAT / Pro / Max。插件**不会**自动把 Go 请求回退到 Provider API，也**不会**为付费账户伪装官方 CLI 头（`GO_COMPAT_FALLBACK_POLICY` 全部为 `false`）。不要用改头/改路由的方式绕过。

### 3.2 备份与恢复策略

- 备份目标（仅放本机安全目录；**不要提交到仓库，不要贴 issue**）：
  1. 该 DSH profile 的**插件配置段**：包含 `plan`、`targetApiKeyEnv`、`goCompatKillSwitch`、多账户账号列表等；这里只有凭据引用，不含明文 Key（配置写入经宿主 settings `mutate`，见 `lib/index.js`）。
  2. 该 profile 的**插件状态文件**：位于宿主 settings 文档 `documentPath` 同路径旁的 `.commandcode-<sha256(entryId) 前 16 位>.json`（`lib/profile-state.js` 的 `profileState`；`entryId` 为插件配置行 id，默认命名空间 `commandcode`）。其中含 `goCompat`（Go 同意/启用状态）、`plans`、`notifications`、`alertState`、`lastAccountIdentity`、`multiAccountUsage` 等元数据；文件以 `0600` 权限原子写入。**状态文件不保存 API Key**。
  3. 可选：当前已安装插件版本的 `.tgz` 与 SHA-256（来自 npm 或 GitHub Release），用于插件本身回归时回退。
  - API Key 保存在 DSH 凭据库，不在以上文件中；**不要导出/复制凭据库**到仓库、日志、issue 或截图。
- 恢复规则：
  1. 恢复前先停止 DSH（至少确保该 profile 的插件已停止），避免运行中的插件回写状态。
  2. **先确保 `goCompatKillSwitch: true`**（或在启动后又立即开启），再恢复配置/状态文件；启动后按 §2.3 核对 `registered:false`。
  3. **不要把旧的 `goCompat` 同意状态原样恢复**：恢复整份状态文件前，清除其中的 `goCompat` 字段（或只恢复不含 `goCompat` 的其余状态）；否则在 kill switch 关闭时，旧同意可能让 Go 路由**未经重新同意自动注册**。恢复备份不等于重新授权。
  4. 只有用户重新阅读风险并在界面上显式勾选同意、且当前账户仍为 Go 时，才可重新启用；解除 kill switch 本身不会替用户同意，但**若旧同意仍在**则可能恢复注册（见 §2.2），所以撤销/清空同意是硬前置。
- 插件版本回退：若问题来自新插件版本（不是上游 API 变化），npm 安装可通过 DSH 插件管理/重新安装上一版本，GitHub/tgz 安装需重新安装对应版本包；回退后重新核对配置与状态。**上游 API/条款变化时，回退插件版本不能解决**，必须保持 Go kill switch 并评估是否下线 Go 实验兼容。

### 3.3 回退验收清单

- [ ] `commandcode-go` 已注销，模型选择器/DSH「设置 → 模型」无 `Command Code Go (Experimental)` 与 Go 模型。
- [ ] 多账户（若启用）组合路由与顶部入口无 Go 内部路由/模型；当前组只含当前套餐账号。
- [ ] 默认模型、辅助模型推荐、相关会话模型均不再指向 `commandcode-go`。
- [ ] 当前套餐的标准路由（GOAT/Pro/Max）已同步并可发最小请求；无 `403 upgrade_required` 异常路径。
- [ ] 重启后上述状态保持；`goCompatKillSwitch` 状态符合预期（应急期间保持 `true`）。
- [ ] 备份/恢复过程中未把旧 Go 同意原样带回；未导出任何密钥。

---

## 4. Go 快照刷新 / 核对流程（人工；先说明缺口）

### 4.1 现状与缺口

- `lib/go-models.js` 是**冻结、可审查的快照**：70 个 Go 计划模型，取自官方 CLI 远程目录 `GET https://api.commandcode.ai/provider/v1/models?view=client`（`catalogVersion 8b7e791c1520d73e2b41fc336971713f3a64dc93914725525cd041fa3d201814`，2026-12-28，144 条目录按 CLI `1.100.3` 的 Go 计划访问规则过滤）；文件注释要求「仅在重新核对新的 `catalogVersion` 后更新」。`isGoModelCatalogReady()` 只在已验证的非空快照存在时为 `true`；`modelCatalogReady:false` 时启用按钮不可用。
- **没有自动命令**：仓库目前**没有**自动刷新 Go 模型快照的生成脚本或 npm 命令（`scripts/` 下无对应生成器；`npm run verify:dollar` 只校验美元/积分折算表，不核对 Go 目录）。快照与版本指纹（`GO_COMPAT_HEADER_VERSION` / `GO_COMPAT_IMPLEMENTATION_VERSION` / `GO_COMPAT_CONSENT_VERSION`）都是**人工随上游变化维护**；不要假设插件运行时会自动刷新快照或自动跟随上游。现有相关证据只有 `tests/go-models.test.mjs`（快照来源/过滤/冻结，3 项）与 `tests/go-compatibility.test.mjs` 等单元测试。
- 版本指纹变化会触发既有同意重确认（三版本逐项严格匹配）；若端点/头/事件结构变化，必须同时更新实现与依赖版本指纹，不能只改快照。

### 4.2 人工核对 / 刷新步骤（只在触发条件命中时执行）

> 开始前：按 §2 保持 kill switch，并撤销 Go 同意；不要让实验路由在核对期间保持注册。

1. **确认官方 CLI 版本**：当前静态依据是 `command-code@1.100.3`（2026-12-28 核对）。若上游发布新版本，先静态检查新 bundle 的生成端点、请求头（`x-cli-surface` 等）、NDJSON 行解析、计划表（`individual-go` / `individual-go-v1`）与模型访问规则；记录包版本与检查日期，不联网执行未审查的 CLI 代码。
2. **匿名核对目录端点**：不带 `Authorization` 请求 `GET https://api.commandcode.ai/provider/v1/models?view=client`，记录脱敏后的 `schemaVersion`、`catalogVersion`、`refreshAfterSeconds`、`data` 条目数（此前 144；核对日期 2026-12-28）。若结构/字段变化，先按 §1「模型目录异常」处理。
3. **按 Go 计划规则重新过滤**：沿用 CLI 当前版本的过滤规则（此前：非 hidden、`category: opensource`、`minimumPlan` 在 Go rank 内），把结果与 `lib/go-models.js` 的 70 条逐一对比（新增/移除/更名/上下文/价格字段）。
4. **人工更新快照与出处**：仅在确认新 `catalogVersion` 后更新 `GO_MODEL_SNAPSHOT`（含 `sourceCatalogVersion` / 抓取日期 / 来源列注释）。**运行时不得自动重写快照**；不要把未经核实的模型写进快照或宣传。
5. **如协议/指纹变化**：更新 `lib/go-compatibility.js`（`GO_COMPAT_GENERATE_PATH`、`GO_COMPAT_HEADER_VERSION`、`GO_COMPAT_IMPLEMENTATION_VERSION`、`GO_COMPAT_CONSENT_VERSION` 及协议转换/错误分类）、`lib/go-provider.js` 流适配与 `lib/go-runtime.js`；版本变化要让旧同意失效并强制重新确认。更新 [go-compat 设计](design/go-compat.md)、[go-provider](design/go-provider.md)、[experimental](experimental.md) 与 [兼容矩阵](compatibility.md)。
6. **验证**：
   - 单元与契约测试：`node --test --test-timeout=60000 tests/go-models.test.mjs`、`tests/go-compatibility.test.mjs`、`tests/go-provider.test.mjs`、`tests/go-runtime.test.mjs`，再跑 `npm test`；
   - 真实 Go 账户最小验收：经适配器发最小 `/v1/generate`（reasoning / max-tokens 与 tool-call；脱敏记录 HTTP 状态、NDJSON 事件、usage、finish、headers），再覆盖错误/取消/图片 fail-closed/长输出/多轮 tool-result；**不要**把测试密钥/账户写入仓库或文档；
   - 确认 401/403/429/配额、5xx 的错误分类与「不回退、不伪装头」策略仍然成立（`GO_COMPAT_FALLBACK_POLICY`）。
7. **发布条件**：快照/实现更新后，仍保持默认关闭、显式同意、kill switch；发布说明写明 `catalogVersion`、CLI 版本、验证范围与未覆盖边界。全部未验证前不把 Go 写成「官方支持」或「已验证完整可用」。

### 4.3 Provider API 侧的快照/漂移核对（非 Go）

- 美元/积分折算表：本地跑 `npm run verify:dollar`（strict；快照超过 14 天会失败）；CI/发布使用 `npm run verify:dollar -- --allow-drift`（实时目录漂移仅 warning、不阻断，快照超过 14 天仍失败）。
- 价格快照后台刷新：`pricingRefreshEnabled` 为可选配置（默认关闭），仅读取公共目录、14 天新鲜度/6 小时冷却，不重写生成路由（见 [模型显示与价格快照](design/model-display.md)、[成本分析](design/cost-analytics.md)）。
- 模型目录/同步异常：按同步结果与诊断信息定位；不要自动重写用户路由或隐藏模型。DSH 宿主升级的核对方式见 [兼容矩阵](compatibility.md)。

---

## 5. 升级与支持渠道

### 5.1 本插件

- 仓库与 Issues：<https://github.com/Plocr/dsh-commandcode>（Bug / Feature 模板；请附脱敏信息）。安全漏洞不要公开提 issue，按 [SECURITY](../SECURITY.md) 的 GitHub Security Advisory 私密报告；暂时无法使用时只公开说明需要私下联系，不披露细节。
- 版本记录：[CHANGELOG](../CHANGELOG.md)、[0.17.0 发行说明](../RELEASE_NOTES_0.17.0.md)；验证边界见 [兼容矩阵](compatibility.md)。
- 安装/升级命令（来自发行说明）：
  - `dsh plugin --profile web add @plocr/dsh-commandcode@0.17.0`
  - GitHub / 本地 tarball 安装：`dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.17.0` 或 `dsh plugin --profile web add ./plocr-dsh-commandcode-0.17.0.tgz`
  - npm 安装的拷贝可在 DSH 插件「设置 → 插件更新」经宿主 `pluginManager` 检查并更新（仅可写 npm Registry 安装；GitHub/tgz 等需重新安装）。
- 升级 Go 相关改动后需要重启 DSH 以加载新宿主与客户端；本插件不做遥测，问题主要靠用户反馈与人工复现。

### 5.2 上游

- Command Code 官方文档：Go Plan <https://commandcode.ai/docs/plans/go>、Provider API <https://commandcode.ai/docs/provider>（以官方最新内容为准；Go 仅限官方客户端、Provider API 上 Go 返回 `403 upgrade_required` 是 2026-12-28 核对到的官方口径）。
- dsh-go 上游：<https://github.com/ccch1mneyyy/dsh-Go>（已知第三方原生设置页问题 [issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)；Key 请在原生「新手引导」/「模型与档位」面板操作）。
- DSH 上游：<https://github.com/deepseek-ai/deepseek-harness>。
- 本项目是第三方插件，不是 Command Code 或 DeepSeek 的官方仓库；上游服务/条款问题请联系对应上游，插件问题在本仓库反馈。**不要**在公共 issue 里粘贴 API Key、认证头、对话正文或未脱敏日志。

---

## 6. 发布后 72 小时观察

> 说明：本插件**没有遥测/自动上报**（不收集对话正文、提示词或工具参数）。观察面 = GitHub Actions / Release / npm 页面 + GitHub Issues/讨论 + 维护者本地与用户反馈的人工验证；没有自动监控面板，不要假装有实时遥测。

| 时间窗 | 观察项 | 动作 / 判定 |
| --- | --- | --- |
| **0–2 h** | tag Release workflow 是否成功（可对照 0.17.0 的 [run `52887029705`](https://github.com/Plocr/dsh-commandcode/actions/runs/52887029705)：14/14 job success；10 个 verify matrix job 在 ubuntu/windows × DSH 0.3.0-rc.2 / 0.4.0-rc.1 / 0.4.0-rc.2 / 0.4.1-alpha.1 / latest-0.4.x 上运行 `verify:host --no-ui`）；GitHub Release 资产与校验文件；npm 状态 | 失败先停下发布/修复；成功则记录 run id、版本、tag commit（0.17.0：`2c990cc6…`，Release 2026-12-31，资产 `plocr-dsh-commandcode-0.17.0.tgz` 2,705,220 bytes） |
| **2–24 h** | Issues/讨论按分类汇总：401/403（是否 Go 相关 `upgrade_required`）、429/quota、5xx、模型目录/同步异常、Go 端点/头变化、多账户换号异常、dsh-go 原生面板异常、DSH 版本加载失败 | 每类记录首现时间、版本/平台、复现步骤；命中 §1 触发条件就按 §2 止血并按 §3 回退/修复。单个 Key 401 指引重新校验/授权；跨套餐自动换号若出现即视为缺陷（设计上不允许） |
| **24–72 h** | 修复版本是否已验证；Go kill switch 保持期间是否有重新启用需求；`catalogVersion` 是否变化；真实设备/读屏/双账号验证是否仍缺 | 决定保持 kill switch 或发布修补版；发布前按 §4 验证；把观察结论写入 Release notes / CHANGELOG，必要时更新 [兼容矩阵](compatibility.md) 与 [路线图](roadmap.md)；72 h 后输出简短复盘（问题分类、处理、遗留缺口） |
| **贯穿 72 h** | 证据卫生 | 所有 issue/回复脱敏；不把用户真实账户/Key/对话贴入公开区；不在未验证前宣称“已修复/已通过” |

**升级/回退判定速查**

- Go 端点/头/条款变化 → **保持 Go kill switch + 撤销 Go 同意**，发说明并修复版本；修复后仍需重新测试与显式同意。
- Provider API 大面积 5xx 或 401/403 → 先定位上游状态/官方公告，必要时公告等待、提示备用 provider；不要绕过计费/授权。
- 目录 `catalogVersion` 变化 → 人工核对快照（§4），核对前不推新快照。
- 多账户出现跨套餐自动换号 → 立即上报并按设计约束排查（只允许同套餐组内换号）。
- 新插件版本回归 → 回退到上一插件版本（npm/重新安装），保留脱敏记录并修复；与上游变化区分。

---

## 7. 记录模板（排障留档用，脱敏）

| 字段 | 示例 / 说明 |
| --- | --- |
| 时间 | `2027-01-01 10:00 +08:00` |
| 插件 / DSH / dsh-go | `0.17.0` / `0.4.1-alpha.1` / `2.3.3`（如适用） |
| 平台 / 设备 | Windows 11 / vivo V2324A（Android 17）等 |
| 套餐档位 | Go / GOAT / Pro / Max（**不写账号名/邮箱/Key**） |
| 触发类别 | 401/403、429/额度、5xx、模型目录异常、Go 条款/端点变化、宿主升级 |
| 症状与分类 | 如 `AUTH` / `QUOTA` / `RATE_LIMIT` / `SERVER` / `TIMEOUT`；`catalogVersion`（若相关） |
| 操作 | 是否 kill switch、是否撤销同意、是否清理多账户路由、是否回退插件版本 |
| 核对结果 | §2.3 / §3.3 逐项结果；是否重启后保持 |
| 后续 | 是否发布修补版、是否更新文档、是否保持 kill switch |

相关文档：[实验特性](experimental.md) · [Go 兼容设计](design/go-compat.md) · [Go provider 适配器](design/go-provider.md) · [多账号设计](design/multi-account.md) · [兼容矩阵](compatibility.md) · [路线图](roadmap.md) · [故障排查](troubleshooting.md) · [SECURITY](../SECURITY.md)
