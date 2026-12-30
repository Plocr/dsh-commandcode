# Command Code for DSH 0.16.2 · 发行说明

发布时间：2026-12-30

包名：`@plocr/dsh-commandcode`（GitHub Release：`v0.16.2`）

本版把“订阅档位”改为按当前 API Key 对应的账户自动识别并自动切换，不再需要手动选择 Go / GOAT / Pro / Max。

## 1. 自动识别账户套餐

- 保存或读取 API Key 对应的用量接口后，只要账户返回已确认的订阅档位（`subscription.plan` 为 `go` / `goat` / `pro` / `max`，且 `activePlanKnown !== false`、`tierKnown !== false`、组织订阅未缺失），宿主自动把插件配置 `plan` 更新为该档位并保存。
- `individual-go` / `individual-go-v1` 账户自动切到 `go` 档（实验兼容路径）；`individual-goat`、`individual-pro`/`-v1`、`individual-max` 分别自动切到 `goat` / `pro` / `max`。
- 保存新的 API Key 后先完成用量识别，再执行自动同步：Pro 账户的 Key 不会先按默认 `goat` 写路由，而是直接发布 Pro 路由；Go 账户直接走实验 `commandcode-go` 适配器，不写官方 Provider API 路由。
- 账户档位未确认、组织订阅不可用、档位冲突或配置只读时不会静默切换，保留当前值。

## 2. 移除已确认账户的手动切换

- 概览/设置的“订阅档位”在账户套餐已确认时显示 **“已自动识别：GOAT / Go / Pro / Max”** 及说明“档位跟随当前 API Key 对应的账户套餐，无需手动切换”，不再渲染手动单选。
- 只有在账户档位未确认时，才保留 Go / GOAT / Pro / Max 手动选择作为后备。
- 账户订阅与当前配置不一致的提示与“切回账户订阅的档位”按钮仍保留，用于配置只读或热更新延迟等边界场景。

## 3. 验证

- 离线测试：**955 tests / 128 suites / 955 pass**；`verify:client` 通过（717,294 bytes）。
- 新增宿主测试：用量读取自动把 `plan` 从 GOAT 改为 Pro/Go；未确认订阅保持当前档位；保存 Pro 账户 Key 后自动识别并同步出 `commandcode-pro-*` 路由，不写默认 GOAT 路由。
- 新增/更新 DOM 测试：订阅确认时显示“已自动识别”且无手动单选；订阅未确认时手动后备选择仍可用；检测到 Go 订阅时在主界面自动弹出同意框，未勾选前不能启用；引导第一步“下一步”自动保存 Key。
- 新增宿主测试：Go `enable` 后默认模型从 `commandcode-goat-autosync` 等旧标准路由切到 `commandcode-go` 可用模型；Go 同步按 `pruneOtherPlans` 清理旧档位生成路由。
- 隔离实例真实验证：在 `E:\DSH-PluginLab` 克隆 profile 的 `54124` 实例上，主界面自动弹出 Go 同意框；勾选并启用后状态为 `allowed: true / registered: true`，profile 默认模型写为 `commandcode-go / deepseek/deepseek-v4.1-flash`；新对话发送“请只回复 OK”后模型完成并回复 `OK`（9 秒，18.1K tokens），不再出现“API 密钥无效或没有权限”。
- 之前最终 `0.16.2` tarball 在 DSH 0.4.0-rc.2 与 0.4.1-alpha.1 上完整 `verify-host --packed`（真实 Chrome UI）各 **58 项通过**、0 未捕获异常及隔离安装冒烟通过的结果保留。
- 本版保持 DSH 0.4.0-rc.2 / 0.4.1-alpha.1 适配与 0.16.1 的客户端注册 id 修复。

## 3.1 新手引导精简

