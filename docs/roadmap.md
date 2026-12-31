# 路线图 · Roadmap

> 这是方向性文档，不是交付承诺；除已列入当前版本的范围外，不提供日期或 ETA。状态以代码、[CHANGELOG](../CHANGELOG.md) 与 [0.18.1 发行说明](../RELEASE_NOTES_0.18.1.md) 为准。

## 0.18.1（当前补丁）

0.18.1 修复多账户在主账号非 Go（GOAT / Pro / Max）、池中选中 Go 账号时 Go 同意弹窗消失与 Go 复合路由注册失败的问题。Go 兼容门禁与 `commandcode-go` 凭据改用选中的 Go 池账号；池用量刷新后触发运行态刷新；同意启用后 Web 管理路径与 dsh-go 原生路径都先等待池同步完成，再激活多账户路由；README 恢复 logo / 徽章置顶与末尾换行。离线 **1016 tests / 136 suites / 1016 pass**（定向 `management-host` 52 pass），`verify:client` 781,882 bytes（gzip 174,142）；DSH 0.4.1-alpha.1 隔离 `verify:host` 74 项 + `--no-ui` 21 项通过；dsh-TUI 0.22.2 验收为 0.18.0 记录（客户端 bundle 未改）。

- [x] **Go 池账号同意门禁** — 选中 Go 池账号驱动同意判断、路由注册、凭据解析与刷新；`go-compat enable` / `nativeEnableGo` 重新同步并激活。
- [x] **README 与文档** — 顶部顺序恢复；0.18.1 版本、发行说明、徽章与当前版本文档同步。
- [x] **验证** — 定向 52 pass、全量 1016/136、`verify:client`、`verify:host` 74 项 + `--no-ui` 21 项、`verify:dollar -- --allow-drift` 通过。

## 0.18.0（历史版本）

0.18.0 新增 dsh-TUI profile 可选集成（`/settings` 写 API Key、`/commandcode` 当前账号用量、`/model` 选择已发布路由）、模型选择器套餐/峰谷标注与 composer/完成轮 ≈ 成本估算；README 首屏收窄为三卖点、安装命令与截图，新增差异对照、上游应急、兼容证据表和每日 DSH prerelease canary。离线 **1015 tests / 136 suites / 1015 pass**，`verify:client` 781,882 bytes（gzip 174,142），DSH 0.4.1-alpha.1 隔离 `verify:host` 74 项 + `--no-ui` 21 项通过；dsh-TUI 0.22.2 实测 `/settings`、`/commandcode`、`/model` 通过（需 exact-version exemption）。

