# 文档索引 · Documentation

| 文档 | 内容 |
| --- | --- |
| [插件详情（English）](DETAIL.md) | 英文完整说明：功能、使用方式、内联「开始使用」清单、通知与隐私、多账户/Go 实验特性、ZDR、CI/验证范围、隐私、限制与设置项。 |
| [兼容性与验证范围](compatibility.md) | DSH 0.3/0.4、dsh-go 2.3.3/Android 17 的声明与实测矩阵；**0.18.1 当前版本**：1016 tests / 136 suites、`verify:client` 781,882 bytes、本机 DSH 0.4.1-alpha.1 隔离宿主 `verify:host` 74 项 + `--no-ui` 21 项通过；dsh-TUI 0.22.2 验收为 0.18.0 记录；历史版本验证记录保留，GitHub Actions/tag 发布结果以实际运行为准。 |
| [差异对照](COMPARE.md) | 三条差异化卖点（按套餐隔离多账户、三协议组合路由、dsh-go 原生面板）与两条诚实短板；竞品事实以公开 README 为准。 |
| [上游变更应急](upstream-emergency.md) | 上游 401/403/429、5xx、目录异常、Go 端点/条款变化时的止血、回退官方 Provider API 与 Go 快照核对流程。 |
| [隐私与数据流](privacy.md) | 出站目的地、ZDR 请求头、宿主更新对 npm 的间接访问、凭据处理、本地存储、用户控制项；无遥测；post-0.15 main 已补会话用量聚合/CSV/价格快照 freshness 与账户 429 正文有界配额识别（正文不落报告/日志）；未实现项见 roadmap。 |
| [FAQ](FAQ.md) | 官方身份、订阅档位、dsh-go 与 Go 档位的区别、Key 存储、浏览器授权、npm 实况、宿主更新、ZDR、数据口径。 |
| [故障排查](troubleshooting.md) | 凭据/授权、dsh-go #4015、原生表单无密码框、远程主机、npm 安装、宿主更新、ZDR、模型同步、长上下文、用量、更新检查。 |
| [实验特性](experimental.md) | ZDR 是默认关闭的正式功能；Go 档位实验兼容（70 模型快照、真实 `/v1/generate` 最小验收、显式同意/版本复审/kill switch）与多账户（按套餐分组、三协议组合路由、设置页账号池）仍是默认关闭的 opt-in 原型，未做双真实账号网关验收；记录其他未验证边界。 |
| [版本与兼容策略](versioning.md) | SemVer、预发布、DSH/dsh-go 兼容、宿主更新与扩展点、导出格式与状态文件、弃用与支持范围。 |
| [路线图](roadmap.md) | 0.18.1 当前补丁、0.18.0/0.17.0/0.16.0/0.15.0 历史范围与剩余计划；顶层 [ROADMAP](../ROADMAP.md) 为双语摘要。 |
| [可靠性矩阵](reliability.md) | 0.15 可靠性清单逐项状态、代码引用、本地测试与真实缺口。 |
| [设计：宿主插件管理更新](design/host-updates.md) | `lib/host-updates.js` 适配层 API、DSH `pluginManager` 契约、接入现状与 npm 发布后的真实宿主更新验证边界。 |
| [设计：多账号](design/multi-account.md) | `lib/account-pool.js`、`lib/multi-account-router.js` 与 `lib/multi-account-host.js`（默认关闭 opt-in 宿主集成）、`commandcode-pool` 组合 adapter、`/manage` 操作、按套餐分组与 Go 内部账号路由；双真实账号网关验收仍缺。 |
| [设计：Go 档位实验兼容](design/go-compat.md) | 官方 CLI 1.100.3 静态核实、守门/同意/kill switch、`/v1/generate` 与 NDJSON 纯函数、`commandcode-go` runtime/adapter 与设置页同意 UI；官方匿名目录端点筛出 70 个 Go 模型快照并接 `models`/`modelCatalogReady:true`；真实 Go 账户（`individual-go-v1`）2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call）均 HTTP 200；仍缺 text-delta/取消/错误体/图片/长输出/多轮等完整验收，非官方。 |
| [设计：ZDR](design/zdr.md) | 默认关闭的 ZDR 配置/请求头/UI/桥接/导出、全局开启时未知能力也按用户选择发头、422 不去头重试、客户端验证与剩余边界；0.17.0 起界面位于「设置 → 访问与隐私」。 |

