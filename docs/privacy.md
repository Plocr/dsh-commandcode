# 隐私与数据流 · Privacy and data flow

**摘要**：Command Code for DSH 是本地运行的 DSH 插件。插件作者不运营遥测、分析或崩溃上报后端，不接收你的 API Key、账号数据、对话内容或操作统计。只有你主动使用对应功能时，插件才会访问下文列出的目的地。

## 1. 出站目的地

| 目的地 | 端点（默认） | 触发时机 | 发送的数据 | 说明 |
| --- | --- | --- | --- | --- |
| Command Code 模型列表 | `https://api.commandcode.ai/provider/v1/models`（`sourceURL`） | 模型同步（自动同步默认开启）与目录预热 | 不带 API Key；带条件请求头 `if-none-match` / `if-modified-since` | 返回公开模型目录。 |
| Command Code 套餐目录页 | `https://commandcode.ai/docs/plans/<tier>`（`catalogURL`） | 同步或状态预热 | 不带 API Key | 公开页面，用于读取模型能力/价格快照；失败只降级，不阻断同步。 |
| Command Code 模型端点 | `https://api.commandcode.ai/provider/v1/chat/completions`、`/messages`、`/responses`（`targetBaseURL`） | 你在 DSH 选择已发布模型并发起对话、工具调用时，以及你手动运行模型诊断时 | API Key（`Authorization: Bearer` 或 `x-api-key`）与本次对话/工具请求内容（诊断为合成 `ping`）；ZDR 生效时，DSH `llm-pi-ai` 发起的本插件生成 route 推理请求额外携带 `x-cmd-zdr: 1` | 正常对话由 DSH 的 `llm-pi-ai` 路由发出，插件只生成路由，不额外复制或保存对话正文；诊断请求由插件直连发出，手动触发，不经过 `request-headers` waterfall，因此不附加 ZDR 头。ZDR 请求头不发给无关 provider 或模型发现请求。 |
| Command Code 账户与用量 | `https://api.commandcode.ai/alpha/whoami`、`/alpha/usage/summary`、`/alpha/billing/credits`、`/alpha/billing/subscriptions`（必要时带 `orgId`） | 打开用量/状态界面、原生状态条或面板可见、额度提醒检查、验证密钥、浏览器授权校验 | API Key；不发送对话内容 | 返回账户标识、套餐、积分/余额、周期用量汇总。 |
| Command Code 联网搜索 | `https://api.commandcode.ai/v1/web-search`（`usageBaseURL`） | `webSearch` 已开启且模型实际调用 `web_search` 工具时 | API Key、搜索查询文本与结果数量 | 默认关闭。 |
| Command Code Studio 授权页 | `https://commandcode.ai/studio/auth/cli` | 你点击「使用浏览器授权」 | 浏览器跳转参数：本机回环 `callback`、随机 `state`、`mode=redirect` | 授权后 Studio 将一次性 API Key 与 state 提交到 `127.0.0.1` 回环回调；校验通过才写入 DSH 凭据库。 |
| GitHub Releases API | `https://api.github.com/repos/Plocr/dsh-commandcode/releases/latest` | **仅当**你点击「检查更新」 | 无插件凭据、无账户数据；GitHub 可见普通 HTTP 请求信息（如 IP、User-Agent） | 返回最新正式版与链接；只读，不下载或安装。 |
| npm Registry（由 DSH 宿主代为访问） | 宿主 `pluginManager` 配置的 Registry（通常 `https://registry.npmjs.org/`） | **仅当**你在「宿主插件管理更新」点击「检查 npm 更新」，或在宿主更新流程中确认安装某版本 | 插件向宿主 `pluginManager` 提交包名与目标版本状态查询/更新请求；宿主按其机制访问 Registry，请求中不包含插件 API Key 或对话内容 | 仅适用于可写的 npm Registry 安装。插件不直接请求 npm，不自行下载或安装；GitHub/tgz 安装不进入该路径。 |
| 自定义端点 | 由 `sourceURL`、`catalogURL`、`targetBaseURL`、`usageBaseURL` 指定 | 仅当部署方或你修改了这些字段 | 同对应端点类型 | 默认值见上表。请只在你信任替代地址时修改。 |
| 插件作者服务器 | 无 | — | — | 插件没有遥测、分析 SDK、崩溃上报、广告或追踪器。 |

补充：

