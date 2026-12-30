# 实验特性说明 · Experimental features

**当前状态（0.16.1 发布包）**：0.16.1 修复客户端 scoped 模块注册、适配 DSH 0.4.0-rc.2 / 0.4.1-alpha.1，并让概览/设置的 Go 档可选（仍为默认关闭的实验兼容，走 `commandcode-go` 适配器）。0.16.0 已纳入此前 post-0.15 main 的 Go provider、多账号、成本分析、价格快照、TUI、Vision 审计与无障碍验证成果。**ZDR 自 0.15.0 起是默认关闭的正式功能**。**Go 档位实验兼容**与**多账号**仍是默认关闭的 opt-in 原型：Go 已有 70 模型快照、runtime/adapter/UI 和 2 次真实 `/v1/generate` 最小验收，但完整验收矩阵仍缺；多账号无 UI、未做双真实账号验收。剩余边界见下表与 [roadmap](roadmap.md)。正式功能见 [DETAIL](DETAIL.md)。

| 特性 | 0.15.0 历史状态 | 默认 | 运行时可用 | 备注 |
| --- | --- | --- | --- | --- |
| ZDR（零数据保留） | **已接入**（正式功能） | 关闭 | 是，依赖 DSH 0.4 请求头扩展点 | 全局开启后未知能力模型也按用户选择发头，能力仍标 `unknown`；422 不自动去头重试 |
| Go 档位实验兼容 | **70 模型 Go 快照 + runtime/adapter/UI + 2 次真实 `/v1/generate` 验收（完整矩阵仍缺）** | 关闭 | 原型可用：Go 账户 + 显式同意/启用后；默认关闭/受 kill switch | 官方匿名目录筛出 70 Go 模型；真实 Go 账户 reasoning/max-tokens 与 tool-call 两次 HTTP 200；未测纯文本/取消/错误体/图片/长输出/多轮；GOAT 账户判非 Go；非官方 |
| 多账号 | **默认关闭的 opt-in 宿主集成原型已接线**（`commandcode-pool` adapter + `/manage` actions） | 默认关闭 | 否；`multiAccountEnabled` 未开启时不注册组合路由 | 无账号池 UI、仅支持首选协议 profile、内部路由可能出现在宿主目录、未用双真实账号验收；默认仍单账号 |
| 成本分析（新维度/CSV 导出） | **0.16.0 已纳入** | — | 面板/helpers 可用；`byMinute` 需 `includeMinuteBuckets` 接线 | byDay/byTurn/byHour、范围 periods、范围/CSV 行、events/unreportedCalls 已实现；无 serving-account 账户维度、真实请求延迟/TTFB、实际账单、快照后台自动重抓 |
| 价格快照自动过期检查 | **0.16.0 已纳入 freshness/14 天提示与纯函数决策** | — | 提示/检测可用；后台重抓未接线 | 仅当目录提供机器可读 `deal.expiresAt` 时显示到期；未知/节假日 schedule 保持未知 |
| 独立 TUI | **0.16.0 已纳入 `commandcode-tui`** | — | 可用（只读、env Key、`--once`/交互/`--snapshot`） | 模拟 raw-TTY 测试通过；真实 OS PTY/ConPTY resize、DSH session/模型/go runtime 集成未做 |
| 跨协议 Vision 审计 | **0.16.0 已纳入审计与 Go 图片拒绝** | — | 能力/预算纯函数与前置拒绝可用 | 真实图片端到端与 Go CLI 图片路径未验收 |
| P2 截图 / 视频 / 无障碍 | **0.16.0 已纳入** | — | 证据/自动扫描可用；非运行时开关 | Android 真机截图+19.793s 录屏、Web 宿主 37.333s 走查视频（`assets/workspace-0.16-web-video/`）、真实宿主 reflow/文本间距、axe-core 4.14.1 五视图扫描（0 WCAG A/AA 违规；best-practice 建议已修）；真实读屏/onboarding 完成率/人工 WCAG 未覆盖 |

## Go 档位实验兼容（默认关闭原型已接真实目录与真实请求验收，完整矩阵仍缺）

