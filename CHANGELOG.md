# Changelog · Command Code for DSH

所有面向用户的版本变化、修复和兼容说明在此归档；README 只保留当前效果、能力和上手方式。

## 0.18.1 · 修复 Go 多账户同意门禁与 README 头部（2027-01-01）

- **Go 多账户同意门禁修复**：多账户开启且当前档位为 Go 时，`goAccountInfo()` 优先使用当前选中的已启用 Go 池账号报告；新增 `selectedGoPoolAccount()` / `goCredentialRef()`，让 `commandcode-go` 的凭据解析与存在性检查也使用池账号引用。主凭据为非 Go（GOAT/Pro/Max）时不再隐藏状态判断与「检测到 Go 订阅」同意弹窗，也不会因 `GO_PROVIDER_UNAVAILABLE` 无法注册 Go 复合路由。
- **刷新与激活**：池账号用量刷新后，Go 档调用 `notifyGoRuntime()` 重新检查 guard；`/manage` 的 `go-compat enable` 在同意后重新同步并激活多账户路由；dsh-go 原生 `nativeEnableGo()` 先等待池同步完成再激活，避免异步竞态。多账户关闭、非 Go 档或池中无 Go 账号时回退主账号逻辑；kill switch、同意版本复审与撤销同意仍由 `GoCompatibilityGuard` 控制。
- **回归测试**：`tests/management-host.test.mjs` 新增「GOAT 主账号 + 选中的 Go 池账号」用例，覆盖 `go-compat status` 的 `visible` / `needsConsent`、`enable` 后的注册结果与 `commandcode-pool` 复合路由。
- **README 头部恢复**：中英文 README 顶部恢复为语言切换 → logo → 7 枚徽章 → 标题 → 三卖点定位 → 安装命令 → 首屏截图，并恢复文件末尾换行；当前版本、安装命令与版本徽章更新为 0.18.1。
- **验证**：离线 **1016 tests / 136 suites / 1016 pass**（定向 `management-host` 52 pass）；`verify:client` 通过（781,882 bytes，gzip 174,142 bytes；CSS 167,088 bytes，gzip 23,813 bytes，客户端未改）；本机 DSH 0.4.1-alpha.1 隔离 profile `verify:host -- --no-ui` **21 项**与完整真实 Chrome UI **74 项**通过；`verify:dollar -- --allow-drift` 通过。

## 0.18.0 · dsh-TUI 接入、成本估算与首屏卖点收口（2027-01-01）

- **dsh-TUI 终端 profile 接入**：新增 `lib/tui-profile.js`，通过可选 `tuiSettingsSections` 在 `/settings` 声明 Command Code（非官方）页——仅一个 API 密钥 secret 字段，写入 DSH 凭据库的当前 `targetApiKeyEnv`（默认 `COMMANDCODE_API_KEY`），不写入配置、不回显；通过可选 `commands` 注册 `/commandcode`（及 `status`），展示当前账号用量面板（account / plan / requests / cost / tokens / credits），丢弃原始上游错误，失败返回固定文案。两个可选服务缺失时安全 no-op；Web/headless profile 不激活。
- **dsh-TUI 真实验收**：隔离 `DSH_HOME` 中安装 `@deepseek-harness-tui/dsh-tui@0.22.2`（DSH 0.4.1-alpha.1 需 exact-version exemption）与本插件 0.18.0 本地打包件，实际走通 `/settings` 保存合成 Key → 显示已配置、`/commandcode` 显示 Fixture 用量面板、`/model` 在 `Command | goat` 下选择 `Fixture Reasoner` 并提示切换成功。离线新增 `tests/tui-profile.test.mjs` 14 项。
- **模型选择器标注补齐**：在原有倍率 / FREE / ZDR / 视觉 / 推理 / 上下文标注之外，新增套餐档位（Go / GOAT / Pro / Max；生成路由按前缀映射，pool 取 management plan，未知不显示）与峰谷徽标（已解析状态才显示，倒计时进入 title；trigger 使用短版峰/谷），并补 DOM 测试。
- **composer 与完成轮 ≈ 成本估算**：注册公开 slot `conversation.composer.dock`（`commandcode-composer-cost`）与 `conversation.chat.turnTail`（`commandcode-turn-cost`），用现有 `/session-usage` 报告显示 `≈ $x`（partial 为 `≈ $x+`），未知/无定价/0 不显示；按 session 去重 cache，不参与流式刷新。宿主 `readSessionUsage` 的定价匹配扩展到 `commandcode-go`、`commandcode-pool` 与池内部路由。
- **定位与对照收口**：README 中英文首屏改为「三卖点定位 → `dsh plugin --profile web add @plocr/dsh-commandcode@latest` → 概览截图」；`package.json` description 改为按套餐隔离多账户 / 三协议同组调用 / dsh-go 原生面板。新增 `docs/COMPARE.md`（三条差异 + 诚实短板、何时选/不选）与 `docs/upstream-emergency.md`（止血、回退官方 Provider API、Go 快照核对与 72h 观察）。
- **兼容与预警**：`docs/compatibility.md` 增加 DSH 版本 → 插件版本 → 验证方式表（0.3.0-rc.2 / 0.4.0-rc.1 / 0.4.0-rc.2 / 0.4.1-alpha.1 / latest-0.4.x）；新增每日 `DSH prerelease canary` 工作流，`install-dsh.mjs --spec latest-canary` 解析 npm 上最新的 DSH ≥0.4（含 alpha/rc），新 0.5 预发布出现时先报警；未列入矩阵的 `engines` 版本标为声明兼容/未实测。
- **验收边界与贡献入口**：ROADMAP 两处新增真实验收缺口表（Android 真机 / 读屏 / 双真实账号网关换号标为「不具备条件，需真实设备/真实账号」，不沿用 0.15 历史证据）；CONTRIBUTING 补 30 分钟上手路径与 good-first-issue 方向，仓库新增 #8（英文对照/应急文档翻译）、#9（TUI `/commandcode` 本地化）等入口。dsh-plugin.org 旧重复条目已报 dshplugin/dsh-plugin-hub#1395；dsh-market 条目更新 PR awesome-dsh-plugin/awesome-dsh-plugin#28688；旧 GitHub slug 重定向到主仓，无独立仓库可归档。
- **修复**：Go「解除 Kill Switch」中文文案改为「解除 Kill Switch（不恢复同意）」，与英文和实际语义一致；修正 README 关于 Go 适配器/官方 API 路由的表述。
- **验证**：离线 **1015 tests / 136 suites / 1015 pass**；`verify:client` 781,882 bytes（gzip 174,142 bytes），CSS 167,088 bytes（gzip 23,813 bytes）；DSH 0.4.1-alpha.1 隔离 profile `verify:host -- --no-ui` **21 项**、完整真实 Chrome UI **74 项**通过；dsh-TUI 真实验收见上；打包/发布记录随 0.18.0 发布补充。

## 0.17.0 · 方正设计统一、内联开始使用与全局小字精简（2026-12-31）

