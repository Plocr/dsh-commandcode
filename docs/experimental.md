# 实验特性说明 · Experimental features

**当前状态（0.15.0）**：本版**没有**可由用户开启的实验开关或已发布的实验运行时功能。与早期规划不同：**ZDR 已接入 0.15.0，成为默认关闭的正式功能**；**Go 档位实验兼容**与**多账号**只完成了可测试的基础模块，**尚未接入运行时**；其余方向仍未实现。正式功能见 [DETAIL](DETAIL.md)；计划见 [roadmap](roadmap.md)。

| 特性 | 状态（0.15.0） | 默认 | 运行时可用 | 备注 |
| --- | --- | --- | --- | --- |
| ZDR（零数据保留） | **已接入**（正式功能） | 关闭 | 是，依赖 DSH 0.4 请求头扩展点 | 全局开启后未知能力模型也按用户选择发头，能力仍标 `unknown`；422 不自动去头重试 |
| Go 档位实验兼容 | **基础模块已实现**（20 项单测通过）；provider 集成未完成 | 关闭 | 否；未注册 `commandcode-go` provider、未接入请求路径 | 非官方；如果将来接入，须默认关闭、显式同意、kill switch、重确认；可能违反上游条款 |
| 多账号 | **基础模块已实现**（29 项单测通过）；未接线 | — | 否；未接入 `llm-pi-ai` | 运行时仍是单账号；无账号池 UI |
| 成本分析（新维度/CSV 导出） | 未实现 | — | 否 | 仅保留现有会话 Token/估算成本只读汇总（按模型，7/30/90 天窗口） |
| 价格快照自动过期检查 | 未实现 | — | 否 | 仍使用带抓取日期的快照 |
| 独立 TUI | 未实现 | — | 否 | 当前为 DSH Web/Desktop 工作区与 dsh-go 原生面板 |
| 跨协议 Vision 审计 | 未实现 | — | 否 | — |
| P2 截图 / 视频 / 无障碍 | 未实现 | — | 否 | — |

## Go 档位实验兼容（基础模块已实现，provider 集成未完成）

- 这里说的是 Command Code 的 **Go 订阅档位**，与社区 Android 客户端 **dsh-go** 不是一回事。当前 `goat` / `pro` / `max` 之外不提供 Go 档位支持；0.15.0 中请使用受支持的 `GOAT`、`Pro`、`Max` 路径。
- 已实现且可核对的是 `lib/go-compatibility.js` 与 20 项单测：基于官方 `command-code@1.100.3` 包静态核实，覆盖 `/v1/generate`、**NDJSON 而非 SSE**、`x-cli-surface` 等 CLI 头、`individual-go-v1` 等 Go 计划识别，以及默认关闭、未预勾选的显式同意、版本/请求头指纹变化需重确认、撤销和 kill switch。模块不联网、不保存密钥。
- **未完成**：没有注册独立的 `commandcode-go` provider，也没有接入任何正常请求或付费套餐路径；真实 Go 账户的聊天、工具、推理、取消、长输出与额度验收均未执行。因此不能把 Go 兼容说成已交付的 DSH 能力。形成的上游事实是：官方文档将 Go 限定在 Command Code 官方客户端，并说明 Go 不在 Provider API 内、第三方 harness 不在允许范围；该方向属于**非官方**实验，可能违反上游条款。
- 如果将来推进集成，约束是：默认关闭、需用户逐次明确同意、仅对确认的 Go 账户可见、独立于默认档位与默认路由、显式撤销与全局 kill switch、版本/请求头变化强制重确认，且不把用户同意说成上游授权。详见 [Go 兼容设计说明](design/go-compat.md)。

## 多账号（基础模块已实现，未接线）