- 五步流程为“连接账户 → 自动识别套餐 → 同步模型 → 个性化与功能设置 → 开始对话”，保留步骤标签导航、快捷同步按钮、焦点陷阱、键盘左右键切换、跳过持久化与页眉“使用教程”重开。
- 压缩每步正文与提示；第一步账号卡隐藏重复说明，第 4 步隐藏风格与额度控件的重复解释，移除最后一步的三张重复亮点卡片，只保留必要操作。
- 第 2 步只显示自动识别的档位；第 3 步在已有 Key 且尚未发布模型时提供“立即同步模型”；第 4 步提供搜索提供方、仪表盘风格、额度显示、自动同步与用量工具开关，修改即生效。

## 3.2 插件更新逻辑收敛（官方 pluginManager 单一入口）

- 删除旧的 GitHub Release 只读检查路径（宿主 `check-update` 动作与 `lib/update-check.js`），不再维护第二套更新逻辑或外部发布页/下载链接。
- 设置页“插件更新”只保留一张卡片：显示已安装版本与“检查更新”按钮；发现新版本后直接提供“更新到 vX”一键操作，自动选择最新兼容且未弃用版本，不再展示版本下拉框。
- 更新仍完全由 DSH 官方 `pluginManager.listBundles` / `listVersions` / `updateBundle` 执行；宿主负责 npm 安装、兼容性检查与失败自动恢复旧版本；非 npm 安装明确提示无法在此自动更新。
- 文案与 FAQ/故障排查同步更新，移除“GitHub/tgz 使用只读检查”的旧描述。

## 3.3 设置控件矩形设计语言统一

- 所有设置开关从胶囊形 `border-radius:999px` 统一为矩形控件：44×24、外框 3px 圆角、18×18 拨片与 2px 拨片圆角，和个性化页侧栏开关及整体直角设计一致。
- 更新卡片内部嵌套圆角从 10px 收敛为 2px，与页面卡片/字段边框语言一致。

## 3.4 Go 订阅自动同意与默认模型切换

- 新增常驻侧栏槽位的全局 `GoCompatPromptHost`：账户 `status` / `usage` 识别为 Go 订阅（含 `fields.plan === 'go'`）后，无需进入 Command Code 工作区或设置页即可在主界面自动弹出“检测到 Go 订阅”同意框；如果新手引导正在显示则延后到教程关闭。
- 弹窗自带 `.ccg-root.ccg-goPromptRoot`（`display:contents`）主题作用域，确保在全局槽位挂载时也能解析 `--card / --foreground / --border / --muted` 等主题变量，并应用 Button、Tag、Checkbox 的 `.ccg-root` 作用域样式；亮色为白底深字、暗色为深底浅字，不再透明透出遮罩。
- 弹窗保持显式同意：知情同意勾选框默认不勾选，未勾选或模型目录未就绪时“同意并启用”按钮禁用；可选择“暂不启用”在当前页面内抑制提示，当账户/同意版本变化后重新询问。
- 同意并启用后宿主自动注册实验 `commandcode-go` provider，并把 DSH 默认模型从 `commandcode-goat-autosync` 等旧标准生成路由切到 `commandcode-go` 可用模型（保留模型 ID，若旧模型在 Go 目录则沿用，否则选首个 Go 模型；保留受支持的推理强度）。
- 已有会话不再依赖手动新建或改选：宿主在 Go 注册后遍历 `ctx.agents.list()` 迁移活跃旧会话，并监听 DSH 的 `agent/created`（恢复/创建会话）与 `agent/status`（运行中会话回到空闲）事件，通过官方 `agent.model.select` 写入 Go 模型选择；运行中的回合不在中途修改，非插件生成的 provider 与已经使用 `commandcode-go` 的会话不受影响，未同意 Go 兼容前不执行迁移。旧“测试”会话在克隆实例中直接重发消息成功（回复 `OK`，4 秒），其 `lastUsed` 从 `commandcode-goat-autosync` 变为 `commandcode-go/deepseek/deepseek-v4.1-flash`。
- 自动清理旧档位生成路由：Go 同意启用成功、启动恢复、通知刷新时都立即按 `pruneOtherPlans` 清理旧 GOAT/Pro/Max 路由，不再等手动同步；同时修复 `claimedKeys` 在 `state.ready` 前读取、重启后历史档位未被认领的问题。清理后设置页不再显示 `Command | goat`、`Command | goat · Claude`、`Command | goat · Responses` 这三个自定义 provider，模型选择器不再出现旧的 GOAT 模型（如 `1214`），Go 的 provider 显示名保持 `Command Code Go (Experimental)`。克隆当前含旧三路由的 profile 实测：加载页面后三条 `commandcode-goat-*` 从 `cordis.patch.yml` 移除，模型选择器中 `Command | goat` 与 `1214` 均不再出现。
- 自动识别到真实档位切换及 Go 档同步时，按 `pruneOtherPlans` 清理旧档位生成路由（保留用户自定义配置与受保护路由），避免 Go 账户继续调用官方 Provider API 返回 `403 upgrade_required` 而界面只显示“API 密钥无效或没有权限”。
- 更新/重启 DSH 后新宿主与新客户端才会加载；同意并启用 Go 后，旧会话会在打开或空闲时自动迁移，无需手动新建。极少数被手动固定到其他 provider 的会话仍可在模型选择器选择 `Command Code Go (Experimental)`。