- **只填 API Key 即可添加账号**：当前主账号 Key 自动导入为首个账号（`account-pool import-current`）；新增账号时只填写 API Key，插件调用只读账户接口校验、识别身份与套餐，并自动生成账号名称、ID 与凭据引用。无效 Key 回滚，不留在账号池中。`add-account` 继续兼容显式账号字段，供旧宿主/测试使用。
- **多账户按套餐分组**：每个账号识别为 `Go / GOAT / Pro / Max` 并归入对应套餐组。自动故障转移只在当前套餐组内进行；不同套餐模型集合、额度和通道不同，只允许主动切换，不能互相当备用账号。`multi-account-host getAccountSource` 返回 `null` 的非当前套餐组账号不注册到当前组合路由；`account-pool select` 切换套餐组时更新插件 `plan`，必要时同步模型源。
- **顶部“刷新用量”改为多账户入口**：Command Code 控制台右上角新增 `多账户 · 当前账号 ▾` 选择器；展开后按套餐分组列出各账号及自己的 5 小时/每周/月度额度。点击账号即切换套餐组与首选账号；跨套餐时保留仍可用的当前模型，不适用则自动切到目标套餐可用模型并提示；选择后侧栏、底栏、总览和页头套餐/模型数立即刷新。
- **全局额度只显示当前账号**：移除此前错误的跨账号额度汇总；`/usage` 返回当前选中账号自己的报告，侧栏额度卡、底栏 mini 与总览不再显示“多账户”汇总或相加百分比。每账号独立的身份、套餐、额度与重置时间在顶部选择器和设置页仍可见。
- **设置页改为管理入口**：账号按套餐分组展示，保留启用/停用、删除、额度刷新；移除“显示名称”字段、“添加当前账号”按钮与“先启用多账户”的必需步骤。从顶部选择器添加账号后不会自动切走当前账号；仅在首次添加/自动导入时启用路由并切换到 `commandcode-pool`。
- **恢复与回滚**：读取成功且账号原为 `unauthorized` 时自动重置为可用；新 Key 验证失败恢复原凭据与原用量快照。`skipMissingCredentials: true` 已接入运行时，缺失凭据账号不影响组内其他账号。
- **修正顶部入口交互**：打开多账户选择器不再自动触发额度/状态处理，仅在点击“刷新额度”时刷新；点击选择器外部或按 Esc 都会关闭弹窗，按 Esc 关闭后焦点回到入口。
- **整理模型供应商与模型选择器中的重复路由**：宿主 `/describe` 增加 `multiAccount.enabled/registered/active`；主客户端在组合路由注册成功后给页面加 `ccg-multi-account-active` 标记。该标记下，模型选择器隐藏除 `commandcode-pool` 以外的 Command Code 重复分组，内部账号路由 `commandcode-pool-acct-*` 始终不出现在供应商列表；DSH `设置 → 模型` 仍保留官方生成的 pi-ai 供应商行（`Command | goat`、`· Claude`、`· Responses`），方便核对实际使用的路由。该优化只影响展示，不改变内部路由或模型调用。
- **模型倍率映射到模型选择列表**：`conversation.input.model.label` 现在同时订阅管理态，按 provider 协议与模型 ID 匹配 `quotaRate`，在生成的 Command Code 路由、`commandcode-pool` 与内部账号路由的模型名称旁显示额度倍率徽标（如 `1.38×`），悬停展示与模型管理页一致的计算依据；免费模型仍只显示 `FREE`，未知倍率不显示伪造数字。
- **mini 二级菜单显示当前模型预计可用次数**：底栏用量详情通过 DSH `useProjection('modelSelection')` 取当前模型（优先 `next`，其次 `lastUsed`），按当前账号月度剩余积分/上限与模型 `quotaRate` 的典型单轮估算剩余次数，并显示当前模型名与倍率。免费模型显示“不消耗额度”；缺少模型、倍率或月度数据时显示 `—` 与具体原因，不当作 0。典型单轮口径继续使用 1K 输入 + 44K 缓存读取 + 450 输出、1.00× ≈ 满月 50,000 次。
- **多账户组合路由补齐三种协议**：`commandcode-pool` 不再只复制第一个非空协议 profile，而是把所有已同步的 OpenAI / Anthropic / Responses 源一起交给多账户宿主；每个账号按协议注册独立内部路由，组合 adapter 对模型去重并按所属源路由。GPT（Responses）与 Claude（Anthropic）等模型现在会出现在同一个 `Command Code Multi-Account (Experimental)` 列表里并可实际调用，不再因只暴露 OpenAI 协议而缺失或选后失败。
- **Go 档补齐模型倍率**：抓取官方 Go 页面两张 `Monthly credits` 定价表并合并到 `lib/dollar-equivalents.js`（Go 月度池 10 积分；未列出的新/旧模型按官方说明使用 `$6` 标准兜底）。`modelPlanValue('go', …)` 现在返回官方模型月额度美元值，Go 档模型管理页、模型选择器和 mini 估算都会计算并显示倍率；其 `$` 折算范围也来自该官方表。
- **修复模型编辑区错位与模型名截断**：模型卡片中的“窗口/输出上限”数值字段与“显示名/推理预设”统一为纵向标签+输入布局，四列顶部对齐、输入宽度一致；mini 估算块当前模型名改为可换行完整显示，不再单行省略。
- **精简 mini 当前模型估算块**：已知估算只保留标题与倍率、预计次数、完整模型名三行，取消正文里的长估算依据（移到整块悬停 `title`）；免费模型只显示“不消耗额度”；未知状态只显示简短“数据不足，暂无法估算”，详细原因留在悬停提示。
- **新增 UI 设计标准**：[`docs/design/ui-standard.md`](docs/design/ui-standard.md) 以「个性化」页为基准明确方正低圆角语言：2px 卡片与容器、6px 按钮、44×24 方正开关、2px 分段栏、方形图标盒、图标优先、按钮旁禁止解释小字、卡片元数据分层、内联接入清单与无障碍评审清单。后续 Command Code 页面按此标准实现与检查。
- **「开始使用」改为可执行的内联接入清单**：移除三步弹窗教学；首次运行在概览页显示内联卡片，三步直接完成真实操作——连接账户（API Key / 浏览器授权，已连接时显示账号、套餐与「更换账户」）、发布模型、选择默认模型。宿主新增 `default-model` 的 `status` / `set` 操作，复用官方 `agentDefaultModel` 服务，只接受当前已发布的 Command Code 路由模型（优先 DeepSeek V4.1 Flash，缺省取第一个可用模型），没有该服务时返回 `default-model-unavailable`。全部完成后清单收为一行「Command Code 已就绪」；「稍后继续」只隐藏不标记完成；页眉「开始使用」可重开完整清单。教程不再包含弹窗、步骤轮播或折叠设置。
- **通知与提醒合并为一张卡片**：删除「提醒设置」折叠层，改为左侧提醒规则（额度提醒开关、带 `%` / `积分` 单位的 5 小时/每周/余额阈值、模型变化开关）与右侧最近通知；工具栏只保留 40×40 SVG 图标按钮：刷新、全部已读、清空（危险态，需确认）；空状态只显示方形铃铛图标和「暂无通知」。数值字段支持可选单位后缀。
- **ZDR 移到「设置 → 访问与隐私」**：从「用量与提醒」页移除 ZDR 卡片，不再折叠；新卡片包含零数据保留开关和「模型例外」入口，点击后在卡片内展开按模型例外编辑区，不嵌套折叠面板，也不保留重复的「ZDR 已关闭」状态标签。
- **全插件控件统一为方正体并图标化**：删除上一版圆角胶囊开关覆盖，统一 44×24、3px 外框、18×18 方形拨片；按钮统一 40px 默认 / 36px `sm` / 44px `lg` 与 6px 小圆角，图标按钮 40×40；同步间隔与默认思考强度改为 2px 小圆角横向分段栏（1px 分隔、选中项 1px 反色内描边），不再使用 12px 圆角轨道和 9px 圆角分段；新增 Bell / Trash / CheckAll / Key / Upload / Sparkles / Shield / Sliders / Layers 等 SVG 图标并放入 1px 边框方形图标盒。
- **清理全局非必要小字**：删除按钮或开关旁边的功能解释段（额度/重试/外观/显示/响应/同步/模型/诊断/配置导入等），必要信息移入 `title` 悬停提示；删除模型经济说明、收藏与隐藏小字、诊断小字、转移说明、上下文保护说明、更新说明、Go 设置段的重复风险正文（首次同意弹窗仍保留完整风险告知）、峰值时段正文（移入悬停 title）、档位美元换算脚注、辅助模型与搜索默认帮助文字；移除侧栏/底栏开关描述、外观预览注释、自动识别后的「无需手动切换」说明以及管理页悬浮的「更新于」时间戳。
- **插件设置内接入官方统一辅助模型**：设置页新增「辅助模型」卡，通过宿主 `settings` 服务读写 DSH 官方的 `auxiliary-model` 行（会话标题、自动审查等共用），不是插件私有字段。支持「自动（官方顺序）」与本插件当前路由模型；若官方当前选择来自其他 provider，仍保留为当前选项避免丢失。写入只改 `model`，保留原有 `reasoningEffort`，并在官方设置行不可用时明确提示。
- **设置控件改为方正开关与横向分段栏**：额度提醒、模型变化通知、ZDR、网关超限恢复、仅同步收藏等布尔设置使用 `role="switch"` 的 44×24 方正开关；同步间隔与默认思考强度使用横向单选栏（`radiogroup`），全部选项同时可见、以反色内描边表示当前值，支持方向键/Home/End 切换。自定义同步间隔仍追加为额外选项，不静默回落到 1h。
- **搜索提供方设置集中到设置页**：DSH 搜索提供方替换从新手教程移到插件「设置」页，保持可用/不可用状态与宿主过旧时的重启提示；仪表盘风格、额度显示和功能开关保留在各自设置页。
- **修复「用量与提醒」标题与元数据布局**：用量卡片拆为两层头部——主行放标题与右侧「刷新用量」，单独元数据行放「数据时间」与过期标签；概览和插件详情用量卡片同步采用该结构。账户页隐藏重复的「更新于」页脚，只保留一个用量数据时间。
- **修正配置草稿操作出现在错误页面**：「保存 / 放弃修改」只在设置页或概览页显示；用量与提醒、模型、个性化等页面不再出现与当前页无关的草稿操作按钮。
- **发布前修正（团队审查）**：无 `agentDefaultModel` 的旧宿主不再把「开始使用」卡死在第 3 步；瞬时读取失败保留步骤、错误与重试，不再误报已就绪或写入完成状态。`default-model` / `auxiliary-model` 只推荐和写入当前已发布且实际可服务的模型（包括多账户组合路由与 Go 已注册检查），拒绝未发布模型或错配 provider；Go 多账户内部/组合路由改为走真实 `guard.canUse` 同意门禁（含三版本复审与 Go 身份确认），撤销兼容或触发 kill switch 时立即清理内部与组合路由。另修复：通知为空/无未读时禁用无意义的全部已读/清空；刷新图标按钮忙碌时不再叠加 spinner+SVG 且可访问名保持稳定；ZDR 模型例外拒绝多 `=`、非法 key 与重复 key，宿主拒绝时在编辑器旁显示错误并保留草稿；ZDR 展开带 `aria-controls` 与箭头旋转；设置/模型异步存活标记兼容 React StrictMode；`settings` 服务缺失/只读错误码与默认模型持久化校验、可兼容 `reasoningEffort` 保留、多账户 fallback 不复活隐藏模型。`scripts/verify-host.mjs` 的真实宿主 UI 验收同步到新界面（内联清单、稍后/完成语义、合并通知、ZDR 位置等）。收尾补齐向导关闭/清空确认后的键盘焦点归还、删除 43 个中英各一对的旧文案 key 与 `registerSubmit` 死分支，并让多账户异步 source 刷新在完成前继续使用旧路由映射，避免并发请求短暂 `NO_AVAILABLE_ACCOUNT`。
- **验证**：离线 **987 tests / 133 suites / 987 pass**；`verify:client` 774,320 bytes（gzip 172,296 bytes），CSS 167,088 bytes（gzip 23,813 bytes）。隔离 `plugin-lab` 实测：概览内联「开始使用」三步与完成状态、`default-model` 经官方 `agentDefaultModel` 写入、通知与提醒单卡、ZDR 位于设置页、无悬浮「更新于」和可见 `.ccg-hint`；开关 44×24px / 外框 3px / 方形拨片 2px，按钮 40px / 圆角 6px，分段栏 560×40px / 圆角 2px / 选中态 1px 内描边。真实 DSH 宿主隔离 profile：`verify:host -- --no-ui` **21 项**、完整 `verify:host`（真实 Chrome UI）**74 项**通过。此前多账户三协议实测保持：`sourceCount: 3`、GOAT 组合列表 86 模型、选择 `GPT-5.6 Luna` 返回 `OK`、Go 倍率可见、mini 精简块显示 `4.05× / 约 9.0k 次 / GPT-5.6 Luna`。