- **诊断**：在「用量与提醒 → 模型诊断」运行任意模式（`connection`、`stream`、`tools`）都会向当前模型的 Command Code 端点发送一次真实的最小模型请求（合成 `ping` 提示）。`connection` 为非流式请求，`stream` 请求流式响应，`tools` 只检查是否返回合法诊断工具调用、不执行工具。这可能消耗额度。返回给界面的错误文本最多保留 300 字符，并会把已知 API Key 与认证类请求头的值替换为 `[redacted]`。
- **模型请求内容**：对话与工具请求会按你的使用发往 Command Code，受 Command Code 的条款与隐私政策约束；这不属于插件作者的收集行为，也不在插件本地额外留存。
- **ZDR**：ZDR 是向 Command Code 请求的传输头（`x-cmd-zdr: 1`），实际是否提供、如何处理数据以及计费以 Command Code 的条款与 Studio 价格为准；插件只负责按配置加头/不加头，不声称模型支持 ZDR，也不自行改变上游的数据保留。默认关闭；全局开启后即使模型能力未声明也按用户选择发送；显式 `off` 例外阻止发送；上游拒绝（含 422）不会自动去头重试。该头只由 `llm-pi-ai/request-headers` waterfall 加到本插件生成 route 的推理请求上；手动运行模型诊断的直连请求不经过该 waterfall，不附加 `x-cmd-zdr`。
- **宿主插件管理更新**：只有你手动点击检查或确认更新时才调用宿主 `pluginManager`。插件只转发包名/版本并展示脱敏后的状态与结果摘要（不返回安装日志、原始诊断或凭据）；实际向 npm Registry 查询、下载、替换与失败回滚由 DSH 宿主执行，受宿主自身的网络与凭据策略约束。
- **原生 dsh-go 界面**：只复用同一个 `readUsage` 账户读取路径，不新增目的地；用量面板可见时最多每 60 秒刷新一次并合并请求。

## 2. 凭据处理

- **存放位置**：API Key 保存在 DSH 凭据库，引用名默认 `COMMANDCODE_API_KEY`（可由 `targetApiKeyEnv` 配置）；也可通过同名环境变量提供。插件设置只记录引用名；导出偏好不包含密钥、凭据引用、端点地址或请求头。
- **Write-only**：设置页、网页版新手引导与 dsh-go 原生新手引导的保存动作最终调用宿主凭据写入接口。保存后输入框清空，界面、面板数据、状态响应、插件配置、导出文件与日志都不回显明文密钥。`Config` 的 `apiKey` 字段声明为 `secret` 角色，用于宿主原生设置页的 write-only 表单；`targetApiKeyEnv` 为 `credential-ref` 角色。
- **验证与指纹**：验证密钥通过只读账户端点完成，不发送模型请求。插件用「引用名 + 密钥」的 SHA-256 指纹绑定验证结果与账户缓存，指纹只用于失效判断，不保存明文。
- **浏览器授权**：回调只绑定 `127.0.0.1`，使用随机 256-bit state、一次性尝试、15 分钟有效期、请求体上限与常量时间比较；响应禁止缓存。Studio 返回的密钥先经只读账户端点校验，校验通过才替换旧凭据；密钥被拒绝或端点不可达时保留原有凭据。密钥只在内存中停留到校验并写入凭据库，不写入日志或状态接口。
- **清除密钥**：在设置页清除后会从 DSH 凭据库删除该引用。若同名环境变量仍然存在，插件会继续读取它，并在界面提示来源仍是环境变量；要完全停用，请同时移除环境变量。清除后原生界面不再展示旧账户数据。

## 3. 本地存储

| 数据 | 位置/形态 | 内容 | 是否含密钥或对话正文 |
| --- | --- | --- | --- |
| 凭据 | DSH 凭据库 | API Key | 仅此处是明文（由 DSH 凭据库管理） |
| 插件设置 | DSH profile 设置中该插件配置行 | 非密钥偏好（含 `zdrEnabled` / `zdrModelExceptions`）、凭据引用名 | 否 |
| 插件状态文件 | profile 设置文档旁的 `<settings-document>.commandcode-<hash16>.json`，权限 `0600` | 各档位最近同步快照（模型清单、目录事实、价格快照）、提醒状态与通知、`lastAccountIdentity`（含密钥的 SHA-256 指纹） | 否（不含 API Key、对话正文） |
| 搜索侧车 | profile 设置文档旁的 `<settings-document>.commandcode-search.json`，权限 `0600` | 记住被本插件替换前的宿主搜索供应商选择（选择/恢复标记） | 否（不含查询文本或密钥） |
| 内存缓存 | 插件进程内 | 最近用量报告（含上游原始响应字段供诊断）、验证指纹、浏览器授权尝试、原生界面订阅状态 | 不含对话正文；进程卸载或重启后清除 |
| 会话用量汇总 | 按需从 DSH `sessionQuery` 读取，只读 | 时间戳、供应商/模型标识、上游报告的 Token 计数与据此估算的费用；全账户范围最多读取 500 个会话，超出记为缺口 | 否：提示词、工具参数、附件、流式分片不进入汇总，也不写入新文件 |

