# 故障排查 · Troubleshooting

按现象查找。提交 issue 前请先看 [FAQ](FAQ.md)，并按 [CONTRIBUTING](../CONTRIBUTING.md) 的最小复现要求提供**脱敏**信息；不要在 issue、截图、日志中粘贴 API Key、请求头或对话正文。

## 凭据与浏览器授权

### 提示没有 API Key / `no-api-key`

- 检查「设置 → Command Code」是否已保存密钥，以及保存后连接状态是否变为已连接。
- 环境变量方式要求变量名与 `targetApiKeyEnv` 一致（默认 `COMMANDCODE_API_KEY`）。设置后需重启 DSH 才能被启动环境读取。PowerShell 示例：`$env:COMMANDCODE_API_KEY = '[YOUR_COMMANDCODE_API_KEY]'`；bash 示例：`export COMMANDCODE_API_KEY='[YOUR_COMMANDCODE_API_KEY]'`。不要写入版本库或贴到聊天里。
- 密钥保存在 DSH 凭据库，不在插件配置文件里；换机器或换 profile 后需要重新保存或设置环境变量。

### 密钥被拒绝（401/403，`api-key-rejected`）或验证失败

- 在 Command Code 账户页面确认 Key 未撤销/过期，或重新用「使用浏览器授权」取得新 Key。
- 检查是否有复制空格/换行。插件会修剪首尾空白；含内部空白或不可见 ASCII 以外的字符会被拒绝。
- 若账户端点不可达（`key-verify-network` / `key-verify-unavailable`），先排查网络/代理，再点「验证」。不要反复保存无效 Key：浏览器授权校验失败时会保留旧凭据。

### 保存失败：凭据库不可写

- 界面提示「密钥未能保存，请确认 DSH 凭据库可写后重试」，或错误码 `credentials-unavailable` / `credentials-write-failed`。
- 确认 DSH profile 目录可写、磁盘/权限正常、宿主提供了凭据服务；远程或容器部署请检查挂载权限。
- 也可改用环境变量作为临时替代。

### 浏览器授权：没有自动打开 / 按钮消失 / 提示被拒绝

- 自动打开浏览器失败时，设置页会保留「打开 Command Code 授权页面」按钮，可手动打开；授权链接 15 分钟有效。
- 离开设置页不会取消授权，返回后可继续；只有点「取消登录」、超时、完成或宿主卸载才关闭回环监听。
- 回调只绑定 `127.0.0.1`。浏览器和插件不在同一台设备（远程主机、SSH、容器转发）时回环不可达，请在主机侧保存 Key 或设置环境变量，不要把端口暴露到局域网/公网。
- 本机端口可能被安全软件或防火墙拦截，或回调地址被占用；可点「取消登录」后重试，或直接手动粘贴 Key。
- 无效 state 返回 403、过期或取消会给出对应提示；重新发起即可。

### 清除 Key 后仍显示「来自环境变量」

清除只删除 DSH 凭据库里的引用；同名环境变量仍然存在时会被继续使用。移除环境变量并重启，或把 `targetApiKeyEnv` 改为别的引用名。

## dsh-go 手机端

### 「设置」页显示「暂不支持在这里设置」

这是 dsh-go 2.3.3 Android 版的已知上游问题（[dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)），影响所有第三方插件的原生设置页，不是本插件缺陷。请在「全部功能 → 新手引导」面板内粘贴 API Key 并点「保存密钥」；上游修复后原生设置页会自动使用插件声明的 `apiKey` / `targetApiKeyEnv` 字段。

### 原生表单没有密码框、保存后不回显

dsh-go 原生自定义视图没有密码字段类型，新手引导使用普通文本框；保存成功后字段被清空，面板数据只返回空值，密钥不回显到面板、配置或导出。对可见输入有顾虑时，在私人环境下输入，或改用桌面/网页版设置页面保存，或在主机侧设置环境变量。

### 状态条 / 用量面板 / 模型与档位不出现

- 原生界面只在 dsh-go 的**本机引擎**生效；连接 SSH、远程或中转主机时按宿主能力降级，不保证显示，请在主机侧配置 Key。
- 用量面板可从「全部功能」、会话标签与插件详情进入；「新手引导」与「模型与档位」在「全部功能」中。
- 确认 dsh-go 版本；0.15.0 新增精简用量面板与「模型与档位」面板，已通过官方 dsh-go 检查器与测试宿主验证（中英文各 10 views、0 fatal、4 原生贡献，测试宿主动作通过）；**Android 真机 0.15 复验已在发布后补做**（vivo V2324A / Android 17 / dsh-go 2.3.3；用户真实 GOAT Key 的保存/刷新/账户用量/重启持久化与仍未覆盖的边界见 [Android 真机复验](design/android-verification.md)）。旧版 dsh-go 或旧插件包不包含这些项。
- 面板显示过期数据是读取失败后的保护行为：保留上次结果并标注过期，点「刷新用量」重试；清除 Key 后不再展示旧账户数据。