## 0.16.2 · 按 API Key 自动识别套餐并切换档位（2026-12-30）

- **dsh-go 原生功能同步**：`dsh-go` 原生状态条/面板新增峰/谷前缀与本地时段摘要；原生「模型与档位」增加 Go 档位、明确同意并启用/撤销 Go 的操作与状态提示（使 Android 新用户可在原生端完成 Go 同意），并显示官方模型价格摘要（前 8 个模型的上下文/智能度/输入/输出/缓存读取）；原生引导更新为五步并说明搜索/ZDR/多账户/个性化设置通过 Web/桌面设置管理。宿主层路由、Go 适配器、ZDR、上下文保护、官方名称同步等继续由共享宿主代码自动作用于 `dsh-go` 本地引擎。
- **修复重启后侧栏/底栏峰谷徽标不显示**：持久化 profile 时 `peak.schedule.days` 的 `Set` 被 JSON 序列化为 `{}`，重新加载后管理状态计算报 `schedule.days.has is not a function`，导致 `management.actions.refresh()` 失败、widget 拿不到 peak 数据。现 `parsePeakSchedule` 附带 `toJSON` 将 days 输出为数组，`ratesAt()` 同时兼容 Set 与数组，并对旧快照中已损坏的 `{ days: {} }` 回退使用 `peak.windows` 重新解析；重启后无需先手动同步即可显示徽标。
- **侧栏/底栏峰谷徽标与本地时区**：侧栏额度卡标题旁新增“高峰/低谷”小徽标，底栏 mini 用量新增“峰/谷”迷你徽标（高峰为琥珀色、低谷为青绿色，并使用固定高对比配色，不再依赖底栏未作用域化的主题变量而回落成灰色）；悬停/读屏信息包含当前峰谷状态、按浏览器本地时区换算的高峰时段（含本地时区名）和切换倒计时。官方目录发布的是 UTC 时段，界面现在换算为本地时间展示（例如北京时间为 09:00–12:00 & 14:00–18:00），概览峰谷条同步改用本地时段；无法解析或跨日窗口保留原文不猜测。
- **安全报告去掉占位邮箱**：`SECURITY.md` 移除 `[SECURITY_EMAIL]` 占位，只保留 GitHub Security Advisory 私密报告；暂时无法访问时先在公开区只发“需要私下安全联系”的说明，不披露漏洞细节，也不要求维护者公开个人邮箱。
- **多账户与 ZDR 傻瓜化**：多账户和 ZDR 卡片默认折叠，普通设置页只看到摘要；展开多账户后只需“一键添加当前账号”，再填备用账号名称（可选）和 API Key（必填）即可，账号 ID（`backup-N`）、凭据引用（`COMMANDCODE_ACCOUNT_N_API_KEY`）和模型范围（`*`）自动生成，密钥先写入 DSH 凭据库再添加账号且不回显；原有的长说明和账号 ID/凭据引用/模型范围输入框已移除。ZDR 只保留“开启 ZDR”即时开关（点击立即写入）和一句提示，按模型覆盖的 `模型=on/off` 语法编辑收进默认关闭的“按模型覆盖（高级）”折叠区。
- **新手引导恢复风格预览与友好错误提示**：第 4 步仪表盘风格重新显示三张可视化预览（终端仪表/分段看板/周期仪表），不再只剩文字按钮盲选；内容过高时对话框内部滚动，保持“上一步/下一步”可达。若客户端更新但宿主尚未加载 `web-search` 动作（`unknown management action`），界面改为提示“当前 DSH 宿主尚未加载最新插件，请重启 DSH 后再试”，不再显示原始错误。
- **自动识别账户套餐**：用量读取确认账户订阅档位（`Go` / `GOAT` / `Pro` / `Max`）后，自动把插件配置 `plan` 同步为该档位并保存；保存新的 API Key 后先完成这一次识别再自动同步，因此 Pro / Go 账户不会先按默认 GOAT 写路由。账户档位未确认、组织订阅不可用、档位冲突或配置只读时不会静默切换。
- **移除已确认账户的手动切换**：概览/设置的“订阅档位”在账户套餐已确认时显示“已自动识别：GOAT/Go/Pro/Max”，不再提供手动单选；只有在账户档位未确认时才保留手动选择作为后备。GET bridge 描述与客户端订阅提示保持兼容。
- **设置开关即点即生效**：`webSearch`、`autoSync`、`autoEnableNewModels`、`resilientModelRetries`、`pruneOtherPlans`、`includeReasoningEfforts`、`enableUsageTool` 七个设置开关点击后立即写入并回读，无需再点保存；写入失败只回滚该开关并显示错误。档位选择、文本字段等仍需批量保存的项保持原有草稿与保存按钮，开关的即时写入不会清掉其他草稿。
- **新手引导精简**：五步流程保留“连接账户 → 自动识别套餐 → 同步模型 → 个性化与功能设置 → 开始对话”；压缩每步正文与提示，第一步账号卡隐藏重复说明，移除最后一步的三张重复亮点卡片，保留步骤标签、快捷同步按钮、键盘导航与焦点约束。第 4 步保留搜索提供方、仪表盘风格、额度显示与功能开关，选择器只保留必要提示。
- **搜索提供方替换**：宿主新增 `/manage` `web-search` 动作（`status` / `set-provider`），返回当前配置与已注册搜索提供方；可直接写入 `web.searchProvider`（自动选择则 unset）。非 Command Code 提供方必须已注册且当前可用；选择非 Command Code 会关闭本插件 `webSearch`，选 `commandcode` 会开启它并让选择控制器接管。移除了先前未经官方文档证实的“Go 档禁用 Command Code 搜索”硬限制：Go 档用户也可自行开启 `webSearch` 并选择 Command Code 搜索。
- **修复残留搜索选择导致 `web_search` 不可用**：选择控制器在启动、停用或释放后若发现没有存活 owner 且 profile 仍残留 `web.searchProvider: commandcode`，会主动 unset 该孤儿值，让 DSH 自动选择可用提供方，不再报 `configured web provider "commandcode" is registered but unavailable`。只有 `webSearch` 实际开启时本插件才接管搜索选择；不再存在 Go 专用拒绝错误。残留的 `DSH_WEB_SEARCH_PROVIDER=commandcode` 环境变量无法由插件清除，需要自行移除并重启。
- **Go 独立适配器设置适配**：设置页在 Go 档隐藏只作用于标准 `pi-ai` 路由/生成路由的选项：新模型默认启用、网络瞬断自动重试、推理档位声明、默认思考强度，以及高级接口中的模型列表地址、聊天接口地址、额外模型 ID、目标供应商卡；模型收藏/隐藏/预设编辑与调用诊断在 Go 下也隐藏。共享设置真实接入 Go：`maxContextWindow` 会生成带窗口上限的 Go 模型目录视图（不修改冻结快照，函数级测试覆盖）；上下文保护和网关超限恢复的路由集合加入 `commandcode-go`；ZDR 决策通过 `zdr` 回调传入 Go 适配器并写入 `x-cmd-zdr: 1` 请求头（策略异常时安全降级为不发送）。Go 档自动同步提示改为“按间隔刷新 Go 状态与价格”，Go 的上下文保护说明也同步更新；标准 `pi-ai` 档行为保持不变。
- **模型列表改为官方 Plans & Pricing 样式**：模型页列表重做为表格式布局，表头与官方一致：模型 / 上下文 / 智能度 / 输入 / 输出 / 缓存读取；上下文按 `1M`/`4.2M`/`262K` 紧凑显示，智能度显示 0–100 进度条与一位小数，价格按官方风格显示 `$0.15` / `$0.60` / `$0.003` 等精度；`pricingSnapshot` 增加官方 `intelligenceIndex` 字段。表格保留原有模型搜索、筛选、排序、状态/优惠/额度徽章与价格过期提示；Go 档自动隐藏标准路由的收藏/隐藏/编辑动作。窄屏时表格在列表内部横向滚动。
- **Go 模型名称与官方目录对齐**：核对官方 Go 价格目录 122 个条目与 Go 快照 70 个模型，修正两个不一致显示名：`deepseek/deepseek-v4.1-flash` → `DeepSeek V4.1 Flash 1214 (latest)`，`deepseek/deepseek-v4.1-flash-fast` → `DeepSeek V4.1 Flash Fast 1214 (latest)`（ID 与资格不变）；运行时 `goRuntimeModels()` 与 `managementState()` 会用最近同步的官方目录 economics 名称覆盖快照显示名，后续官方改名会随同步更新。克隆实例同步后实测 70 个 Go 模型，上述两个名称与官方一致，Flash 智能度 40.6、价格 `$0.15/$0.60/$0.003`，Fast 智能度按官方为 `—`、价格 `$0.16/$0.58/$0.016`。
- **Go 订阅自动同意与默认模型切换**：账户自动识别为 Go 订阅后，常驻侧栏的全局 `GoCompatPromptHost` 立即弹出“检测到 Go 订阅”同意框（无需进入 Command Code 或设置页；新手教程打开时延后到教程关闭），知情同意勾选框默认不勾选、未同意不能启用。弹窗通过 `display:contents` 的 `.ccg-root.ccg-goPromptRoot` 包装层带入完整主题变量与 Button/Tag/Checkbox 作用域样式，脱离 Command Code 工作区后仍随 DSH 亮/暗主题正确显示卡片、文字和控件颜色。同意并启用后宿主自动注册实验 `commandcode-go` provider，并把 DSH 默认模型从旧 `commandcode-goat-*` 等标准生成路由切到 `commandcode-go` 可用模型；真实档位切换与 Go 同步时按 `pruneOtherPlans` 清理旧档位生成路由，避免 Go 账户请求官方 Provider API 收到 `403 upgrade_required` 后界面显示“API 密钥无效或没有权限”。
- **插件更新逻辑收敛**：删除旧的 GitHub Release 只读检查（`check-update`、`lib/update-check.js`）和版本下拉；设置页只保留官方 DSH `pluginManager` 单一入口，一键检查并向最新兼容版本更新，由宿主执行安装/失败回滚，非 npm 安装明确提示无法在此自动更新。
- **设置按钮矩形语言统一**：所有开关控件从胶囊形（999px）统一为 44×24、3px 外框圆角、18×18 矩形拨片（2px 圆角），与个性化页控件及整体矩形设计语言一致；更新卡片嵌套圆角也从 10px 收敛到 2px。
- **验证**：离线 **955 tests / 128 suites / 955 pass**；`verify:client` 717,294 bytes；在隔离 `plugin-lab` 克隆实例中实测：主界面自动弹出 Go 同意框，亮/暗主题下弹窗颜色与控件样式正确，勾选同意并启用后默认模型写为 `commandcode-go/deepseek/deepseek-v4.1-flash`、Go 状态 `registered: true`、新对话与旧“测试”会话均真实 Go 请求回复 `OK`（旧会话自动迁移到 `commandcode-go/deepseek/deepseek-v4.1-flash`）；多账户设置页在克隆 Go 实例注册出 2 条 Go 内部账号路由，Go 概览显示峰谷价格与切换倒计时；Go 月度额度按实时 API 数据验证（5 小时上限 3、每周 6、月度 10 credits，剩余 9.971004452 / 已用 0.028995548 → 约 0.29%）；克隆 Go 实例在 `webSearch:false` 时自动清除原 profile 残留的 `web.searchProvider: commandcode`，随后可成功选择 `commandcode`（自动开启 `webSearch`）、改选 `deepseek-official`（自动关闭 `webSearch`）并切回自动选择；引导第 4 步恢复三张风格预览且过长时内部滚动，搜索动作缺失时显示重启宿主提示；侧栏额度卡与底栏 mini 用量在克隆中显示峰谷徽标，本地时段换算为 Asia/Shanghai 时间；Go 设置页实测只显示搜索、Go 定时刷新、同步间隔与共享高级项，标准路由专用的新模型启用、重试、推理档位/默认强度与模型/聊天/额外 ID 均隐藏；设置页点击 `webSearch` 开关后配置文件立即写入 `webSearch: true` 与 `searchProvider: commandcode`，界面无“保存”按钮；Go 模型页实测按官方列显示模型/上下文/智能度/输入/输出/缓存读取，`DeepSeek V4.1 Flash 1214 (latest)` 与 `DeepSeek V4.1 Flash Fast 1214 (latest)` 名称、智能度与价格与官方目录一致；dsh-go 原生测试覆盖 Go 同意/启用/撤销、五步引导、模型价格摘要和峰谷信息；之前打包的 `0.16.2` 在 DSH 0.4.0-rc.2 与 0.4.1-alpha.1 上完整 `verify-host --packed`（真实 Chrome UI）各 58 项通过结果保留。