- 这里说的是 Command Code 的 **Go 订阅档位**，与社区 Android 客户端 **dsh-go** 不是一回事。0.16.1 起概览/设置的档位选择器包含 Go；选择 Go 后同步走实验 `commandcode-go` 适配器并返回 70 个已验证 Go 模型，不生成官方 Provider API 路由（Go 在官方 API 上会返回 `403 upgrade_required`）。该档仍默认关闭，只对确认的 Go 账户显示同意区，须显式同意并受 kill switch 控制；0.15.0 及更早版本不支持 Go 档，请使用受支持的 `GOAT`、`Pro`、`Max` 路径。
- 已实现且可核对的是 `lib/go-compatibility.js` 与 20 项单测：基于官方 `command-code@1.100.3` 包静态核实，覆盖 `/v1/generate`、**NDJSON 而非 SSE**、`x-cli-surface` 等 CLI 头、`individual-go-v1` 等 Go 计划识别，以及默认关闭、未预勾选的显式同意、版本/请求头指纹变化需重确认、撤销和 kill switch。模块不联网、不保存密钥。
- **Post-0.15 main 状态**：`lib/go-provider.js` 适配器、`lib/go-runtime.js` 注册/注销生命周期、`lib/go-models.js` 与 `lib/index.js` 的 manage/kill switch/设置页同意 UI 已接线；官方匿名 `GET /provider/v1/models?view=client` 返回 144 个模型，按官方 CLI 1.100.3 Go 计划规则筛出 70 个 Go 模型并冻结，`models:()=>goProviderModels()` / `modelCatalogReady:true`；真实 Go 账户（`planId=individual-go-v1`）只读分类 `kind:'go', isGo:true`，经适配器 2 次最小 `/v1/generate`（reasoning/max-tokens 与 tool-call/ping）均 HTTP 200，验证真实 NDJSON 事件、usage、finish 与 StreamChunk。仍默认关闭/需要显式同意；未测纯文本 text-delta、取消/超时、401/403/429/quota 错误体、图片（显式 `UNSUPPORTED_CONTENT` fail-closed）、长输出/pause-turn、多轮 tool-result、真实宿主 retry-coordinator；70 模型快照绑定 `catalogVersion` 需人工随目录更新；旧 GOAT 账户判非 Go。形成的上游事实是：官方文档将 Go 限定在 Command Code 官方客户端，并说明 Go 不在 Provider API 内、第三方 harness 不在允许范围；该方向属于**非官方**实验，可能违反上游条款。
- 如果将来推进集成，约束是：默认关闭、需用户逐次明确同意、仅对确认的 Go 账户可见、独立于默认档位与默认路由、显式撤销与全局 kill switch、版本/请求头变化强制重确认，且不把用户同意说成上游授权。详见 [Go 兼容设计说明](design/go-compat.md)。

## 多账号（默认关闭的宿主集成原型，无 UI/无真实双账号验收）

- `lib/account-pool.js` 与 29 项单测已实现有序凭据引用、按模型资格与优先级固定路由、429/quota 冷却、401/403 未授权状态、显式恢复、重复请求选择保护、切换原因记录与安全序列化（不含密钥）。
- **默认关闭的宿主集成原型**：`lib/multi-account-host.js` 通过 `piAiProviders.register` 与 `llm.registerAdapter('commandcode-pool')` 接线，受 `multiAccountEnabled` 与 `/manage` `account-pool` 控制；没有账号池设置或 UI，**未开启时每个插件配置仍只有一个活动凭据引用（`targetApiKeyEnv`）**。原型限制与真实双账号验收缺口见 [多账号设计说明](design/multi-account.md)。
- 目标（未来）：账号池 UI、按账号隔离用量缓存/提醒状态/通知、多协议 profile 覆盖以及双真实账号 429/quota/AUTH 验收；不会仅靠现有 route 配置做透明切换。默认关闭时不启用该能力，运行时仍为单账号。

## ZDR（零数据保留，已接入 0.15.0）