### 诊断里出现「提示太频繁 /runtime/cc-guide/effects」或「插件已停用或找不到 /runtime/cc-usage」

- 前者是旧版反复刷新产生 toast 被 App 节流；0.14.0 已移除刷新动作的 toast，升级插件版本即可。
- 后者是在同一次 App 进程里卸载重装留下的旧诊断：完全关闭再重新打开 dsh-go 后清零。
- 从本地导入新包前需先卸载旧的同名插件，再选择新 `.tgz`；若导入后仍看到旧诊断，完全重启 App。0.14.0 实机重启后详情显示「原生界面 · 视图 1.4 KB 正常」。

### 「同步 / 发布模型」或切换档位失败

- 面板提示「模型发布失败，请检查 API Key、网络和档位后重试」时，依次检查：Key 有效、网络可到 Command Code、所选档位在账户中可用。
- 切换档位只保存 `plan`；发布才会同步并写入路由。发布失败不会改动当前对话选择的模型。
- 自动同步关闭（`autoSync: false`）时仍需手动点「同步 / 发布模型」。模型清单为空时先同步一次。

## 安装与升级

### 从 npm 安装到的是别的项目 / 找不到包

实际查询结果：`npm view dsh-commandcode` 返回版本 **0.3.0**、维护者 **`code_tin`**，是另一个项目；`@plocr/dsh-commandcode` 返回 **404**；本机 `npm whoami` 为 **ENEEDAUTH**，NPM_TOKEN、包名归属与 scope 权属未确认。0.15.0 已于 2026-12-28 通过 GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0) 发布，但 npm 上没有本项目版本（tag workflow 的 npm job 实际跳过发布）。请从 GitHub Releases 下载 `.tgz`（`dsh plugin --profile web add ./dsh-commandcode-<version>.tgz`），或安装 `github:Plocr/dsh-commandcode#v<version>`；不要安装 npm 上的同名包。详见 [README](../README.md)。

### 宿主插件管理更新不可用 / 显示「不是 npm Registry 安装」

- 该区域（「宿主插件管理更新」）只在 **DSH 宿主提供可用 `pluginManager`** 且本插件是**可写的 npm Registry 安装**时可用。GitHub、tarball、本地包会明确显示「不是 npm Registry 安装」；这不是故障，请继续用下方 GitHub Releases 只读检查并手动升级 `.tgz`/GitHub 引用。
- 宿主版本没有插件管理服务会提示未提供；宿主管理只读时会提示只读。这是宿主能力/权限限制，可升级 DSH 或以宿主管理员方式处理。
- 当前 npm 上的 `dsh-commandcode` 属于别的项目（0.3.0 / `code_tin`），本项目 0.15.0 已通过 GitHub Release 发布但未发布 npm 包，且 `@plocr/dsh-commandcode` 为 404、`npm whoami` 为 `ENEEDAUTH`、`NPM_TOKEN` 未配置（tag workflow 的 npm job 实际跳过发布）；因此现实中 GitHub/tgz 安装不能靠这条路径更新，不能把 npm 上同名包的版本当成本插件的可用更新。
- 「检查 npm 更新」失败（`network` / `not-found` / `unknown` / `version-list-failed`）时检查宿主到 npm Registry 的网络/代理；插件不直接访问 npm。

### 点击「通过宿主更新到 v…」失败或页面中断

- 版本替换由宿主 `pluginManager` 执行，插件可能被卸载/重载；页面若中断，重新打开 DSH 后查询当前版本，不要重复点击。
- 宿主返回失败且摘要显示「宿主已恢复旧版本」时，以该摘要为准重新核对版本；仍异常时查看宿主自身日志与错误分类（如 `invalid-version`、`not-newer`、`not-listed`、`incompatible-version`、`busy`、`cancelled`、`update-failed`）。
- 不兼容或弃用版本会在列表/结果中标记（不兼容版本不可选；弃用说明随结果提示）。GitHub/tgz 安装不提供该一键路径，也不使用 `acceptUnverified` 跳过检查。

### 升级后界面还是旧逻辑 / 宿主半侧未更新

