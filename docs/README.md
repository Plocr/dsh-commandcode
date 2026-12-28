# 文档索引 · Documentation

| 文档 | 内容 |
| --- | --- |
| [插件详情（English）](DETAIL.md) | 英文完整说明：功能、使用方式、0.15 的 dsh-go 精简用量面板与「模型与档位」、宿主插件管理更新（npm）、ZDR、CI/文档范围、隐私、限制、设置项。 |
| [兼容性与验证范围](compatibility.md) | DSH 0.3/0.4、dsh-go 2.3.3/Android 17、Windows/Ubuntu/Android 的声明与实测矩阵；0.15.0 已于 2026-12-28 发布（GitHub Release `v0.15.0`，npm 未发布）；main CI 8/8、tag Release workflow 10/10 job success（npm job 实际跳过）；本地最终 tarball 隔离宿主已通过（0.4.0-rc.1 58 项；0.3.0-rc.2/0.4.0-rc.1 `--no-ui` 各 21 项）；真实 Desktop 会话与 Android 真机 0.15 复验待验证；npm 与宿主更新的边界。 |
| [隐私与数据流](privacy.md) | 出站目的地、ZDR 请求头、宿主更新对 npm 的间接访问、凭据处理、本地存储、用户控制项；无遥测；成本分析新维度/CSV 未实现。 |
| [FAQ](FAQ.md) | 官方身份、订阅档位、dsh-go 与 Go 档位的区别、Key 存储、浏览器授权、npm 实况、宿主更新、ZDR、数据口径。 |
| [故障排查](troubleshooting.md) | 凭据/授权、dsh-go #4015、原生表单无密码框、远程主机、npm 安装、宿主更新、ZDR、模型同步、长上下文、用量、更新检查。 |
| [实验特性](experimental.md) | ZDR 已接入（默认关闭）；Go 档位实验兼容与多账号“基础模块已实现、未接线”；成本分析新维度/CSV、价格快照过期、TUI、Vision 审计、P2 等未实现项。 |
| [版本与兼容策略](versioning.md) | SemVer、预发布、DSH/dsh-go 兼容、宿主更新与扩展点、导出格式与状态文件、弃用与支持范围。 |
| [路线图](roadmap.md) | 0.15.0 已落地范围、未接线基础模块、后续计划；顶层 [ROADMAP](../ROADMAP.md) 为双语摘要。 |
| [可靠性矩阵](reliability.md) | 0.15 可靠性清单逐项状态、代码引用、本地测试与真实缺口。 |
| [设计：宿主插件管理更新](design/host-updates.md) | `lib/host-updates.js` 适配层 API、DSH `pluginManager` 契约、接入现状与 npm/认证缺口。 |
| [设计：多账号](design/multi-account.md) | `lib/account-pool.js` 已实现模块、未接入 `llm-pi-ai` 的原因与接线方案。 |
| [设计：Go 档位实验兼容](design/go-compat.md) | 官方 CLI 1.100.3 静态核实、守门/同意/kill switch、`/v1/generate` 与 NDJSON 纯函数；`commandcode-go` provider 集成未完成。 |
| [设计：ZDR](design/zdr.md) | 0.15 已接入的 ZDR 配置/请求头/UI/桥接/导出、全局开启时未知能力也按用户选择发头、422 不去头重试与剩余边界。 |

### Post-0.15 main 进展（未进入 v0.15.0 发布）

以下说明记录 0.15.0 之后在 `main` 上继续推进的工作，**不代表 0.15.0 Release 已包含这些改动**：