## 3.5 Go 月度额度修复

- Go 套餐在官方 Studio 有月度限额。实测 `GET /alpha/billing/credits` 与 usage summary 返回：`fiveHour.cap=3`、`weekly.cap=6`、`monthlyCredits=9.971004452`、`totalMonthlyCredits=0.028995548`，两者之和为 **10.000000000 credits**，因此 Go 月度上限是 10 credits（官方 Studio 将约 0.29% 取整显示为 0%）。
- `PLAN_VARIANTS` 增加 Go variant `{ label:'Go', fiveHour:3, weekly:6, monthly:10 }`（不编造 Go 价格或美元等价表）；`monthlyLedger` 不再因缺少 variant 落到 `unknown-plan`，桌面概览/侧栏/迷你条、bridge、dsh-go 原生面板与 TUI 都能显示 Go 月度额度与使用比例。
- 旧版错误分支已移除：不会再把已确认的 Go 套餐显示成“无法确认账户套餐档位”或“无月度额度”。新增真实 Go 响应形状的 usage 测试与桌面 UI 断言（月度进度条存在、`aria-valuetext` 约 0.29%、无 unknown 提示）。

## 3.6 多账户设置界面与 Go 多账号

- 设置页新增“多账户（实验）”卡片：启用/停用多账户、刷新状态、查看每个账号的启用/就绪/冷却/未授权状态，支持启用/停用/重置/删除账号；添加账号表单包含账号 ID、显示名、凭据引用、可选只写 API Key 和模型范围（`*` 或逗号分隔的模型 ID）。
- API Key 只写入 DSH 凭据库并校验凭据引用格式；提交成功后输入框清空，响应与 DOM 都不回显密钥。空 API Key 表示沿用该引用已有凭据或环境变量。
- 多账户后端支持自定义 `registerAccountRoute`：Go 档为每个账号注册独立的 `commandcode-go` 适配器（`providerId` 为内部账号路由），标准档继续注册 `piAiProviders` 内部路由；`commandcode-pool` 组合适配器与首包前 429/quota/AUTH 换号、已输出不重放、SERVER 不重试等策略不变。仅为首选协议生成路由；Go 账号仍受 Go 兼容同意和 kill switch 约束。
- 克隆 Go 实例实测：添加 `primary`（`COMMANDCODE_API_KEY`）与 `backup`（`COMMANDCODE_ACCOUNT_2_API_KEY`）并启用后，状态为 `registered:true / reason:active / internalRoutes.length=2 / sourceKey=commandcode-go`，设置页显示“已启用 · 2 个启用账号”。

## 3.7 Go 峰谷价格显示