### 0.18.1（当前版本）

- 见 [RELEASE_NOTES_0.18.1.md](../RELEASE_NOTES_0.18.1.md)、[CHANGELOG](../CHANGELOG.md)：修复多账户选中 Go 池账号时 Go 同意弹窗消失与 Go 复合路由无法注册；Go 门禁与 `commandcode-go` 凭据改用选中 Go 池账号，池用量刷新与同意启用后重新同步并激活；README 头部恢复 logo/徽章置顶。
- 离线 **1016 tests / 136 suites / 1016 pass**（定向 `management-host` 52 pass），`verify:client` 781,882 bytes（gzip 174,142），CSS 167,088 bytes（gzip 23,813）；DSH 0.4.1-alpha.1 隔离宿主 `verify:host` 74 项 + `--no-ui` 21 项通过；客户端 bundle 未改。

### 0.18.0（历史版本）

- 见 [RELEASE_NOTES_0.18.0.md](../RELEASE_NOTES_0.18.0.md)、[CHANGELOG](../CHANGELOG.md)：dsh-TUI profile `/settings`、`/commandcode`、`/model`；模型选择器套餐/峰谷标注；composer/完成轮 ≈ 成本估算；README 首屏三卖点和 package description 收口；新增 COMPARE / 上游应急 / 兼容证据表 / DSH prerelease canary。
- 离线 **1015 tests / 136 suites / 1015 pass**，`verify:client` 781,882 bytes（gzip 174,142），CSS 167,088 bytes（gzip 23,813）；DSH 0.4.1-alpha.1 隔离宿主 21 项 + 真实 Chrome UI 74 项；dsh-TUI 0.22.2 隔离实测通过。

### 0.17.0（历史）

- 见 [RELEASE_NOTES_0.17.0.md](../RELEASE_NOTES_0.17.0.md)、[CHANGELOG](../CHANGELOG.md) 与 [docs/design/ui-standard.md](design/ui-standard.md)：方正控件统一、概览内联「开始使用」清单、通知与提醒单卡、ZDR 移至「设置 → 访问与隐私」、官方统一辅助模型、多账户按套餐分组与三协议组合路由、候选模型发布状态过滤与 Go 同意门禁清理。
- 0.17.0 离线回归 **987 tests / 133 suites / 987 pass**，`verify:client` 774,320 bytes（gzip 172,296），CSS 167,088 bytes（gzip 23,813）；DSH **0.4.1-alpha.1** 隔离宿主 `verify:host -- --no-ui` **21 项**与完整真实 Chrome UI **74 项**通过。

### 0.16.0（历史）已纳入（以下原为 post-0.15 main 进展）

以下条目已随 0.16.0 的 npm 与 GitHub Release 发布进入发行包；原来的 0.15.0 发布包不包含它们。