说明：

- **本地历史/成本分析**：0.15.0 发布包仅有按模型与 7/30/90 天窗口的只读 Token/估算费用汇总；post-0.15 main 已扩展为按 UTC 日/小时（分钟由 `includeMinuteBuckets` 显式开启）、模型/类型/分支/会话/轮次、outcome/error/retry/streamSpan 的聚合与 CSV/范围行，并加入价格快照 freshness/14 天提示与时段规则修复。仍**不收集、不上传、不落盘对话正文**；状态文件与日志也不包含正文。账户维度（事件无 serving-account）、真实请求延迟/TTFB、实际账单费用、过期快照后台自动重抓仍未实现。
- **提醒**：额度阈值、低余额与模型变化通知在本地评估并记录在插件状态文件；不会推送到插件作者或第三方。
- **日志**：插件日志只输出错误摘要，不输出 API Key；DSH 宿主自身的日志与凭据存储由宿主按其策略管理。

## 4. 你的控制项

| 操作 | 效果 |
| --- | --- |
| 不保存 Key / 清除 Key | 停止账户读取与原生用量显示；若环境变量仍在，插件使用环境变量来源。 |
| 关闭 `webSearch`（默认关闭） | 不注册/不使用基于本账号的 `web_search`；不会发送搜索查询。 |
| 关闭 `enableUsageTool`（默认开启） | 不再注册 `commandcode_usage` 工具，模型无法通过该工具读取账户汇总。 |
| 不点「运行诊断」 | 不会发送诊断用的真实模型请求。 |
| ZDR 保持关闭（默认） | 本插件生成的 route 不携带 `x-cmd-zdr`（除非显式按模型 `on` 例外）；显式 `off` 例外始终阻止发送。 |
| 不点「检查 npm 更新」/不确认宿主更新 | 不调用宿主 `pluginManager` 的更新检查或替换；不会由插件访问 npm Registry。 |
| 不点「检查更新」 | 不会请求 GitHub Releases API。 |
| 关闭 `enableBridge` | 本机设置卡片依赖的宿主桥接路由不再注册。 |
| 导出偏好 | 只包含非密钥偏好（含 ZDR 开关与模型例外）；不含 API Key、凭据引用、端点 URL、请求头。 |
| 禁用/卸载插件 | 停止计时器、原生界面与网络读取，移除本插件生成的模型路由；已保存的 Key 不会被卸载动作删除，需在设置页清除。profile 目录下的 `.commandcode-*.json` 状态文件不会由插件自动删除，可按需手动清理。 |

## 5. 第三方边界

- **Command Code**：模型服务、账户与用量端点、Studio 授权与联网搜索均由 Command Code 提供；发往这些端点的数据适用其条款与隐私政策。账户/用量端点不是公开文档化契约，插件只做防御式读取。
- **DeepSeek Harness**：凭据库、模型设置、会话历史与日志由 DSH 宿主管理；本插件不修改宿主存储格式，也不绕过宿主权限。
- **npm Registry / 宿主插件管理**：宿主 `pluginManager` 按 DSH 的配置与权限访问 npm Registry、下载包并执行替换/回滚；相关网络与数据处理适用宿主与 npm 的规则。
- **dsh-go**：由社区维护的 Android 客户端；原生界面中的数据由该客户端按自身策略保存与展示。
- **GitHub**：仅在手动检查更新时收到一个匿名 HTTPS 请求；不携带插件凭据或账户数据。

相关文档：[插件详情](DETAIL.md) · [兼容性与验证范围](compatibility.md) · [FAQ](FAQ.md) · [故障排查](troubleshooting.md)