- **Go 旧会话模型自动迁移**：Go 注册成功后遍历 `ctx.agents.list()`，并对 `agent/created` 与 `agent/status` 全局事件自动迁移旧会话的生成路由选择：通过 DSH 官方 `agent.model.select` 把 `commandcode-goat-autosync` 等旧标准路由改为 `commandcode-go`（模型 ID 在 Go 目录则沿用，否则选首个 Go 模型；保留受支持的推理强度）。运行中的会话不中途切换、回到空闲后迁移；非插件 provider、已是 `commandcode-go` 的会话和未同意 Go 兼容前均不改动。克隆实例中旧“测试”会话直接重发消息成功回复 `OK`，`lastUsed` 更新为 `commandcode-go/deepseek/deepseek-v4.1-flash`。
- **Go 档自动清理旧 GOAT 生成路由**：在 Go 同意启用成功、启动恢复与 Go 通知刷新时按 `pruneOtherPlans` 立即清理旧档位生成路由（不再只靠手动同步或下一次档位切换），并修复重启后 `claimedKeys` 在 `state.ready` 之前同步读取导致历史档位未被认领的时序问题。清理后 `Settings → Models` 不再出现 `Command | goat` / `Command | goat · Claude` / `Command | goat · Responses` 三个自定义 provider，模型选择器不再列出 GOAT 模型；Go 适配器显示名为 `Command Code Go (Experimental)`。克隆你当前含旧三路由的 profile 实测：页面加载后三条 `commandcode-goat-*` 全部移除，模型列表不再出现 `Command | goat` 与 `1214`。