- Go 同步从官方 Go 文档页读取价格表与 `timeOfDay` 数据写入 `plans.go.economics`（不改变 70 个已验证 Go CLI 模型快照）；`model-economics` 新增 `peakState()`，在无月额度美元表时仍可给出 `isPeak`、`peakSchedule` 与下次切换时间。
- 整页概览额度卡新增“峰谷价格”状态条：展示当前高峰价/低谷价、官方 UTC 高峰时段（例如 `01–04 & 06–10 UTC, Mon–Fri`）以及恢复非高峰或进入高峰的倒计时；模型列表行同样可显示峰谷倒计时。
- 克隆 Go 实例实测：同步后 `plans.go.economics` 写入 228 个键、5 个 DeepSeek 模型带峰谷数据，当前 `isPeak:true`；概览显示“峰谷价格 · 当前高峰价 · 高峰时段：01–04 & 06–10 UTC, Mon–Fri（UTC）；其余时间为低谷价 · 距离恢复非高峰价约 1h39m”。

## 3.8 设置开关即点即生效、搜索提供方替换与引导自定义设置

- **设置开关即点即生效**：`webSearch`、`autoSync`、`autoEnableNewModels`、`resilientModelRetries`、`pruneOtherPlans`、`includeReasoningEfforts`、`enableUsageTool` 点击后立即调用宿主设置写入并更新界面，无需再点“保存”。写入失败只回滚该开关并显示错误；档位选择、文本字段等仍需批量保存的项保留原来的草稿与“保存”按钮，开关的即时写入不会清掉其他草稿。
- **修复残留搜索选择**：当 `webSearch` 关闭、且 profile 残留 `web.searchProvider: commandcode` 而没有存活的 Command Code 搜索 owner 时（启动、停用或释放后），选择控制器会主动 unset 该孤儿值，让 DSH 自动选择可用提供方，不再报 `configured web provider "commandcode" is registered but unavailable`。环境变量 `DSH_WEB_SEARCH_PROVIDER=commandcode` 无法被插件清除，需要自行移除并重启。
- **搜索提供方替换**：宿主新增 `/manage` `web-search` 的 `status` / `set-provider` 动作。引导第 4 步列出 DSH 已注册的搜索提供方，可选择 Command Code（自动开启 `webSearch`）、其他可用提供方（自动关闭 `webSearch`）或“自动选择”（unset 配置）。非 Command Code 提供方必须已注册且 `available`；选择会处理 revision 冲突，且不会把当前不可用的其他提供方固定为显式选择。
- **不再硬性限制 Go 搜索**：此前“Go 档不能使用 Command Code 搜索”的说法没有官方文档依据，本版已移除硬禁用与 `search-go-disabled` 拒绝路径。Go 档用户也可自行开启 `webSearch` 并选择 Command Code 搜索；是否可用取决于实际凭据、调用结果与 DSH 的搜索提供方状态。
- **引导中的个性化与功能设置**：第 4 步可调整仪表盘风格、侧栏额度卡与底栏 mini 用量显示，以及“自动创建与同步”“对话中查询套餐与额度”开关；这些控件写入行为与设置页一致，点击即生效。
- **克隆验证**：在 `E:\DSH-PluginLab` 隔离 clone 上，以 `webSearch:false` 启动时原 profile 的 `web.searchProvider: commandcode` 被自动清除；随后选择 `commandcode` 会自动开启 `webSearch` 并写回 provider，改选 `deepseek-official` 会自动关闭 `webSearch`，切回自动选择会 unset 配置。引导第 4 步文字精简后正常渲染，控件完整可见。

## 3.9 Go 独立适配器的设置适配