- [Go provider 原型与运行时](design/go-provider.md)、[provider 集成调查](design/provider-integration.md)：适配器/生命周期/设置页显式同意与 kill switch、用量/账户与密钥变化触发的刷新已有测试；多账号宿主集成原型见下条；真实 Go 账户（`planId=individual-go-v1`）已通过只读分类；官方匿名目录端点返回 144 个模型中按 CLI 规则筛出 70 个 Go 模型并冻结为 `lib/go-models.js`，`modelCatalogReady:true` 已接线；经适配器 2 次真实 `/v1/generate`（reasoning/max-tokens 与 tool-call/ping）HTTP 200，NDJSON→StreamChunk、usage、finish 映射通过并核对 CLI headers。仍默认关闭/显式同意/kill switch；未测纯文本 text-delta、取消/超时、401/403/429/quota 错误体、图片（`UNSUPPORTED_CONTENT` fail-closed）、长输出/续跑、多轮 tool-result 回传、真实宿主 retry-coordinator；70 模型快照绑定 `catalogVersion`，需人工随上游更新。
- [跨协议 Vision / 图片预算审计](design/vision-audit.md)：确认 DSH 归一化附件与 pi-ai 图片预算契约；三协议 vision 能力测试、Go 图片输入提前显式拒绝（不取密钥/不联网）、内联图片 MIME/严格 base64 校验已补；真实图片端到端与 Go CLI 图片路径仍未验收。
- [诊断与探测隐私审计](design/diagnostic-privacy.md)：统一脱敏器覆盖精确/URL 编码密钥、Cookie 值、Bearer、常见令牌形态、URL 凭据/查询参数与私钥块；diagnostics、probe、桥接异常、宿主日志/同步诊断/session 用量错误与 readCatalog 失败均已接入并有测试；账户端点全 429 时最多读取 4 KiB 安全配额信号且不把正文带入报告/日志；`lib/tool-schema.js` 是**未接线**纯函数模块；真实上游 429/错误目视检查仍缺。
- [可靠性矩阵](reliability.md)：0.15 时点矩阵保留；post-0.15 main 已补诊断 `quota-exhausted` 独立分类（429 配额文案/402/403 配额/显式 QUOTA 码）与 `stream-corrupt` 流损坏分类（损坏的完整 SSE 帧，映射中文“流损坏”，截断流仍为 `stream-failed`，均不自动重发）；账户端点全 429/402 的 `rate-limited`/`quota-exhausted` `blocked` 归并、dsh-go 原生失败文案、密钥验证错误码与中英文提示已补并有测试；全 429 新增最多 4 KiB 响应正文安全识别配额信号（仅 code/message 私有布尔，正文不落报告/日志），仅当每个端点命中才 `quota-exhausted`，部分/混合失败不命名；`lib/tool-schema.js` 仅有未接线纯函数测试；REASONING_LIMIT、生产通用工具 schema 归一化与真实计费幂等仍未补或宿主侧不可验证。
- [独立终端用量看板（TUI）](design/tui.md)：`commandcode-tui` / `node lib/tui.js` 只读账户用量看板，支持环境变量取 Key、`--once`、交互 `r/q`/Ctrl-C、自动刷新、额度条与重置倒计时、`--snapshot` 离线回放；模拟 raw-TTY 交互测试已覆盖重读快照、退出与 raw mode/监听清理；未用真实 OS 伪终端验证 resize，不读取 DSH session/模型目录，也未嵌入宿主面板。
- [无障碍审计](design/accessibility.md)：基于 dom-accessibility-api 的 accessible name 审计覆盖 5 个管理视图与 4 步引导弹窗（零违规）；真实 DSH + 无头 Chrome 接入 **axe-core 4.14.1**，dark/light 各扫描 overview/models/account/settings/appearance 五视图，**WCAG A/AA 违规 0、serious/critical 0**；仍记录 6 条 best-practice 建议（8 节点：article role/heading-order）、color-contrast 270 incomplete/主题（背景重叠/伪元素等）；既有 145 样本/主题计算对比度 0 失败、键盘与 720/320px 重排/文本间距通过；真实读屏（VoiceOver/TalkBack/NVDA）、人工 WCAG 与 DSH 外壳/弹窗等范围仍未覆盖。
- [真实宿主视觉与对比度验证（post-0.15 main）](design/visual-verification.md)：隔离 profile + 真实 DSH 0.4.0-rc.1 + 无头 Chrome 在 dark/light 两主题各 65 项检查通过；每主题 145 个渲染对比度样本 0 失败、8 个可见插件控件 2px 焦点环、按钮宽度稳定；720px（≈200% 缩放）/320px 重排与 1440px WCAG 文本间距实测 overview 15、models 29 个控件均 0 越界/0 裁切/无页面横向滚动；axe-core 4.14.1 五视图 dark/light 扫描 WCAG A/AA 违规 0（仍有 6 条 best-practice/8 节点建议、color-contrast incomplete 已记录）；归档 16 张当前 main 多断点 PNG 与 10 份 JSON（1,636,592 bytes，非 v0.15.0 发布资产）；Web 宿主视频与真实读屏仍未做；Android 真机录屏/截图/复验见下一条。
- [Android 真机 0.15 复验（发布后补做）](design/android-verification.md)：vivo V2324A / Android 17 / dsh-go 2.3.3 导入已发布 0.15.0 tarball（SHA-256 与 Release 一致），重启后原生底栏、全部功能入口、精简用量面板、模型与档位面板、新手引导面板显示正常；空表单校验、Pro 档切换与同步/发布（105/105）、恢复 GOAT（86/86）已实测；随后用用户提供的真实 GOAT API Key 完成真机保存（已连接 GOAT）、保存后自动刷新真实账户用量、离开重开引导 0/2000 且仍已连接、强制重启后凭据与底栏真实百分比持久化；保存当次输入框未即时清空（仍显示 92/2000）作为观察记录；原始真实账户截图未归档（已删除，observations 仅保留脱敏摘要）。归档 10 张无 Key 截图、19.793 s 真机录屏 `android-native-panels-walkthrough.mp4`（8,408,062 bytes，H.264 720×1600，入口/用量/模型 GOAT/新手引导；不含档位切换，后续补录 Pro 曾出现瞬时不可用提示并停留 GOAT）与 observations.json；共 12 文件 / 20,499,235 bytes。浏览器授权回调、真实账单、Go 订阅/Go 账户与 Key 撤销/清除界面仍未真机验证；Pro 发布时曾短暂出现“没有响应”文本，未找到对应 ANR 日志，原因未确认。
- [客户端包体、懒加载与耗电审计](design/performance.md)：记录浏览器包/CSS 原始与 gzip 大小并固化回归预算（当前 655,289 bytes / gzip 148,855；CSS 146,317 bytes / gzip 20,934）、服务端专用模块不进浏览器包、已有可见性轮询/`unref`/reduced-motion 测试；未做 minify/代码分割、真实浏览器 TTI/INP/LCP 或设备耗电测量。
- [多账号凭据池与宿主集成原型](design/multi-account.md)：`lib/account-pool.js` + `lib/multi-account-router.js` + 新增 `lib/multi-account-host.js`（**默认关闭**）：`piAiProviders.register` 为账号注册内部路由、`llm.registerAdapter('commandcode-pool')` 注册组合 adapter；首包前 429/quota/AUTH 换号、失败 attempt usage 丢弃、输出后不重放、SERVER 不重试、缺失凭据零上游/不回落、源 profile 不修改、禁用/改名/目录变化对账与注册失败清理；接入 `/manage` `account-pool` actions 和 `multiAccountEnabled` 持久化。新增 9 项集成测试；相关测试 112 项通过。设置页账号池 UI（只写 API Key 保存）、Go 每账号独立 adapter；双真实账号网关换号未验收、组合路由只复制首选 route、内部路由可能出现在宿主目录、usage/probe 仍单 key。
- [成本与会话用量分析](design/cost-analytics.md)：byDay/byTurn/byHour 聚合（byMinute 由 includeMinuteBuckets 显式开启）、完整 CSV/面板明细、outcome/error/retry/streamSpan、价格快照 evidence/14 天提示、自定义 UTC 范围（按范围 end 日锚定 periods、范围模型/分支/会话/轮次与 events/unreportedCalls，CSV 新增 events/unreportedCalls/hour/minute/windowFrom/windowTo 列）；范围日期/小时/分钟行与 host periods 计数已改为按窗口自身样本判定 costKind。仍缺：lib/index.js 未传 includeMinuteBuckets（分钟行需 opt-in 接线）、账户维度（事件无 serving-account）、真实请求延迟/TTFB（仅流记录跨度）、实际账单费用、过期快照后台自动重抓。
- [模型显示与价格快照](design/model-display.md)：自定义显示名（含 Free 后缀保留与可清空）、结构化折扣/所需档位标签、峰谷时段倒计时、14 天价格快照过期提示/检测；仅在目录提供机器可读 `deal.expiresAt` 时显示到期并到期隐藏；新增 `dealStateAt`/`pricingRefreshDecision` 纯函数（14 天、in-flight、6h 冷却）；修复未知/节假日 schedule 被误判为 off-peak 的问题（保持 peakKnown:false/基础价）。仍缺：自动后台刷新未接线（仅决策纯函数）、当前目录无 deal expiresAt、节假日/特殊规则未支持。

仓库级文件：[README](../README.md) · [English README](../README.en.md) · [CHANGELOG](../CHANGELOG.md) · [0.17.0 发行说明](../RELEASE_NOTES_0.17.0.md) · [0.16.0 历史发行说明](../RELEASE_NOTES_0.16.0.md) · [0.15.0 历史发行说明](../RELEASE_NOTES_0.15.0.md) · [贡献指南](../CONTRIBUTING.md) · [安全策略](../SECURITY.md) · [许可证](../LICENSE)