- **Go 月度额度计算修复**：Go 套餐在官方 Studio 有月度限额；实时接口给出 `fiveHour.cap=3`、`weekly.cap=6`，且 `credits.monthlyCredits + usage.totalMonthlyCredits = 10 credits`。此前 `PLAN_VARIANTS` 缺少 Go 档，`monthlyLedger` 落到 `unknown-plan`，概览误报“无法确认账户套餐档位”并把月度显示为 `—`。现已补入 Go variant `{ label:'Go', fiveHour:3, weekly:6, monthly:10 }`（不编造价格/美元表），桌面、桥接、dsh-go 原生与 TUI 都按 live remaining 与 10 credits 上限计算月度比例；实测账户剩余 `9.971004452`、已用 `0.028995548`，月度约 **0.29%**（官方 Studio 取整显示 0%）。
- **多账户设置界面与 Go 多账号**：设置页新增“多账户（实验）”卡片，可启用/停用、刷新状态、查看账号状态、启用/停用/重置/删除账号；添加账号支持显示名、凭据引用、只写 API Key（先写入 DSH 凭据库，提交后清空且不回显）、模型范围（`*` 或逗号分隔）。宿主新增 `account-pool save-credential` 动作；多账户主机扩展 `registerAccountRoute`，在 Go 档为每个账号注册独立的 `commandcode-go` 适配器（`createGoProviderAdapter` 支持 `providerId`），标准档仍走 `piAiProviders` 内部路由；`commandcode-pool` 首包前 429/quota/AUTH 换号逻辑不变。克隆 Go 实例实测添加 `primary`/`backup` 两账号并启用后 `registered:true`、`internalRoutes.length=2`、`sourceKey=commandcode-go`，设置页显示“已启用 · 2 个启用账号”。
- **Go 谷峰价格显示**：Go 同步读取官方 Go 文档页价格表，将 `timeOfDay` 峰谷规则写入 Go economics（不改变 70 个已验证 Go CLI 模型快照）；`peakState` 输出当前峰/谷状态与 `nextPeakChangeAt`。整页概览新增“峰谷价格”状态条（当前高峰/低谷价、官方 UTC 时段、恢复/进入倒计时），模型列表行在无 quotaRate 时也能显示倒计时；Go 与付费档统一生效。克隆实例实测 5 个 DeepSeek 模型带峰谷数据，当前 `isPeak:true`，界面显示“当前高峰价 · 高峰时段 01–04 & 06–10 UTC, Mon–Fri · 距离恢复非高峰价约 1h39m”。

## 0.16.1 · DSH 0.4.0-rc.2 / 0.4.1-alpha.1 适配、Go 档选择与客户端注册修复（2026-12-30）

- **DSH 0.4.0-rc.2 与 0.4.1-alpha.1 适配**：`engines.dsh` 继续覆盖 `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`；CI 矩阵新增 `0.4.0-rc.2` 与 `0.4.1-alpha.1`（Node 24.22.3）。两版在隔离 profile 中用 Node 24.22.3 分别通过 `--no-ui` 宿主 smoke（各 21 项）与真实 Chrome UI 完整 `verify-host`（各 58 项，0 未捕获错误）；`0.4.1-alpha.1` 的 Cordis 生命周期/设置导航变更下插件加载、桥接、同步、凭据、额度、禁用/重启用均正常。
- **设置/概览可选 Go 档（实验兼容）**：`SELECTABLE_PLANS` 与客户端档位选择器加入 `Go`（顺序 Go、GOAT、Pro、Max）；`individual-go` / `individual-go-v1` 账户映射到 `go` 档。`plan: 'go'` 的同步不再请求官方 Provider API 或写入 `commandcode-go-*` 路由，而是刷新并报告 `commandcode-go` 实验适配器的 70 个已验证 Go 模型；`describe` 以实验通道 target 呈现该 provider。仍需确认的 Go 账户 + 设置页显式同意 + 非 kill switch；不编造 Go 价格/额度。
- **客户端模块激活修复（0.16.0 scoped 包名回归）**：`scripts/build-client.mjs` 从 `package.json` 的 `name` 生成 `window.__ModuleLoader__.load({ id })`（`@plocr/dsh-commandcode`），修复与 DSH 启动入口 id 不一致导致的 `duplicate factory registration`、侧栏入口/设置面板不激活；`src/client/bootstrap.js` 的 `PACKAGE_NAME` 同步为 `@plocr/dsh-commandcode`（`ROW_CONFIG_KEY` 随之使用 scoped 包名），且 `scripts/build-client.mjs` 校验该常量必须等于 `package.json` 的 `name`；profile `cordis.patch.yml` 的 `commandcode` 行 name 同步 scoped 名；`scripts/ci/smoke-install.mjs` 从已安装包名推导期望的客户端模块 id；`tests/client.test.mjs` 同步断言模块 id、`PACKAGE_NAME` 与 `ROW_CONFIG_KEY`。
- **成本/模型分析接线**：`lib/index.js` `readSessionUsage` 接请求级 `includeMinuteBuckets` opt-in，bridge `/session-usage` 仅转发显式 `true`，客户端任务用量面板主动请求；`byMinute` 上限 `MAX_MINUTE_BUCKETS`（1440）并返回 `minuteBuckets{limit,total,omitted}`。新增 opt-in `pricingRefreshEnabled`（默认 `false`）后台价格快照刷新循环（`createPricingRefreshLoop`，14 天新鲜度/6 小时冷却，仅读公共目录、不改写生成路由；`refreshPricingSnapshot`）。
- **Go 边界测试与分类**：`lib/go-provider.js` 边界加固（纯文本流、usage 缺失/不完整、`pause_turn`/空 stop fail-closed、长输出 max-tokens、tool-call 校验、401/402/403/429/quota 分类与密钥脱敏、超时/取消清理、断连 TRANSPORT、abort 收敛、多轮 tool-result、unsupported content 预检）；`lib/go-compatibility.js` 错误分类细化（402/403/429 配额识别）；`tests/go-provider.test.mjs` 21 项。
- **多账号宿主模块**：`lib/multi-account-host.js`/`lib/multi-account-router.js` 支持可选多协议 `getSourceProfiles()` 与 `skipMissingCredentials` opt-in（均在模块内默认关闭、尚未由 `lib/index.js` 传入）、源 profile 字面凭据 fail-closed、dispose 期间 sync 不注册路由；router/host 测试 14+14 项。
- **无障碍 best-practice 修复**：工作区卡片/分区标题按宿主层级使用 h3/h4；配额瓦片改为 `div[role="group"]`；真实宿主 axe-core 4.14.1 五视图 dark/light 重扫 **0 违规**（通过节点 1643/主题），归档 JSON 已更新。
- **Web 宿主走查视频**：新增 `scripts/record-web-video.mjs`（隔离 DSH_HOME + loopback fixture + headless Chrome + ffmpeg），归档 `assets/workspace-0.16-web-video/web-host-management-walkthrough.mp4`（37.333s，2,007,201 bytes，1440×900 H.264）与 `observations.json`。
- **真实 Go 网关边界验收（2026-12-29）**：用真实 Go 账户（`individual-go-v1`，密钥仅经环境变量传入 scratch 运行器）实测 7 项全部通过：纯文本流（15 in / 2 out）、长输出（104 个 text-delta / 630 字符 / 396 out tokens）、多轮 tool-result 回传（输入 331 tokens 被接受）、调用方取消（1.3s 内 ABORTED）、坏 key 401（AUTH，密钥不回显）、图片 fail-closed（0 fetch / 0 key resolution）、1ms 超时（TIMEOUT，单次 fetch 中止）。未实测 402/403 `upgrade_required`/429/quota 实网错误体与真实宿主 retry 演练。
- **验证**：离线 934 tests / 129 suites / 934 pass；`verify:client` 656,546 bytes；DSH 0.4.0-rc.2 与 0.4.1-alpha.1 完整宿主 `verify-host`（含真实 Chrome UI）各 58 项通过；此前真实宿主 dark/light 各 65 项（含 axe-core 0 违规）与 Web 宿主视频脚本 0 runtime exception/0 console error 记录保留。

## 0.16.0 · scoped npm 分发；Go 真实目录与请求、多账号、分析/可靠性与无障碍