- [x] **dsh-TUI** — `/settings` → Command Code secret key 页面、`/commandcode` 用量面板、`/model` 选发布路由；普通 profile no-op。
- [x] **标注与成本** — picker 套餐/峰谷、composer/完成轮 ≈ 估算、宿主定价覆盖 Go/pool。
- [x] **定位与预警** — README 首屏、COMPARE、上游应急、兼容矩阵、canary 工作流、ROADMAP 真实验收缺口（不具备条件项明确标注）与 good-first issues。
- [x] **发布后验证** — `v0.18.0` tag Release workflow [run `53012383875`](https://github.com/Plocr/dsh-commandcode/actions/runs/53012383875) 14/14 job success，main CI [run `53012353706`](https://github.com/Plocr/dsh-commandcode/actions/runs/53012353706) 12/12 job success，npm 已发布 0.18.0；真实 Android 设备、读屏、双真实账号网关换号仍不具备条件（需真实设备/账号）。

## 0.17.0（历史版本）

0.17.0 统一方正设计语言、把「开始使用」改为概览内联清单、合并通知与提醒并把 ZDR 移到「设置 → 访问与隐私」、接入 DSH 官方统一辅助模型，并收口多账户按套餐分组与三协议组合路由。发布前修复了候选模型只取已发布/实际可服务模型、Go 多账户真实同意门禁与撤销清理、旧宿主「开始使用」兼容，以及通知按钮、ZDR 校验和 StrictMode 细节。离线 **987 tests / 133 suites / 987 pass**，`verify:client` 774,320 bytes（gzip 172,296），本机 DSH 0.4.1-alpha.1 隔离宿主 21 项 + 真实 Chrome UI 74 项通过。**v0.17.0 已发布**（2026-12-31，GitHub Release 资产 `plocr-dsh-commandcode-0.17.0.tgz` 2,705,220 bytes；tag Release workflow [run `52887029705`](https://github.com/Plocr/dsh-commandcode/actions/runs/52887029705) 14/14 job success，10 个 verify 矩阵 job 在 ubuntu / windows × 五个 DSH 规格上运行 `verify:host --no-ui`）。

- [x] **界面与接入** — 方正控件、图标与全局小字清理；概览内联清单连接/发布/选默认模型；通知与提醒单卡；ZDR 与模型例外移至设置页。
- [x] **宿主与路由** — 官方 `auxiliary-model`、官方供应商行可见且内部账号路由隐藏、多账户按套餐分组/三协议组合路由、模型倍率/mini 估算、候选模型发布状态过滤、Go `guard.canUse` 撤销清理。
- [x] **CI 与 Release** — `v0.17.0` tag Release workflow run `52887029705` 14/14 job success；GitHub Release `v0.17.0` 已发布（2026-12-31）。npm job 以实际运行 / npm 页面为准，本文不代写发布结论。
- [ ] **真实验收缺口** — Android 真机 0.17.0、真实读屏（NVDA / VoiceOver / TalkBack）、双真实账号网关换号等仍**不具备条件（需真实设备 / 真实账号；未在本机验证）**，见下表；继续验证 Go 完整错误/取消/多模态矩阵、真实账单与逐版本设备复验。

## 0.17.0 · 真实验收缺口（未做 / 不具备条件）

> 原则：有历史证据的写历史证据；当前版本未做的明确写未做，不伪造完成。下列三项在 0.17.0 均**未在本机验证**；0.15.0 的 Android 真机记录不自动延续到 0.17.0。

| 方向 | 0.17.0 现状 | 已有历史 / 自动证据 | 需要什么证据（补完条件） | 下一步 |
| --- | --- | --- | --- | --- |
| **Android 真机（dsh-go 原生）** | **不具备条件（需真实设备；未在本机验证）** | [Android 真机复验（0.15.0 发布后补做）](design/android-verification.md)：vivo V2324A / Android 17 / dsh-go 2.3.3，0.15.0 最终 tarball（SHA-256 与 Release 一致）导入、重启后底栏、原生入口、精简用量面板、模型与档位、新手引导；空表单校验、Pro 档切换与发布、恢复 GOAT；真实 GOAT Key 保存 / 刷新 / 重启持久化。另有 dsh-go 官方检查器 / 测试宿主通过（CI `plugin-kit-check`），**不是真机** | 0.17.0 tarball SHA-256 与 Release 一致；设备型号 / Android 版本 / dsh-go 版本；导入与重启后底栏、三块原生面板、真实 Key 保存 / 刷新 / 持久化的脱敏截图或录屏；Go 同意 / 撤销与档位切换的真机行为；卸载重装与已知上游问题的复验。浏览器授权、真实账单、Go 订阅 / Key 撤销界面仍未在真机验证 | 有设备时按 [Android 真机复验](design/android-verification.md) 的清单复验 0.17.0，结果写入同文档新版本小节；未完成前不得写「0.17.0 真机通过」 |
| **读屏（NVDA / VoiceOver；Android 侧 TalkBack）** | **不具备条件（需真实读屏环境 / 设备；未在本机验证）** | 自动检查已有：[无障碍审计](design/accessibility.md)（accessible name 审计、键盘 / 焦点 / 对比度等）与 axe-core 4.14.1 五视图 dark/light 扫描（0 WCAG A/AA 违规，仍有 best-practice 建议与 `color-contrast` incomplete）；**自动扫描不等于真实读屏** | 读屏软件与版本（NVDA / VoiceOver / TalkBack）、OS / DSH / dsh-go 版本；逐视图手动走查路径（引导、设置、模型、多账户、通知、访问与隐私）的观察记录、发现的问题与修复记录（脱敏截图 / 录屏）；人工 WCAG 抽检结论 | 先准备可用的 NVDA（Windows）/ VoiceOver（macOS / iOS）/ TalkBack（Android）环境，按视图列问题清单再修复；不得用 axe 结果替代读屏验收 |
| **双真实账号网关换号（多账户自动切换）** | **不具备条件（需两个真实账号；未在本机验证）** | 模拟 / 假上游测试：`tests/account-pool.test.mjs`（29 项）、`tests/multi-account-router.test.mjs`、`tests/multi-account-host.test.mjs`（含 `/manage` 接线）覆盖首包前 429/quota/AUTH 换号、已输出不重放、非账号失败不重试 / 不换号、凭据缺失零上游等；Go 撤销 / kill switch 时清理多账户 Go 内部与组合路由在 `tests/management-host.test.mjs` 有集成断言；按套餐分组的 `getAccountSource` 过滤只在当前组注册账号（[多账号设计](design/multi-account.md)）。**未用两条真实凭据验收** | 两个真实同套餐账号（如 GOAT/Pro/Max 同组；Go 组需两个真实 Go 账号）与一个不同套餐的对照账号；真实 429 / 额度 / AUTH 触发与换号记录（脱敏，不含 Key / 账户名）、换号仅发生在同套餐组且仅在输出前；输出后不重放；跨套餐只允许主动切换；组合路由 / 内部路由清理；真实用量与账单核对 | 具备账号后按 [多账号设计](design/multi-account.md) 的验收项执行并归档脱敏记录；在此之前多账户仍写「默认关闭实验特性，未做双真实账号网关验收」 |

其他仍待验证边界（不属于上表三项）：Go 402/403 `upgrade_required` / 429 quota 错误体、真实宿主 retry-coordinator 与 pause-turn 续跑；真实账单与真实 Desktop 会话；逐版本 DSH 复验。详见 [compatibility](compatibility.md)、[experimental](experimental.md) 与 [路线图顶层](../ROADMAP.md)。

## 0.16.0（历史版本：已落地范围）

0.16.0 将包名切到 `@plocr/dsh-commandcode` 并发布到 npm（`latest`，带 provenance），同时纳入此前 post-0.15 main 的 Go provider、多账号、成本/模型分析、TUI、隐私可靠性与无障碍验证成果。main CI [run `52342138752`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138752) **8/8 job success**；tag Release workflow [run `52342138476`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138476) **10/10 job success**。离线 **900 tests / 127 suites / 900 pass**，`verify:client` 通过（655,289 bytes），本地 packed `verify:host --packed --no-ui` **21 项通过**；真实 Go 账户 2 次最小 `/v1/generate` HTTP 200；真实 DSH + Chrome axe-core 五视图 dark/light 扫描 0 WCAG A/AA 违规；干净 npm 安装、GitHub 附件与 npm tarball SHA-256 一致（2,245,929 bytes / `b85e2f8d…7029`）、临时 DSH profile `dsh plugin add`/`--dump-config` 成功。详见 [compatibility](compatibility.md) 与 [RELEASE_NOTES_0.16.0.md](../RELEASE_NOTES_0.16.0.md)。

- [x] **scoped npm 分发** — `@plocr/dsh-commandcode@0.16.0`、`publishConfig.access: "public"`、scoped `cordis.patch.yml` 行名、tarball 校验适配。
- [x] **Go provider（默认关闭）** — 70 模型快照、`models`/`modelCatalogReady:true`、runtime/adapter/同意/kill switch；真实 Go 账户 reasoning/max-tokens 与 tool-call 两次最小请求 HTTP 200；完整错误/取消/图片/长输出/多轮验收仍缺。
- [x] **多账号 opt-in 宿主原型（默认关闭）** — `commandcode-pool` 组合 adapter、首包前 429/quota/AUTH 换号、usage 丢弃、输出后不重放、SERVER 不重试、缺失凭据零上游、`/manage` account-pool actions；无 UI、单协议、未用双真实账号验收。
- [x] **成本/模型分析、可靠性与隐私** — byDay/byTurn/byHour、byMinute opt-in、范围/CSV/失败重试/未上报调用、价格证据/freshness/条件性 `deal.expiresAt`、`pricingRefreshDecision` 纯函数、全 429 端点 4 KiB 配额识别与诊断脱敏；`lib/tool-schema.js` 仍未接线；`byMinute` 主入口接线与后台重抓仍缺。
- [x] **TUI / Vision / 无障碍验证** — `commandcode-tui`、Go 图片 fail-closed、axe-core 4.14.1 五视图扫描与 26 个视觉证据文件；真实读屏/人工 WCAG/Web 宿主视频/onboarding 完成率/dsh-market 更新未做。

> 以下 0.15.0 表格为历史记录；其中 npm 未发布只指 0.15.0 当时状态。

## 0.15.0（历史版本：已落地范围）

0.15.0 把 dsh-go 原生用量/档位操作做精简，并补上分发、更新、ZDR 与信任文档。**0.15.0 已于 2026-12-28 发布**（GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)）；本地最终 tarball 隔离宿主验证已通过，GitHub Actions 的 main CI 与 tag Release workflow 均全绿；**真实 Desktop 会话 0.15 复验仍未做（待验证）**；**Android 真机 0.15 复验已在发布后补做**（vivo V2324A / Android 17 / dsh-go 2.3.3；后续使用用户提供的真实 GOAT Key 验证保存、保存后刷新、真实账户用量与重启持久化；浏览器授权/真实账单/Go 订阅/Key 撤销仍未覆盖，见 [Android 真机复验](design/android-verification.md)），不沿用 0.14 的通过结论（见 [compatibility](compatibility.md)）。

- [x] **dsh-go 精简用量面板**（已落地）：`cc-usage-panel` 一行 3 个额度百分比 +「额度明细 · 积分」3 行 + 本期调用/Token/成本 3 块指标 + 单行页脚，只保留「模型与档位」「刷新用量」两个动作；`cc-usage-panel` 增加 `plugin` placement（插件详情、对话页签、全部功能）。
- [x] **dsh-go 原生「模型与档位」面板 `cc-models`**（已落地）：GOAT / Pro / Max 切换、已选/已发布计数、自动同步状态、「同步 / 发布模型」、「打开模型页」；切档保存 `plan`，发布调用既有同步流程，失败不改当前对话模型。
- [x] **dsh-go 入口与引导更新**（已落地）：`cc-guide` 仅保留在「全部功能」，四步指向「模型与档位」「同步 / 发布模型」「打开模型页」；首个表单项仍直接保存 API Key（write-only、保存后清空）。
- [x] **宿主插件管理更新**（已落地）：设置页「宿主插件管理更新」向 DSH `pluginManager` 查询 npm 可更新版本、选择版本并一键更新，失败与回滚（`restore`/`restored`）以摘要展示；仅支持**可写的 npm Registry 安装**，GitHub/tgz/本地包明确显示不是 npm Registry 安装；GitHub Releases 只读检查保留为后备，仍不自动下载/覆盖/重启。
- [x] **ZDR（零数据保留）接入**（已落地，默认关闭）：`zdrEnabled`（默认 `false`）/`zdrModelExceptions`；DSH 0.4 `llm-pi-ai/request-headers` 仅对本插件生成 route 的推理请求加 `x-cmd-zdr: 1`（不发给无关 provider 或模型发现）；**全局开启时未知能力模型也按用户选择发头，capability 仍为 `unknown`**；显式 `off` 不发；上游拒绝（含 422）不自动去头重试；用量与提醒页有状态/开关/例外编辑，模型选择器有 ZDR 徽标；桥接 `/describe` 暴露 `zdr`；便携配置导出/导入包含 ZDR 字段。
- [x] **CI 与发布流水线（已实际运行并全绿）**：`ubuntu-latest` / `windows-latest` × DSH `0.3.0-rc.2`、`0.4.0-rc.1`、`latest-0.4.x` + Node 20 + package 的测试/构建/宿主 smoke/dsh-go 检查器/打包安装 smoke；dollar 步骤使用 `npm run verify:dollar -- --allow-drift`（实时目录漂移 warning 不阻断，快照超 14 天仍失败；本地 strict `verify:dollar` 通过）；tag 流水线做校验 tag 与包版本、SHA-256、上传 `.tgz` 与校验文件并创建 GitHub Release；仅配置 `NPM_TOKEN` 时尝试 npm 发布，否则明确跳过并记录。**main CI [run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355) 全部 8 个 job success；tag Release workflow [run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587) 全部 10 个 job success（npm job 虽 success 但实际跳过发布，日志确认 NPM_TOKEN 未配置、无假发布）。**
- [x] **0.15.0 发布（GitHub Release）**：2026-12-28 发布（`publishedAt` 2026-12-28T00:58:16Z，非 draft / prerelease）；tag `v0.15.0` 指向 commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同；资产 `dsh-commandcode-0.15.0.tgz`（1,344,325 bytes，SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`）、`dsh-commandcode-0.15.0.tgz.sha256`、`SHA256SUMS`。**0.15.0 目前只在 GitHub Release 分发，npm 未发布。**
- [x] **本地最终包验证（隔离宿主与官方检查）**：离线 **796 tests / 114 suites / 796 pass**；DSH 0.4.0-rc.1 `node scripts/verify-host.mjs --packed --keep` **58 项通过**；DSH 0.3.0-rc.2 与 0.4.0-rc.1 `--packed --no-ui` 各 **21 项通过**；dsh-go 官方检查器中英文各 **10 views / 0 fatal / 4 原生贡献**，试验宿主动作通过。本地隔离宿主验证不是真实 Desktop 会话或真机；Actions runner 结果另见上条。
- [x] **公开信任与设计文档**：英文 `DETAIL`、兼容矩阵、隐私数据流、FAQ、故障排查、实验特性、版本策略、路线图、CONTRIBUTING、SECURITY、issue/PR 模板；新增 `docs/design/{host-updates,multi-account,go-compat,zdr}.md` 与 [reliability](reliability.md)。

## 0.15.0 发布包未交付的实验/基础项（post-0.15 main 阶段性记录）

> 下表是 0.15→0.16 期间的阶段性快照（其中「无 UI」「仅首选协议」「usage/probe 仍单 key」等为当时状态）；0.17.0 现状以本页上方「0.17.0 · 真实验收缺口」与 [experimental](experimental.md) 为准。

| 方向 | 当时状态 | 说明 |
| --- | --- | --- |
| 多账号 | **宿主集成原型完成，默认关闭；无 UI/双账号真实验收** | `lib/account-pool.js` 纯池 + `lib/multi-account-router.js` 隔离组合流 + 新增 `lib/multi-account-host.js` 默认关闭 opt-in 宿主接线（`piAiProviders` 内部账号路由、`commandcode-pool` 组合 adapter、首包前 429/quota/AUTH 换号、失败 usage 丢弃、输出后不重放、SERVER 不重试、凭据缺失零上游、对账清理、`/manage` account-pool actions 与持久化）；新增 9 项集成测试，相关 112 项通过。仍无账号池 UI、仅复制首选协议 profile、内部路由会出现在宿主目录、usage/probe 仍单 key、真实双账号网关 429/quota/AUTH 未验收。详见 [design/multi-account](design/multi-account.md)。 |
| Go 档位实验兼容 | **70 模型真实目录 + runtime/adapter/UI 接线 + 2 次真实 `/v1/generate` 验收（完整矩阵仍缺）** | `lib/go-compatibility.js`（静态核实 `/v1/generate`、NDJSON 非 SSE、`x-cli-surface`、`individual-go-v1`）+ `lib/go-provider.js` adapter + `lib/go-runtime.js` 注册注销生命周期 + `lib/go-models.js`（官方匿名 `/provider/v1/models?view=client` 144 模型按 CLI 规则筛出 70 Go 模型冻结快照）+ `lib/index.js` `models`/`modelCatalogReady:true`/manage/kill switch/设置页同意 UI 已接。真实 Go 账户（`individual-go-v1`）只读分类与 2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call/ping）HTTP 200，验证真实 NDJSON、usage、finish、StreamChunk 与 CLI headers。仍默认关闭/需显式同意；2026-12-29 已用真实 Go 账户补测纯文本 text-delta、长输出（104 个 delta / 396 out tokens）、多轮 tool-result 回传、调用方取消（ABORTED）、坏 key 401（AUTH）、图片 fail-closed（0 fetch）与 1ms 超时（TIMEOUT）；仍未实测 402/403 `upgrade_required`/429/quota 错误体、真实宿主 retry-coordinator 演练与 pause-turn 续跑；70 模型快照需人工随 `catalogVersion` 更新。旧 GOAT 账户判非 Go。非官方，可能违反上游条款。详见 [design/go-compat](design/go-compat.md)、[go-provider](design/go-provider.md) 与 [experimental](experimental.md)。 |

## 0.15.0 发布包未交付、post-0.15 main 已推进/剩余（继续规划）

- **成本/模型分析**：post-0.15 main 已实现 byDay/byTurn/byHour（byMinute opt-in）、范围 periods、范围/CSV 行、events/unreportedCalls、outcome/error/retry/streamSpan、价格快照 freshness/14天提示与未知 schedule 修复；post-0.16 工作树补上 `byMinute` host 接线（`lib/index.js`/bridge 请求级 opt-in + 客户端任务用量请求 + 1440 行上限）与可选后台价格快照刷新（`pricingRefreshEnabled`，默认关，14 天新鲜度/6 小时冷却，仅读公共目录，不改写生成路由；`tests/pricing-refresh.test.mjs`/`tests/session-usage-host.test.mjs`）；仍缺账户维度（事件无 serving-account）、真实请求延迟/TTFB（仅流记录跨度）、实际账单费用、当前目录 `deal.expiresAt` 与节假日/特殊价格规则。
- **TUI**：post-0.15 main 已实现 `commandcode-tui`（只读、env Key、`--once`/交互/`--snapshot`，模拟 raw-TTY 测试）；真实 OS PTY/ConPTY resize、DSH session/模型/go runtime 宿主集成未做。
- **跨协议 Vision 审计**：post-0.15 main 已有三协议图片预算/能力测试、Go 图片前置拒绝、内联 MIME/严格 base64 校验；真实图片端到端与 Go CLI 图片路径未验收。
- **P2 截图 / 视频 / 无障碍**：post-0.15 main 已归档 Android 真机截图+19.793s 录屏、真实宿主 reflow/文本间距与 axe-core 4.14.1 五视图扫描（每个主题 65 项检查，0 WCAG A/AA 违规）；post-0.16 工作树归档 Web 宿主 37.333s 走查视频（`assets/workspace-0.16-web-video/`，`scripts/record-web-video.mjs`，loopback fixture）并修掉两类 best-practice 建议（工作区卡片标题按层级 h3/h4、配额瓦片改 `div[role=group]`）；仍缺真实读屏、onboarding 完成率、dsh-market 更新与人工 WCAG 全扫描。
- **npm 正式分发（0.16.0 已解决）**：0.16.0 已发布 `@plocr/dsh-commandcode@0.16.0` 到 npm 并同步 GitHub Release；无 scope 的 `dsh-commandcode` 0.3.0 仍属于 `code_tin` 的另一项目。后续只需补记发布后 workflow 与真实宿主 npm 更新验收。
- **宿主与设备验证扩展**：0.15 本地隔离宿主、dsh-go 测试宿主、GitHub Actions main CI（run `52197020355`）与 tag Release workflow（run `52198160587`）已通过；**真实 Desktop 会话 0.15 复验仍待验证**；Android 真机 0.15 复验已在发布后补做（vivo V2324A / Android 17 / dsh-go 2.3.3；真实 GOAT Key 保存/刷新/账户用量/重启持久化见 [Android 真机复验](design/android-verification.md)，仍未覆盖浏览器授权/真实账单/Go 订阅/Key 撤销）；后续扩展 DSH 0.4 后续/0.5 预发布适配与更多 dsh-go 机型/版本（见 [compatibility](compatibility.md)）。
- **dsh-go 上游设置页跟进**：跟进 [dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)，修复后验证标准 `apiKey` 字段渲染；当前继续用原生「新手引导」。

## 非目标

- 不收集或上传对话正文、提示词、工具参数用于分析或遥测；不做对话内容变现。
- 不提供绕过 Command Code 计费、授权、额度或上游条款的机制；Go 实验方向未获上游授权，不当作官方能力。
- 不在用户未确认时自动下载、安装或覆盖插件；不静默改写用户配置。GitHub/tgz 安装不伪装成一键 npm 更新。
- 不把未接线的基础模块、单测通过或模拟宿主结果写成已交付的运行时能力或真机验收。

相关文档：[实验特性](experimental.md) · [版本策略](versioning.md) · [兼容性](compatibility.md) · [隐私](privacy.md) · [设计文档索引](README.md) · [顶层 ROADMAP](../ROADMAP.md)