- `lib/account-pool.js` 与 29 项单测已实现有序凭据引用、按模型资格与优先级固定路由、429/quota 冷却、401/403 未授权状态、显式恢复、重复请求选择保护、切换原因记录与安全序列化（不含密钥）。
- **未接入**：运行时没有 import/调用该模块，未接入 `llm-pi-ai`，也没有账号池设置或 UI；每个插件配置仍只有一个活动凭据引用（`targetApiKeyEnv`），切换账号需替换 Key 或改引用名。原因与可选接线路径见 [多账号设计说明](design/multi-account.md)。
- 目标（未来）：多凭据引用与账号切换、按账号隔离用量缓存/提醒状态/通知，并在插件能接管请求尝试边界时处理 429/quota/401/403 的显式换号；不会仅靠现有 route 配置做透明切换。0.15.0 不提供该能力。

## ZDR（零数据保留，已接入 0.15.0）

- **已不是规划项**：0.15.0 新增 `zdrEnabled`（默认 `false`）与 `zdrModelExceptions`；「用量与提醒」页提供状态、全局开关和按模型例外编辑（每行 `模型=on` 或 `provider/模型=off`）；模型选择器在 ZDR 实际启用时显示 `ZDR` 徽标（带“ZDR 可能更贵，真实单价以 Studio 为准”）。
- 通过 DSH 0.4 的 `llm-pi-ai/request-headers` waterfall，仅对本插件生成 route 的每次推理请求加 `x-cmd-zdr: 1`，不发给无关 provider 或模型发现请求。模型能力没有明确目录声明时保持 `unknown`；**全局开关开启时按用户选择仍发送请求头**，界面只显示已开启，不声称模型支持 ZDR；显式 `off` 例外阻止发送。上游拒绝（包括 422）不会自动去掉请求头重试。DSH 0.3 未验证支持该扩展点。详见 [DETAIL](DETAIL.md)、[ZDR 设计说明](design/zdr.md) 与 [privacy](privacy.md)。

## 仍未实现（0.15.0 未交付）

- **成本分析新增维度**：按日期/账号/轮次的统计、耗时与失败/重试统计、CSV 导出均未实现。现有「会话用量」仍只提供按模型与 7/30/90 天窗口的只读 Token/估算成本汇总，不采集正文。
- **价格快照自动过期检查**。
- **TUI**：无独立终端界面；请使用 DSH Desktop/Web 工作区与 dsh-go 原生面板。
- **跨协议 Vision 审计**。
- **P2 截图 / 视频 / 无障碍**工作。
- **npm 正式分发**：当前 `dsh-commandcode` 在 npm 上是版本 0.3.0、维护者 `code_tin` 的另一个项目；`@plocr/dsh-commandcode` 为 404，`npm whoami` 为 ENEEDAUTH。0.15.0 已于 2026-12-28 通过 GitHub Release（`v0.15.0`）发布，但**没有发布 npm 包**：NPM_TOKEN 未配置，tag Release workflow（run `52198160587`）的 npm job 虽为 success 但实际跳过发布，无假发布；NPM_TOKEN、包名归属与 `@plocr` scope 权属仍阻塞。

## 实验特性的发布约束（如果将来引入）

- 实验功能必须命名清楚、**默认关闭**、单独启用并记录用户同意；不得影响未启用用户的默认路径；Go 这类方向还需要独立 kill switch 与版本变化重确认。
- 未完成 provider/运行时集成与真实账户验收的基础模块不会以“可用功能”对外描述或默认启用；不把单测通过写成端到端可用。
- 在实验期内功能可能变化或移除，不承诺与稳定功能相同的兼容性；变更会写入 [CHANGELOG](../CHANGELOG.md)，并在 [versioning](versioning.md) 的预发布规则下说明。
- 与上游条款冲突、缺少授权或无法安全隔离的方向不会发布。

相关文档：[roadmap](roadmap.md) · [版本策略](versioning.md) · [兼容性](compatibility.md) · [隐私](privacy.md) · [ZDR 设计](design/zdr.md) · [多账号设计](design/multi-account.md) · [Go 兼容设计](design/go-compat.md)