- **npm 与包名**：`name` 改为 `@plocr/dsh-commandcode`，版本 `0.16.0`，新增 `publishConfig.access: "public"`；`cordis.patch.yml` 行名改为 scoped specifier（行 id 仍为 `commandcode`）；CI/Release 按包名计算 `plocr-dsh-commandcode-0.16.0.tgz` 并校验 checksum；Release workflow 在 `NPM_TOKEN` 存在时带 provenance 发布到 npm。
- **Go provider**：官方匿名目录端点 144 个模型中按 CLI 1.100.3 筛出 70 个 Go 模型并冻结为 `lib/go-models.js`；`models` / `modelCatalogReady:true` 接线；真实 `individual-go-v1` 账户经适配器完成 2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call/ping）HTTP 200，核对 usage/finish/CLI headers；仍默认关闭/显式同意/kill switch，完整错误/取消/图片/长输出/多轮验收待后续。
- **多账号**：`lib/multi-account-host.js` 默认关闭的宿主集成原型、`commandcode-pool` 组合 adapter、首包前 429/quota/AUTH 换号、usage 丢弃、输出后不重放、缺失凭据零上游与 `/manage` account-pool actions；无 UI、未做双真实账号验收、仅首选协议 profile。
- **成本/模型分析**：byHour 默认、byMinute opt-in、日期范围与 CSV 新列、失败/重试/未上报调用事件、账户成本 kind 与非法时间戳容错；价格证据/新鲜度/过期警告、条件性 `deal.expiresAt`、`dealStateAt`/`pricingRefreshDecision` 纯函数与未知 schedule 修正；byMinute 主入口接线与后台自动重抓仍待完成。
- **可靠性与隐私**：全 429 端点最多读取 4 KiB 正文识别配额、正文不进日志/报告/UI；新增未接线 `lib/tool-schema.js` 纯函数与 6 项测试；诊断脱敏和失败分类补强；真实上游错误体与 `REASONING_LIMIT` 宿主行为未完全验证。
- **TUI / Vision / 无障碍**：只读 TUI、raw-TTY 测试与 `--once`/快照；跨协议图片预算/严格 base64、Go 图片 fail-closed；axe-core 4.14.1 真实 DSH + Chrome 五视图 dark/light 扫描 WCAG A/AA 违规 0、65 项/主题，仍有 6 条 best-practice 与 270 个 contrast incomplete/主题。
- **验证**：900 tests / 127 suites / 900 pass；`verify:client` 655,289 bytes；`verify:host --no-ui` 21 项；详细实测与未完成边界见 [RELEASE_NOTES_0.16.0.md](RELEASE_NOTES_0.16.0.md)。

## 0.15.0 · 精简 dsh-go 用量面板；宿主更新、ZDR 与信任底座（P1 基础模块，未接线）

- **dsh-go 原生用量与档位**：`cc-usage-panel` 精简为三额度指标、三行额度明细、三个本期指标、单行页脚和「模型与档位 / 刷新用量」两个按钮，并加入插件详情；`cc-guide` 只保留在全部功能；新增 `cc-models`（GOAT/Pro/Max、同步/发布模型、打开 models 页）。宿主用 `mutateOwn`/`syncOnce`/`managementState`，官方检查器 4 贡献、10 视图 0 fatal，测试宿主验证动作与无密钥泄漏。
- **宿主插件管理更新**：设置页新增 npm 版本查询/版本列表/宿主 `updateBundle` 一键更新，显示失败回滚摘要；非 registry 安装明确不提供自动更新；GitHub Releases 只读检查保留为后备。当前 npm 名被占用，真实 npm 发布与一键更新仍需认证/包名解决。
- **ZDR（默认关闭）**：`zdrEnabled`/`zdrModelExceptions` 配置、`llm-pi-ai/request-headers` 仅对生成路由按请求添加 `x-cmd-zdr`、能力未确认时不宣称支持、模型例外开关、422 不去头重试、用量页状态与例外编辑、模型选择器 `ZDR` 徽标、价格提示；ZDR 字段纳入便携配置导出。
- **CI 与发布**：新增 GitHub Actions（Ubuntu/Windows × DSH 0.3.0-rc.2/0.4.0-rc.1/latest-0.4.x、Node 20 单元、build/dollar/host/dsh-go kit/pack/smoke；tag 校验与 Release 资产；只有 NPM_TOKEN 才真发 npm，否则 skip）。新增 `scripts/ci/*` 与发布流水线。
- **信任文档**：新增英文 DETAIL、兼容矩阵、隐私、FAQ、故障排查、实验特性、版本策略、路线图、贡献指南、安全政策、issue/PR 模板与 `docs/design/*`；更新 README 中英文与本地徽章。
- **验证**：离线 **796 tests / 114 suites / 796 pass**；`verify:client`、`verify:dollar` 通过；官方 dsh-go `check --load` 中英文 10 视图 0 fatal；最终 tarball 在 DSH 0.4.0-rc.1 通过 58 项宿主检查，在 DSH 0.3.0-rc.2 / 0.4.0-rc.1 的 `--no-ui` 模式各通过 21 项；`RELEASE_NOTES_0.15.0.md` 记录最终包与真机验证状态。修复 `build-dollar-tables.mjs` 会丢弃 `modelPlanValue` 导出的回归并刷新官方积分换算快照。
- **P1 基础模块（明确未完成接线）**：新增 `lib/account-pool.js`（29 项测试）与 `lib/go-compatibility.js`（20 项测试，基于官方 CLI 1.100.3 静态信息）；多账号未接入 `llm-pi-ai`，Go 没有注册独立 provider 且默认关闭/显式同意/版本变更重确认/kill switch 仅在模块层验证。成本分析新维度/CSV、TUI、跨协议 Vision 审计、P2 截图/无障碍未完成。

## 0.14.0 · 两端引导内直接配置 Key；修复原生诊断来源

- **dsh-go 原生直接配置**：`cc-guide` 新手引导改为 v2 原生表单，在面板内直接输入「API 密钥」并保存（`bind: data.apiKey`、`submit: save`、`0/2000` 计数）；宿主调用 `saveApiKey` 写入 DSH 凭据库，成功后 patch 清空输入并刷新账户/额度，保存失败按空值、非法字符、凭据库不可用显示本地化提示。输入不进入面板数据、配置或导出；保留 `credentials/reference-updated` 自动刷新及手动刷新。**不再跳转网页版**。
- **按 dsh-go 插件规范声明凭据 schema**：`Config` 增加首位 `apiKey`（`role('secret')`、中英描述）并把 `targetApiKeyEnv` 标为 `role('credential-ref')`、默认 `COMMANDCODE_API_KEY`。Android dsh-go 2.3.3 的第三方设置页显示「暂不支持在这里设置」是上游 [issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)（core 包缺失导致来源证明 `complete=false`），本插件不依赖该页；上游修复后设置页会自动出现原生表单。
- **原生诊断**：移除 `cc-guide` 与 `cc-usage-panel` 刷新动作的 toast 返回，消除「提示太频繁 /runtime/cc-guide/effects」告警；「插件已停用或找不到 /runtime/cc-usage」是同一 App 进程里实测卸载重装留下的旧诊断，完全重启 dsh-go 即清零。实机重启后详情显示「原生界面 · 视图 1.4 KB 正常」。
- **网页版新手引导内嵌账户连接**：第 1 步直接放 API Key 输入／显示隐藏／保存（含 Enter）与浏览器授权，保存后立即刷新状态和用量；沿用 Write-only、DSH 凭据库、回环一次性授权；输入框内方向键不翻页。中英文文案改为「就在下方配置」。
- **验证**：离线 **687 tests / 95 suites / 687 pass**（DOM **66**、dsh-go 原生 **11**、Config schema 1）；官方 dsh-go 检查器清单 0 告警、3 贡献、8 份视图 0 fatal；官方测试宿主验证 v2 表单提交、`saveApiKey` 合成密钥、patch、订阅数据不含密钥、无 issue/violation。`lib/client.js` **567881 bytes**；`verify:client` 通过。
- **真机**：ADB 向 M098FE（dsh-go 2.3.3）重新导入本版；详情显示新「新手引导」面板的真实 API 密钥输入框、占位符和 `0/2000` 计数，不再显示网页跳转按钮；重启 App 后诊断「正常」。保存动作在官方测试宿主用合成凭据验证，未向真机写入伪造 Key。
- README 中英文与 package 描述更新、版本与安装引用为 `0.14.0`，详见 [RELEASE_NOTES_0.14.0.md](RELEASE_NOTES_0.14.0.md)。

## 0.13.0 · dsh-go 原生用量状态条与面板；README 本地徽章

- **dsh-go 手机端适配**：在同一个包中增加 `dshGo` v1 清单和 `lib/dsh-go-native.js`。原生状态条显示 5 小时/每周/月度百分比，点开原生面板看各周期积分明细与重置倒计时、本期调用次数/失败数、Token、估算成本、本期积分、账户/档位和状态；支持手动刷新与中英文。Hub 只在原生界面打开时读取共用 `readUsage`，每 60 秒最多刷新一次、合并订阅；失败保留旧值并标过期，清除 Key 清空旧账户数据；无 `dshGo` 的普通 DSH 不启动计时或网络。DSH Desktop/Web 界面和宿主行为不变。
- **验证**：官方 `@dsh-go/plugin-kit check --load` 清单无告警、注册 2 个贡献、2 个位置中英文共 4 份视图通过；新增 `tests/dsh-go-native.test.mjs` 9 项。离线总计 **683 tests / 95 suites / 683 pass**；`lib/client.js` **559021 bytes** 未变。普通 DSH rc.1 隔离宿主 **58 项通过**，最终包实装结果见交付消息。**未做实体手机真机验证**；原生位置仅 dsh-go 本机引擎，远程/SSH/中转按上游降级，远程主机的本机回环授权不可由手机浏览器直接送达，应使用已保存 Key 或环境变量。
- **README 徽章改本地 SVG**：新增 `assets/badges` 7 枚（版本、Release 附件下载、stars、DSH 0.3/0.4、dsh-go 原生界面、dsh-market 收录、MIT）与 `scripts/build-badges.mjs` 刷新脚本，解决依赖第三方图片服务的破图。
- **商店下载量口径**：dsh-market 实时目录仍是 `downloads: null`、`npm: null`，没有 `githubReleaseDownloads`，所以商店目前没有可显示的下载量，不能算成 0；目录条目页仍是旧文案，需要向上游目录提更新。README 的 Release assets 徽章取 GitHub Release 附件真实下载：截至 2026-12-28 共 **8,746**（发行包 8,725 + 校验文件 21），stars 9；不是商店安装量。
- README 中英文加入手机端说明、降级与授权边界、徽章脚本；版本和安装引用升级到 `0.13.0`，详见 `RELEASE_NOTES_0.13.0.md`（该文件已随旧发行物移除，GitHub 历史 Release 保留）。