- [Go provider 原型与运行时](design/go-provider.md)、[provider 集成调查](design/provider-integration.md)：适配器/生命周期/设置页显式同意与 kill switch 已有假流与 DOM 测试；用量/账户与密钥保存/清除会触发运行时刷新，密钥缺失时注销路由且不撤销同意；仍没有经验证的 Go 模型目录、没有真实 Go 账户验收，设置页启用按钮仍被目录门禁禁用。
- [跨协议 Vision / 图片预算审计](design/vision-audit.md)：确认 DSH 归一化附件与 pi-ai 图片预算契约；三协议 vision 能力测试、Go 图片输入提前显式拒绝（不取密钥/不联网）、内联图片 MIME/严格 base64 校验已补；真实图片端到端与 Go CLI 图片路径仍未验收。
- [诊断与探测隐私审计](design/diagnostic-privacy.md)：统一脱敏器覆盖精确/URL 编码密钥、Cookie 值、Bearer、常见令牌形态、URL 凭据/查询参数与私钥块；diagnostics、probe、桥接异常、宿主日志/同步诊断/session 用量错误与 readCatalog 失败均已接入并有测试；真实上游错误目视检查仍缺。
- [可靠性矩阵](reliability.md)：0.15 时点矩阵保留；post-0.15 main 已补诊断 `quota-exhausted` 独立分类（429 配额文案/402/403 配额/显式 QUOTA 码）与 `stream-corrupt` 流损坏分类（损坏的完整 SSE 帧，映射中文“流损坏”，截断流仍为 `stream-failed`，均不自动重发），并补中文映射与诊断/DOM/可靠性测试；账户端点全 429/402 的 `rate-limited`/`quota-exhausted` `blocked` 归并、dsh-go 原生失败文案、密钥验证错误码与中英文提示已补并有测试；REASONING_LIMIT、通用工具 schema 归一化仍未补。
- [独立终端用量看板（TUI）](design/tui.md)：`commandcode-tui` / `node lib/tui.js` 只读账户用量看板，支持环境变量取 Key、`--once`、交互 `r/q`/Ctrl-C、自动刷新、额度条与重置倒计时、`--snapshot` 离线回放；模拟 raw-TTY 交互测试已覆盖重读快照、退出与 raw mode/监听清理；未用真实 OS 伪终端验证 resize，不读取 DSH session/模型目录，也未嵌入宿主面板。
- [无障碍审计](design/accessibility.md)：基于 dom-accessibility-api 的 accessible name 审计覆盖 5 个管理视图与 4 步引导弹窗（当前零违规），并固化主要控件 `:focus-visible` 与 reduced-motion CSS 断言；对比度、真实读屏、缩放重排与完整 WCAG 扫描仍缺。
- [真实宿主视觉与对比度验证（post-0.15 main）](design/visual-verification.md)：隔离 profile + 真实 DSH 0.4.0-rc.1 + 无头 Chrome 在 dark/light 两主题各 63 项检查通过；每主题 145 个渲染对比度样本 0 失败、8 个可见插件控件 2px 焦点环、按钮宽度稳定；新增 720px（≈200% 缩放）/320px 重排与 1440px WCAG 文本间距实测，overview 15、models 29 个控件均 0 越界/0 裁切/无页面横向滚动；归档 16 张当前 main 多断点 PNG 与 8 份 JSON（931,358 bytes，非 v0.15.0 发布资产）；Web 宿主视频、真实读屏/axe-core 全扫描仍未做；Android 真机录屏/截图/复验见下一条。
- [Android 真机 0.15 复验（发布后补做）](design/android-verification.md)：vivo V2324A / Android 17 / dsh-go 2.3.3 导入已发布 0.15.0 tarball（SHA-256 与 Release 一致），重启后原生底栏、全部功能入口、精简用量面板、模型与档位面板、新手引导面板显示正常；空表单校验、Pro 档切换与同步/发布（105/105）、恢复 GOAT（86/86）已实测；归档 10 张真机截图、19.793 s 真机录屏 `android-native-panels-walkthrough.mp4`（8,408,062 bytes，H.264 720×1600，入口/用量/模型 GOAT/新手引导；不含档位切换，后续补录 Pro 曾出现瞬时不可用提示并停留 GOAT）与 observations.json；共 12 文件 / 20,498,052 bytes。未输入真实 API Key，真实账户用量、保存后刷新与授权路径未在真机验证；Pro 发布时曾短暂出现“没有响应”文本，未找到对应 ANR 日志，原因未确认。
- [客户端包体、懒加载与耗电审计](design/performance.md)：记录浏览器包/CSS 原始与 gzip 大小并固化回归预算（当前 648,104 bytes / gzip 147,191；CSS 146,317 bytes / gzip 20,934）、服务端专用模块不进浏览器包、已有可见性轮询/`unref`/reduced-motion 测试；未做 minify/代码分割、真实浏览器 TTI/INP/LCP 或设备耗电测量。
- [多账号凭据池与复合适配器原型](design/multi-account.md)：`lib/account-pool.js` 纯池逻辑 + `lib/multi-account-router.js` 隔离组合流式路由器；9 项假流测试覆盖专用模型路由、首包前 429/quota/AUTH 换号、已输出后不重放、SERVER 不误判、显式 reset、凭据缺失不回落和并发 key 冻结；仍未注册 host adapter、无 UI、无真实网关验收。
- [成本与会话用量分析](design/cost-analytics.md)：byDay/byTurn 聚合、完整 CSV 导出、终态成功/失败/中断/未知计数、失败码/HTTP 状态、重试计划/开始、重试等待、流记录跨度、面板/CSV 的价格快照抓取时间与 14 天新鲜度提示、自定义 UTC 日期范围汇总/范围模型与分支明细/范围 CSV（含范围模型/类型/会话/轮次、分支按时事件/unreportedCalls 与结果/失败/重试/流跨度，CSV 新增 events/unreportedCalls 列；仅事件/未上报日计入天数）已实现；账户、真实请求延迟/TTFB、实际账单费用、小时级粒度与过期快照后台自动重抓仍缺。
- [模型显示与价格快照](design/model-display.md)：自定义显示名（含 Free 后缀保留与可清空）、结构化折扣/所需档位标签、峰谷时段倒计时、14 天价格快照过期提示与过期检测已实现；折扣绝对期限（目录未提供时间戳）与过期快照后台自动重抓仍缺。

仓库级文件：[README](../README.md) · [English README](../README.en.md) · [CHANGELOG](../CHANGELOG.md) · [0.15.0 发行说明](../RELEASE_NOTES_0.15.0.md) · [贡献指南](../CONTRIBUTING.md) · [安全策略](../SECURITY.md) · [许可证](../LICENSE)