- **标准路由专用项在 Go 档隐藏**：`autoEnableNewModels`（新模型默认启用）、`resilientModelRetries`（网络瞬断自动重试）、`includeReasoningEfforts`（提供 Low / Medium / High / Max 档位）、`defaultReasoningEffort`（默认思考强度），以及高级与诊断中的 `sourceURL`（模型列表地址）、`targetBaseURL`（聊天接口地址）、`extraIds`（额外模型 ID）和目标供应商卡在 Go 档不再显示。模型页中的“刷新模型目录 / 预览同步 / 仅同步收藏”、每模型的收藏/隐藏/编辑（显示名、推理预设、窗口、输出上限）和调用诊断也对 Go 隐藏，模型列表仍保留用于查看模型、价格和使用情况。配置值不会被删除，切回标准档后会重新出现。
- **共享设置接入 Go 适配器**：`maxContextWindow` 通过 `goProviderModelsWithCap()` 生成带窗口上限的 Go 模型目录视图（冻结快照不变）；`recoverUpstreamOverflow` / `contextGuardRatio` 的上下文保护与超限恢复路由集合加入 `commandcode-go`；ZDR 决策作为 `zdr(model, provider)` 回调传入 `createGoProviderAdapter()`，请求头由 `buildGoGenerateHeaders` 写入 `x-cmd-zdr: 1`，策略异常时安全降级为不发送。Go 档的设置提示改为“按间隔刷新 Go 状态与价格”，上下文保护说明同步指出已覆盖 Go 路由。
- **克隆验证**：Go 档设置页实际只显示搜索、Go 自动刷新、同步间隔等共享项，标准路由专用的新模型启用、重试、推理档位/默认强度以及模型列表/聊天接口/额外 ID 输入均消失；“上下文保护”说明为 Go 专用；点击 `webSearch` 开关后配置文件立即写入 `webSearch: true` 与 `searchProvider: commandcode`，且界面没有“保存”按钮。

## 3.10 模型页改为官方价格表样式与 Go 名称校准

- **官方 Plans & Pricing 表格式布局**：模型列表改为六列表格：模型 / 上下文 / 智能度 / 输入 / 输出 / 缓存读取；上下文用 `1M`/`4.2M`/`262K` 展示，智能度用官方 `intelligenceIndex` 渲染进度条和数值（无数据为 `—`），输入/输出/缓存读取采用官方精度与对齐；保留搜索、筛选、排序、状态/优惠/额度徽章及价格过期提示，窄屏时在列表内部横向滚动。
- **Go 模型名称对齐官方目录**：逐项比对官方 Go 价格目录 122 个条目与快照 70 个模型，修正两个不一致的名称：`DeepSeek V4.1 Flash 1214 (latest)` 与 `DeepSeek V4.1 Flash Fast 1214 (latest)`（ID、上下文与资格不变）；运行时还会优先采用最近同步到的官方目录 `economics[model.id].name`，官方后续改名会随同步更新。`pricingSnapshot` 新增 `intelligenceIndex`。
- **克隆验证**：Go 实例同步后 `models.length=70`；DeepSeek V4.1 Flash 与 Fast 名称与官方一致，Flash 智能度 `40.6`、价格 `$0.15/$0.60/$0.003`；Fast 智能度为 `—`（官方同样不显示）、价格 `$0.16/$0.58/$0.016`。模型页表格在悬停行内显示名称、上下文、智能度与三类价格，Go 档无收藏/隐藏/编辑控件。

## 3.11 多账户、ZDR 傻瓜化与引导风格预览恢复

- **多账户默认折叠并简化成两步**：设置页“多账户（实验）”收进折叠卡片；展开后先点“添加当前账号”一键加入主账号，再填可选名称和必填 API Key 即可添加备用账号。账号 ID、凭据引用与模型范围自动生成；API Key 先写入 DSH 凭据库再添加账号，提交后清空且不回显。移除了账号 ID、凭据引用、模型范围输入框和冗长说明。
- **ZDR 默认折叠并只保留即时开关**：进入“用量与提醒”后只看到状态、“开启 ZDR”开关和一句提示；点击开关立即写入。`模型=on / provider/模型=off` 的例外语法编辑器收进“按模型覆盖（高级）”折叠区，保留校验、保存与恢复功能，普通用户不必接触。
- **新手引导恢复可视化风格预览**：第 4 步重新显示终端仪表、分段看板、周期仪表三张预览卡，避免文字盲选；内容较高时在对话框内部滚动，操作按钮保持可达。
- **旧宿主错误提示更友好**：客户端更新但宿主尚未加载 `web-search` 动作时，将 `unknown management action` 映射为“当前 DSH 宿主尚未加载最新插件，请重启 DSH 后再试”，不再把原始错误显示在引导里。