## 0.12.2 · 浏览器授权自动打开并保留按钮；取消不留旧错误

- **修复授权按钮被轮询清空**：0.12.1 的 `status` 轮询只返回状态和尝试 id，不带授权 URL，却被当成最新完整状态覆盖 `auth.url`，导致「打开 Command Code 授权页面」只闪一下。现在同一尝试的轮询保留已有 URL，来自 `start` / `current` 的新 URL 才替换。
- **点击即尝试打开默认浏览器**：点「使用浏览器授权」创建本机回环监听后，自动打开 Command Code Studio 授权页；若被环境拦截，设置页里的手动授权按钮会持续存在。真实 Desktop 0.4.0-rc.1 点击后实际打开 Chrome「授权 CLI - Command Code」，等待数秒后按钮仍在。
- **补齐 Studio 当前 POST 回调协议**：真实网页「授权」会把表单 POST 到本机 `/callback`；旧实现只收 GET 返回405。现在接受 `application/x-www-form-urlencoded` 表单并303到完成页，兼容 JSON POST 与旧 GET，处理 CORS／OPTIONS、私有网络预检、大小与类型限制。宿主集成用表单 POST 完成合成凭据验证；真实 rc.1 隔离宿主确认 POST 进入 state 校验且无效 state 返回403。
- **清理旧取消状态**：宿主 `current()` 不再把明确取消的旧尝试重放成红字错误，新挂载回到正常空闲状态；`status` 仍保留本次 `cancelled / auth-cancelled`。README 中英文补充浏览器授权用途：通过 Studio 获取 API Key，不是 DSH 登录；已有密钥或环境变量则不必使用。
- 回归：**674 tests / 94 suites / 674 pass**，旧取消恢复、不带 URL 的等待轮询保留按钮、表单／JSON POST、跨域预检及宿主真实集成均已覆盖；`lib/client.js` **559021 bytes**。真实 rc.1 隔离宿主 **58 项通过**，最终包实装结果见交付消息。
- README 和 package.json 描述统一更新为当前功能口径；发行包 `dsh-commandcode-0.12.2.tgz`，详见 `RELEASE_NOTES_0.12.2.md`（该文件已随旧发行物移除，GitHub 历史 Release 保留）。

## 0.12.1 · 修复浏览器授权被卸载取消；README 中英文重写

- **浏览器授权不再随设置页卸载而中断**：旧实现组件卸载时自动发 `cancel`，DSH 从插件工作区切回会话就会关闭回环监听，Studio 返回时浏览器报 `ERR_CONNECTION_REFUSED`。现在尝试由宿主 `BrowserAuthManager` 持有，移除了卸载取消；新增 `browser-auth/current` 让重新挂载的设置页恢复同一 `attemptId`、链接和状态，只有用户明确「取消登录」、超时、完成或宿主卸载才关闭端口。手动授权期限从 5 分钟延长到 15 分钟，提示文案同步说明离开不中断；凭据仍不进入状态响应。
- **README 改为自然口吻并推出完整英文版**：[README.md](README.md) 去掉口号式排版和重复卖点，按用途、实际功能、截图、安装、使用和开发组织；新增内容对应的 [README.en.md](README.en.md)，顶部可互切，均已加入发行白名单。
- **验证**：离线 **673 tests / 94 suites / 673 pass**；`lib/client.js` **557624 bytes**。真实 DSH 0.4.0-rc.1 隔离宿主的 authorize 临时回环端口在线探测、`current` 恢复同一尝试、无效 state 得到 403、显式取消后端口关闭，宿主 smoke 由55增至 **58 项通过**。测试使用合成凭据，没有代替用户进行真实账户授权。
- 发行包升级为 `dsh-commandcode-0.12.1.tgz`；旧 `0.12.0` 本地 tar／notes 移除，GitHub 历史 Release 保留。当时详细说明 `RELEASE_NOTES_0.12.1.md` 已随旧发行物移除。

## 0.12.0 · GitHub issue #5 复核、DSH alpha.3 兼容与只读更新检测

- **复核 issue #5**：公开仓库 main 仍停在0.8.3且 issue OPEN，但本地目录匹配已修复重复 API id 的回退：`byId → slug → name` 且只确认同 API id 的条目，避免绑错模型；无解仍拒绝。真实 Desktop 快照重建确认 `deepseek/deepseek-v4.1-flash` 正常发布（OpenAI 生成路由80条、无 ambiguous 诊断）；完整离线回归通过，仓库同步后在 issue #5 回信。
- **新版 DSH 兼容**：核对 `0.4.0-alpha.1→alpha.2→alpha.3` 升级项与插件清单，使用纯公开槽位与鉴权 `webServer` 路由，继续声明 `dsh.bundle`、`dsh.client`、显式 exports 与 `engines.dsh`。从 npm 临时安装完整 `0.4.0-alpha.3`，真实隔离宿主基础 **55 项通过**；当前 Desktop alpha.1 深／浅各 **58 项**、各 **144 行**对比度通过。**更新的正式候选版 `0.4.0-rc.1` 已用最终 tarball 实装实测**：基础 **55 项**、深／浅各 **58 项**、各 **144 行**对比度通过；属于兼容验证，不需要0.12.0改码，已覆盖此前“只沿用0.11.0旧验证”的说明。
- **设置新增「插件更新」**：只读手动检查 `Plocr/dsh-commandcode` 最新正式 GitHub Release，严格 SemVer（含 prerelease）比较并显示当前安装版本；区分有新版本／已最新／本地领先／暂无发布及限流、网络、无效响应错误。只返回经过同仓库 HTTPS 校验的发布页与 `.tgz` 下载链接，不使用 npm 上同名的另一项目，也不携带 GitHub/Command Code 凭据；不自动下载、安装、覆盖、重写配置或重启。
- 回归：**672 tests / 94 suites / 672 pass**；新增更新检测单测5项、宿主 manage 集成1项、真实 DOM 更新卡状态1项；`lib/client.js` **555693 bytes**；README、CHANGELOG、发行说明与截图更新到0.12.0。
- 发行包升级到 `dsh-commandcode-0.12.0.tgz`；旧 `0.11.2` tar／notes 移除，GitHub 历史 Release 保留。当时详细说明 `RELEASE_NOTES_0.12.0.md` 已随旧发行物移除。

## 0.11.2 · 底栏 mini 二级浮层改为只读用量详情

- **纠正 0.11.1 对交互的理解**：底栏 mini 后面应该是「查看更详细的信息」，不是第二个样式选择入口。0.11.2 点击 mini 打开 **用量详情** 对话框；旧的三行 `menuitemradio` 样式菜单、其选择逻辑和专用 CSS 已全部移除，不再从底栏改样式。
- **详情来自真实报告**：展示 5 小时窗口、每周窗口、月度额度的已用比例与水平用量条，以及「已用 x 积分 / 上限 y 积分」「可用 x 积分 · 本期已用 y 积分 · 上限 z 积分」；有 `resetAt` 的周期显示剩余时间，底部显示数据时间，过期时明确提示。缺失／无法计算的周期显示 `—` 和原因，不画虚构进度，不用零冒充未知。
- **只读详情中的有用操作**：保留「刷新用量」按钮调用同一共享读取，加载时标记 `aria-busy` 并禁用重复点击，保留上次报告时显示失败 `role=alert` 与过期状态。打开详情不写任何样式偏好。
- **交互与定位**：触发按钮 `aria-haspopup=dialog`，`role=dialog` 由标题标记；原生 Popover API 提升至顶层并固定在底栏触发按钮上方，空间不足时改放下方或限制最大高度，左右留 12px 防越界，窗口缩放／滚动重算位置。Escape 关闭并归还焦点给 mini；外部点击关闭；方向键打开并聚焦详情。设置页预览在真实浅／深宿主渲染核对；真实 Desktop 暗色实际点开并确认了详情的位置、数据与关闭行为。
- **设置仍保留样式预览**：三款样式（简洁文字／分段刻度／色点胶囊）仅在「个性化 → 底栏 mini 用量」以 radio 预览卡选择，继续使用真实 dock `ComposerQuotaReading` 和示意读数 `62% / 34% / 51%`；切换即时持久化 `composerQuotaStyle`，拒绝写入时回滚并告警。用户当前选择（本次实际为 `inline`）在升级中保持。
- 回归：**665 tests / 93 suites / 665 pass**；`lib/client.js` **546004 bytes**；真实 DSH 0.4.0-alpha.1 隔离宿主深／浅各 **57 项**通过，各主题对比度 **139 行**。详情弹层由真实 React DOM slot 回归与运行中的真实 Desktop 点击验证并截图；临时隔离 profile 没有活跃会话的 composer，不声称在该处执行过弹层检查。
- 发行包升级为 `dsh-commandcode-0.11.2.tgz`，不含旧版 tarball；详细说明 `RELEASE_NOTES_0.11.2.md` 已随旧发行物移除。