- 桌面端更新包后若界面显示「宿主半侧还是 … 进程」类提示，请**完全退出 DSH Desktop（含托盘）再启动**，只关窗口可能仍留着旧宿主进程。
- 手机端按上文重新卸载/导入并完全重启 App。
- 不要同时启用旧新两个同名包；升级前备份 profile 的插件设置与 `.commandcode-*.json` 状态文件。

### 「当前 profile 未加载官方 llm-pi-ai 插件」

生成的模型路由依赖 DSH 自带的 `llm-pi-ai` 集成。请确认使用完整 DSH Desktop/Web profile，且该集成未被禁用；精简或自定义 profile 可能缺少它。

### 模型设置只读 / `syncErrReadOnly`

当前部署的模型设置服务为只读或不可用，插件无法写入供应商路由。检查 DSH profile 权限、是否只读挂载，或宿主版本是否受支持（见 [compatibility](compatibility.md)）。

## 模型同步与对话

### 同步失败 / 模型列表为空

- `syncErrFetch`：检查到 `api.commandcode.ai` 与 `commandcode.ai` 的网络；公司代理需在宿主/系统侧配置。模型列表失败会中止同步；套餐目录失败只降级，不影响模型发布。
- 上游返回 0 个模型或当前档位没有可用模型时，同步结果会说明；确认账户套餐与上游状态。
- 同步设置写入冲突（`sync-busy`、配置在同步中再次变化）时，等待当前同步完成后再点「创建 / 更新」。
- 预览后模型目录或设置发生变化会提示预览失效，重新预览即可。
- 只有开启了 `onlyFavorites` 才会只发布收藏；隐藏的模型不会发布。

### 某个模型发布不了 / 被跳过

- 模型是否发布由实时 `supported_endpoints` 与所选档位决定；没有模型声明某协议通道时，该通道不会生成路由，并给出原因。
- 若同一模型同时支持多个通道，按优先级选择一个（同时支持 `/chat/completions` 时走 OpenAI 形状）。
- 可用「模型诊断」确认是鉴权、模型不可用、参数被拒、额度耗尽还是网络问题；分类包括 `credential-invalid`、`model-unavailable`、`effort-rejected`、`quota-exhausted`、`stream-failed`、`stream-corrupt`（损坏的完整流帧，不自动重发）等。

### 长对话被网关拒绝、流中断或提示上下文过大

- 默认 `contextGuardRatio: 0.7` 会在接近路由窗口时用 DSH 自带 pruner 收缩过大的工具结果；`recoverUpstreamOverflow: true` 会在网关拒绝或丢请求时重试一次，第二次拒绝再压缩一个区域。
- 若手动把 `contextGuardRatio` 设为 0，或关闭 `recoverUpstreamOverflow`，长会话更容易触发上游拒绝；恢复默认通常即可。
- `maxContextWindow` 是最后手段：它会让 DSH 更早、且永久性地摘要，不是扩容方案；`0` 才是使用上游声明的窗口。
- 仍失败时先查上游状态与网络，再提供脱敏的会话 ID、模型 ID、错误分类与时间。

### 推理档位被上游拒绝

- 确认该模型是否声明了对应档位；未声明的档位在界面不会提供，绕过界面直接请求会报 `unsupported-effort`。
- 已知不支持原生 `max` 的模型会被映射为 `high`；如果仍收到参数拒绝，可在「模型」里换档位或关闭扩展推理后重试，并在 issue 里附上模型 ID 与诊断分类。
- 上游单独以 `REASONING_LIMIT` 拒绝时，是否重试由 DSH 宿主的 `retryPolicy` 引擎决定；本插件只写策略、不执行重试，0.15 的插件侧不提供额外重试保证。

### 429 / 限流 / 5xx / 传输超时

- 插件对可重试的网络错误与部分上游状态写入有界重试策略；实际重试由 DSH 宿主的 `retryPolicy` 引擎执行（`resilientModelRetries` 在宿主支持时为真，默认 8 次上限）。持续失败时检查账户额度、上游状态与网络。
- 诊断可能显示 `rate-limited`、`quota-exhausted`、`timeout`、`network` 等分类；这些不是密钥问题。429 带 `insufficient_quota`/配额文案或 402/403 配额文案时归类为 `quota-exhausted`，普通 429 为 `rate-limited`。
- 账户用量/密钥验证端点全部失败时也会区分原因：全 402，或全 429 且每个失败端点的错误响应（有界读取，不展示正文）都表明额度耗尽时显示额度耗尽；否则全 429 仍显示限流。若确认密钥有效但提示额度耗尽，等待额度重置或补充额度后再试，不必反复重填密钥。