## 3.12 额度卡的峰谷徽标、本地时段与安全报告

- **侧栏与底栏峰谷徽标**：侧栏额度卡标题旁显示“高峰/低谷”，底栏 mini 用量末尾显示“峰/谷”小徽标；高峰用琥珀/橙色、低谷用青绿色，浅色与深色宿主主题分别使用高对比色值，底栏不再因为缺少插件主题变量而显示灰色；悬停提示与读屏文本包含当前状态、本地时段和距离切换的倒计时。数据来自管理页的 `peak` 状态，widget 挂载时触发一次管理状态刷新；跨过切换点后本地按计时器翻转状态。
- **本地时区展示**：官方 Go 目录的窗口字段明确是 UTC（例如 `01–04 & 06–10 UTC, Mon–Fri`），但界面现在通过 `localPeakSchedule()` 换算为浏览器本地时区与本地星期，例如在 Asia/Shanghai 显示 `09:00–12:00 & 14:00–18:00 周一至周五，本地时间（GMT+8）`；概览的峰谷条也改用本地时段。无法解析或跨本地日期的罕见窗口保留原文，避免猜错。
- **重启后不显示徽标的根因修复**：持久化 profile 时 `peak.schedule.days` 的 Set 被 JSON 转为 `{}`，加载后管理状态计算抛 `schedule.days.has is not a function`，widget 无法获得 peak 数据。现序列化为数组、读取兼容 Set/数组，并从旧快照的 `peak.windows` 回退重解析；克隆重启后侧栏直接显示“低谷”徽标，无需先手动同步。
- **安全渠道**：`SECURITY.md` 已移除 `[SECURITY_EMAIL]` 占位，不要求项目维护者公开个人邮箱；只保留 GitHub Security Advisory 私密报告。若暂时无法使用 GitHub，先在公开区发送不含漏洞细节的私下联系请求。

## 3.13 dsh-go 原生功能同步

- **Go 原生同意入口**：原生「模型与档位」增加 Go 档位按钮，以及“同意并启用 Go / 撤销 Go 同意”动作；`nativeGoState` 从宿主 Go runtime 读取 visible/allowed/registered/needsConsent/killSwitch/modelCatalogReady，状态与风险提示通过原生 text binding 展示。新 Android Go 用户不必再依赖 Web/桌面先完成同意。
- **原生峰谷与本地时段**：`createDshGoUsageHub` 支持 `getPeak`，原生状态条在文本前显示 `峰/谷`（英文 `P/O`），用量面板新增“高峰/低谷 + 本地时段”摘要；`localPeakSchedule()` 将官方 UTC 窗口换算到设备本地时区与星期。
- **原生模型价格摘要与引导**：`nativeModelState` 返回官方名称、上下文、智能度、输入/输出/缓存读取的前 8 个模型；原生「模型与档位」展示价格摘要文本；引导更新为五步（连接、自动识别套餐、同步模型、个性化/功能设置说明、开始对话），明确搜索/ZDR/多账户/界面个性化通过 Web/桌面设置管理。
- **共享宿主层继续生效**：Go 适配器、模型名称同步、ZDR、上下文保护、多账户底层路由等仍由 `lib/index.js` 共享宿主代码作用于 `dsh-go` 本地引擎。

## 4. 升级方式

- npm：`dsh plugin --profile web add @plocr/dsh-commandcode@0.16.2`
- GitHub：`dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.16.2`
- 已有 API Key 与配置无需重新填写；保存或刷新用量后会自动识别并切换档位。升级到含本修复的构建后需重启 DSH；Go 账户在自动弹出的同意框勾选并启用即可，默认模型与旧会话会自动迁移到 `commandcode-go`，无需新建会话或手动改选。