## 0.11.1 · 设置预览、底栏样式菜单（0.11.2 已修正）与全模型 Max 降级

> 后续修正：0.11.1 将底栏点击实现为样式选择菜单，不符合预期。当前交互是 0.11.2 的只读用量详情；以下保留当时发布记录，样式选择现在只在设置里。

- **底栏 mini 变成真正的二级菜单触发器**：点击真实底栏读数（现在是 `button`，`aria-haspopup=menu`、`aria-expanded`）以原生 Popover 顶层浮层打开「显示样式」菜单；三项 `menuitemradio` 各自显示样式名称、选中勾与对应实时预览，可直接切换「简洁文字 / 分段刻度 / 色点胶囊」，无需先去设置。支持方向键、Home/End、Escape 关闭并归还焦点、外部点击关闭；失败保持菜单并显示 `role=alert`。实际 Desktop 0.11.1 已点开并截图。
- **设置页显示三种完整预览**：去掉「个性化」中的原生下拉框，换成与侧栏卡/仪表盘风格一致的三张可聚焦 radio 预览卡，使用真实 dock 同一 `ComposerQuotaReading` 渲染器和示意值 `62% / 34% / 51%`，不是口头描述。切换即时持久化 `composerQuotaStyle`，返回 real dock 同步变化；只读禁用、失败回滚。浅色主题预览标签对比度从不足 4.5 调整到通过 AA。
- **Max 不再只限 Claude/GPT‑5.6/6**：0.11.0 只为确认原生支持的两类模型声明 `max`，所以 DeepSeek 等普通 OpenAI Chat 模型仍只到 High。现在**所有启用扩展推理的模型**都声明 `max`：自适应 Claude 与 GPT‑5.6/6 Responses 发送原生 `max`；DeepSeek、其他 OpenAI 兼容及其他未证实原生 Max 的模型把 `max` 映射为 `high`，选择「最高（Max）」时安全降级，不向不支持的上游发送非法参数。非推理模型和显式关闭扩展档位的旧模式仍不显示 Max；全局默认思考强度的 Max 也遵循相同映射。
- 回归：**665 tests / 93 suites / 665 pass**；真实 alpha.1 深／浅主题各 **57 项**通过，每主题对比度 **139 行**；`lib/client.js` **538566 bytes**。rc.1 兼容结论沿用 0.11.0 的公开接口/压力策略实际验证。
- 当时发行包升至 `dsh-commandcode-0.11.1.tgz`（已由 0.11.2 取代）；详细说明 `RELEASE_NOTES_0.11.1.md` 已随旧包移除。

## 0.11.0 · 2026-12-27

### 包身份与精简

- npm 包名、bundle 行、模块 id、设置命名空间、桥接路由、slot id、配置导出格式统一改为 **`dsh-commandcode` / `commandcode`**。GOAT 套餐的供应商路线 `commandcode-goat-autosync` / `-anthropic` / `-responses` 保持不变。
- 新设置命名空间为 `commandcode`，profile state / provider backup / search sidecar 改为 `.commandcode-*.json`。旧版 profile 需按 0.11.0 发布说明迁移，不双启用旧新包。
- npm `files` 改为运行所需白名单：两个 logo、0.11.0 截图、构建产物、配置、locale、README、changelog 与当前发布说明。删除约 30MB 历史截图、旧发行说明/计划、旧 0.8 scripts、旧 tgz 与无关文件。
- README 重写为项目效果与使用介绍；更新日志与 bug 修复移到本文件与当前发布说明。

### 新增

- **首次使用引导**：新 profile 默认显示四步、可跳过的 `Quick start`；键盘 ←/→/Escape、进度语义、完成/跳过持久化 `onboardingCompleted`，页眉「使用教程」随时重开。
- **底栏 mini 用量三种样式**：`composerQuotaStyle = inline | meters | pills`（简洁文字 / 分段刻度 / 色点胶囊），「个性化 → 底栏 mini 用量」选择即时写入，失败回滚。保留独立 `showComposerQuota` 开关与自动刷新。
- **Max 推理档位**：全局默认思考强度加入 `max`，自适应 Claude 与 GPT‑5.6/6 Responses 映射提供 `max: "max"`；Deep（deep）预设为具备该映射的模型保留 high + max，旧模型/不支持路线不伪造。生成路由默认值仅在所有同协议模型都支持时写入。
- **DSH 0.4.0-rc.1 适配**：压缩压力默认由 0.8/65536 改 0.9/32768 且不再减 reserved output；`recovery.js` 从实际 resolved compaction config 形状选择 rc.1 或旧公式，保持 0.3–0.4 alpha 兼容。公开 npm rc.1 在临时目录实际验证。
- **新标识**：Command Code for DSH 的「命令提示符 → 三级额度轨」Relay 标记；原生 PNG + SVG，统一所有内联 `CommandCodeMark`。

### 修复与体验

- 「额度点」中文字段改为更自然的 **「积分」**，覆盖额度明细、余额阈值与提醒摘要；英文仍为 credits，不改为美元。
- 删除侧栏额度卡标题行的手动刷新圆按钮与 dead CSS；保留卡片打开刷新、共享用量节奏和顶层主状态刷新；错误空态的重试仍可用。
- 新手引导、mini 样式、枚举、Max 映射与恢复策略新增测试；全量离线 664 项通过。

### 兼容

- DSH `engines.dsh = "^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0"`。
- rc.1 真实隔离宿主：基础 51 项、深浅设计各 54 项通过；当前 Desktop `0.4.0-alpha.1` 继续支持。
- rc.1 包声明更高 Node 24 补丁；本机 Node 24.15 验证通过但正式建议按 DSH 要求升级。

## 0.10.17

- 底栏 mini 用量增加独立 `showComposerQuota` 矩形开关；与侧栏卡显隐互不连坐，隐藏后不从组件发用量请求。
- 新原生图标与内联标记；真实 Desktop 与深浅主题截图。
- 全量 662 项通过。

## 0.10.16

- 侧栏额度卡开关改低圆角矩形；底栏新增 mini 用量读数；精简中英文长说明，样式标签保留给读屏。
- 会话用量逐个读取折叠、预算与不完整标记；账户全量读取单飞与 60s 缓存；模型行按视图构建；管理镜像轮询收窄。
- 授权并发串行、卸载后落库守卫；客户端 bundle 原子发布；共享路由注册回滚；正常退出 inactive 清理；不重试确定性 `INVALID_TOOL_ARGUMENTS`。
- 全量 659 项通过。历史重启日志的 OOM 根因未证实，详见当时的性能审计（Git 历史）。

## 0.10.15

- web_search 四次有界指数/Retry-After 重试；模型路由有界 `retryPolicy` 8 次默认开启、可关闭；历史 650 项通过。

## 0.10.14 及更早（摘要）

- 0.10.14：侧栏额度卡移除底部用量详情；新增明细行 / 迷你仪表 / 三栏速览三款窄栏布局。
- 0.10.13：侧栏额度卡显隐开关；Dashboard 并入个性化页。
- 0.10.12：L 形角标覆盖所有主卡片。
- 0.10.11：稳定同步态不显示冗余状态卡与空徽标。
- 0.10.10：修复受限宿主滚动回归、收紧工作区比例。
- 0.10.x：模型经济性、会话任务用量、告警、诊断、浏览器授权、三款仪表盘、公开 composer mini 与双主题。
- 0.8.x：迁移 DSH 0.3/0.4 公共接口，移除上游拒绝的 Go 档位；原生适配器仅作为历史门禁记录，不发布。
- 更早完整逐版笔记保留在 Git 历史与对应版本 tag，不再增加发行包体积。