- **已不是规划项**：0.15.0 新增 `zdrEnabled`（默认 `false`）与 `zdrModelExceptions`；「用量与提醒」页提供状态、全局开关和按模型例外编辑（每行 `模型=on` 或 `provider/模型=off`）；模型选择器在 ZDR 实际启用时显示 `ZDR` 徽标（带“ZDR 可能更贵，真实单价以 Studio 为准”）。
- 通过 DSH 0.4 的 `llm-pi-ai/request-headers` waterfall，仅对本插件生成 route 的每次推理请求加 `x-cmd-zdr: 1`，不发给无关 provider 或模型发现请求。模型能力没有明确目录声明时保持 `unknown`；**全局开关开启时按用户选择仍发送请求头**，界面只显示已开启，不声称模型支持 ZDR；显式 `off` 例外阻止发送。上游拒绝（包括 422）不会自动去掉请求头重试。DSH 0.3 未验证支持该扩展点。详见 [DETAIL](DETAIL.md)、[ZDR 设计说明](design/zdr.md) 与 [privacy](privacy.md)。

## 仍未实现（0.15.0 未交付；post-0.15 main 剩余）

- **成本/模型分析**：post-0.15 main 已实现 byDay/byTurn/byHour（byMinute 需 includeMinuteBuckets 接线）、范围 periods 与 CSV、events/unreportedCalls 与价格快照 freshness/deal expiresAt 条件解析；账户维度（事件无 serving-account）、真实请求延迟/TTFB、实际账单费用、价格快照后台自动重抓、节假日/特殊价格规则仍未实现。
- **价格快照自动过期检查**：post-0.15 main 已实现 freshness/14 天提示与纯函数刷新决策；后台自动重抓未接线，当前目录无 `deal.expiresAt`。
- **TUI**：post-0.15 main 已实现 `commandcode-tui`（只读、env Key、`--once`/交互/`--snapshot`，模拟 raw-TTY 测试通过）；真实 OS PTY/ConPTY resize 与 DSH session/模型/go runtime 宿主集成未做。
- **跨协议 Vision 审计**：post-0.15 main 已有三协议图片预算审计、Go 图片前置拒绝与内联图片 MIME/严格 base64 校验；真实图片端到端与 Go CLI 图片路径未验收。
- **P2 截图 / 视频 / 无障碍**：post-0.15 main 已归档 Android 真机截图/19.793s 录屏、真实宿主 reflow/文本间距与 axe-core 4.14.1 五视图扫描（0 WCAG A/AA 违规）；post-0.16 工作树归档 Web 宿主走查视频（`assets/workspace-0.16-web-video/`，`scripts/record-web-video.mjs`）并修掉 axe best-practice 建议（heading-order / aria-allowed-role）；真实读屏、onboarding 完成率与人工 WCAG 全扫描仍未做。
- **npm 正式分发**：0.16.0 已切换为 `@plocr/dsh-commandcode` 并通过 `NPM_TOKEN` 发布到 npm；无 scope 的 `dsh-commandcode` 仍属于 `code_tin` 的另一个项目，0.15.0 及更早仅通过 GitHub Release 发布。

## 实验特性的发布约束（如果将来引入）

- 实验功能必须命名清楚、**默认关闭**、单独启用并记录用户同意；不得影响未启用用户的默认路径；Go 这类方向还需要独立 kill switch 与版本变化重确认。
- 未完成 provider/运行时集成与真实账户验收的基础模块不会以“可用功能”对外描述或默认启用；不把单测通过写成端到端可用。
- 在实验期内功能可能变化或移除，不承诺与稳定功能相同的兼容性；变更会写入 [CHANGELOG](../CHANGELOG.md)，并在 [versioning](versioning.md) 的预发布规则下说明。
- 与上游条款冲突、缺少授权或无法安全隔离的方向不会发布。

相关文档：[roadmap](roadmap.md) · [版本策略](versioning.md) · [兼容性](compatibility.md) · [隐私](privacy.md) · [ZDR 设计](design/zdr.md) · [多账号设计](design/multi-account.md) · [Go 兼容设计](design/go-compat.md)