## 用量、提醒与搜索

### 模型诊断有什么副作用？

每次诊断（`connection` / `stream` / `tools`）都会发送一次真实的最小模型请求，可能消耗额度；不是只读探测。`tools` 只检查返回的工具调用，不执行工具。错误详情会截断并脱敏已知密钥与认证类请求头。

### ZDR 已开启但请求没有带 `x-cmd-zdr` / 或想确认是否生效

- 默认关闭（`zdrEnabled: false`）。在「用量与提醒 → ZDR（零数据保留）」打开总开关，或给目标模型设 `模型=on` / `provider/模型=off` 例外（每行一条，值的 `=` 分隔；格式错误会拒绝保存）。
- 请求头只由 DSH 0.4 的 `llm-pi-ai/request-headers` waterfall 加到**本插件生成的 route 的推理请求**上；不发给无关 provider，也不发给模型发现请求。DSH 0.3 未验证支持该扩展点，0.3 上不应假定生效。
- 显式 `off` 例外会阻止发送。总开关开启时，能力未声明的模型仍按用户选择发送请求头，界面只显示「已开启」，不表示模型支持 ZDR（能力保持 `unknown`）。
- 上游拒绝 ZDR（包括 HTTP 422）不会自动去掉请求头重试；请关闭 ZDR、改用支持/可接受的模型或 `off` 例外后重试，并查看返回错误。**ZDR 可能更贵，真实单价以 Studio 为准。**

### 用量显示不可用、只有部分数据，或一直读取中

- 账户四个端点各自降级：单个端点失败会显示能读到的部分并标注部分不可用；全部失败才报告原因（网络/服务/密钥）。
- 数据有约 3 秒的内存缓存与合并请求，界面刷新可能不会立即反映刚发生的调用；点界面刷新或稍等。
- `usage-misconfigured` 表示 `usageBaseURL` 不是合法 http(s) URL；恢复默认或改成可信地址。
- 美元估算只在上游有价格快照时给出；估算会标日期，不是账单。缺失的月度上限等会显示未知。

### 提醒不触发

`alertThresholds.enabled` 默认关闭，需在「用量与提醒」中开启；相同阈值状态不会重复提醒，直到恢复或周期重置。提醒只在插件运行且读取账户用量时评估，不会推送通知到插件作者。

### `web_search` 工具不可用或失败

- 默认关闭：在设置中开启 `webSearch` 后重新加载/重启宿主，并确认搜索供应商选择被本插件接管。
- 失败可能来自 Key 无效、配额限制或网络；`web_search` 使用当前 Command Code 账户，不需要也不接受单独的搜索凭据。
- 一次搜索返回的结果数量为 1–10，默认 5；工具调用是否计入额度以上游规则为准。

### 模型看不到 `commandcode_usage` 工具

确认 `enableUsageTool` 未被关闭，且当前宿主 profile 支持该插件的工具注册；该工具通过桥接读取账户汇总，不发送对话内容。

## 检查更新与网络

### 检查更新失败 / 提示限流

「检查更新」是 GitHub Releases 的只读后备（点击时请求 `api.github.com`）；常见原因是网络/代理、GitHub 未认证 API 限流或响应异常。稍后重试即可；它不下载、不安装、不修改配置。若你使用的是可写的 npm Registry 安装，检查/安装走另一个入口「宿主插件管理更新」，由宿主访问 npm Registry；两者不要混淆。

### 网络或代理问题

插件没有单独的代理设置，复用宿主/运行时网络。请确认 `api.commandcode.ai`、`commandcode.ai` 可达；在需要代理的环境配置系统/DSH/Node 运行环境的代理，然后重启 DSH。宿主插件管理更新还需要宿主侧能访问其配置的 npm Registry。错误信息中的 “proxy” 是常见排查提示，不代表插件自带代理功能。自定义端点前请确认替代服务可信并支持对应协议。

### 需要更多帮助

- 查看 [FAQ](FAQ.md)、[兼容矩阵](compatibility.md)、[隐私与数据流](privacy.md)。
- 提 issue 时使用仓库的 bug 模板，附：插件版本、DSH 或 dsh-go 版本、操作系统/设备、安装来源、档位、复现步骤、脱敏后的错误分类与截图。**不要粘贴 API Key、请求头、完整日志或对话正文。**
- 安全漏洞请走私下的 [SECURITY](../SECURITY.md) 渠道，不要公开提交。
