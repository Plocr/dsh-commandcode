# 路线图 · Roadmap

<sub>方向性文档，不构成交付承诺或时间表。状态以代码、[CHANGELOG](CHANGELOG.md) 与 [0.17.0 发行说明](RELEASE_NOTES_0.17.0.md) 为准。详细说明见 [docs/roadmap.md](docs/roadmap.md)。</sub>

## 0.17.0 · 当前范围 / Current scope

**0.17.0 是当前版本**：统一方正设计语言、内联「开始使用」清单、通知与提醒合并、ZDR 移至设置页、官方统一辅助模型、多账户按套餐分组与三协议组合路由；发布前修复候选模型发布状态过滤、Go 多账户真实同意门禁/撤销清理、旧宿主「开始使用」兼容、通知/ZDR/StrictMode 细节。离线 **987 tests / 133 suites / 987 pass**，`verify:client` 774,320 bytes（gzip 172,296），本机 DSH 0.4.1-alpha.1 隔离宿主 **21 项** + 真实 Chrome UI **74 项**通过。完整说明见 [0.17.0 发行说明](RELEASE_NOTES_0.17.0.md)；GitHub Actions 与发布由维护者在提交并推送 tag `v0.17.0` 后触发。

- [x] **界面与接入体验** — 方正开关/按钮/分段栏、SVG 图标、全局小字清理、概览内联「开始使用」三步与宿主 `default-model` 状态/写入、通知与提醒合并、ZDR 迁入「设置 → 访问与隐私」。
- [x] **设置与路由** — 官方 `auxiliary-model` 读写与候选校验、官方 pi-ai 供应商行可见并隐藏内部账号路由、多账户按套餐分组/顶部选择器/三协议组合目录、模型倍率与 mini 估算、Go 真实同意门禁与撤销清理。
- [ ] **发布后验证** — 等待 `v0.17.0` tag 触发的 GitHub Actions/npm 结果；再补真实设备/读屏/双真实账号网关等未覆盖边界。

## 0.16.0 · 历史已落地范围 / Historical delivered scope

**0.16.0 已发布到 npm `@plocr/dsh-commandcode@0.16.0`（`latest`，带 provenance），并同步 GitHub Release `v0.16.0`。** main CI [run `52342138752`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138752) **8/8 job success**；tag Release workflow [run `52342138476`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138476) **10/10 job success**。离线 **900 tests / 127 suites / 900 pass**、`verify:client` 通过（655,289 bytes）、本地 packed `verify:host --packed --no-ui` **21 项通过**；真实 Go 账户 2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call/ping）HTTP 200；真实 DSH 0.4.0-rc.1 + 无头 Chrome axe-core 4.14.1 五视图 dark/light 扫描 WCAG A/AA 违规 0、65 项/主题；干净 `npm install`、`npm pack` 校验、临时 DSH profile `dsh plugin add` 与 `--dump-config` 均通过。GitHub Release 附件 `plocr-dsh-commandcode-0.16.0.tgz` 2,245,929 bytes、SHA-256 `b85e2f8da09e26a30a09b9e2ba524e5c82c8e9c8e8b27cf602f3d1bfc6477029`，与 npm 拉取 tarball 完全一致。完整边界见 [0.16.0 发行说明](RELEASE_NOTES_0.16.0.md) 与 [docs/compatibility.md](docs/compatibility.md)。

- [x] **scoped npm 分发** — `package.json` 改为 `@plocr/dsh-commandcode@0.16.0`、`publishConfig.access: "public"`；`cordis.patch.yml` 行名使用 scoped specifier（行 id 仍 `commandcode`）；CI/Release 适配 `plocr-dsh-commandcode-0.16.0.tgz`。
- [x] **Go provider（默认关闭）** — 官方匿名目录 144 模型中筛出并冻结 70 个 Go 模型；`lib/go-models.js`、`models`/`modelCatalogReady:true`、runtime/adapter/设置页同意/kill switch；真实 Go 账户 2 次最小 `/v1/generate` HTTP 200。未完成：纯文本/取消/错误体/图片/长输出/多轮/真实宿主 retry，70 模型快照需人工随 `catalogVersion` 更新。
- [x] **多账号 opt-in 宿主原型（默认关闭）** — 首包前 429/quota/AUTH 换号、失败 usage 丢弃、输出后不重放、SERVER 不重试、凭据缺失零上游、`/manage` account-pool actions 与 9 项集成测试；无 UI、仅首选协议 profile、未用双真实账号验收。
- [x] **成本/模型分析、可靠性与隐私** — byHour 默认、byMinute opt-in、日期范围/CSV/失败重试/未上报调用、价格证据与 freshness/条件性 `deal.expiresAt`、`pricingRefreshDecision` 纯函数；全 429 端点 4 KiB 配额识别与脱敏；`lib/tool-schema.js` 仍是未接线纯函数；`byMinute` 主入口接线与后台快照自动重抓仍缺。
- [x] **TUI / Vision / 无障碍验证** — 只读 `commandcode-tui` 与 raw-TTY 测试；Go 图片 fail-closed；axe-core 五视图 dark/light 扫描与 26 个视觉证据文件；真实读屏/VoiceOver/TalkBack/NVDA、人工 WCAG、Web 宿主视频、onboarding 完成率、dsh-market 更新仍缺。

> 以下为 0.15.0 及更早的历史范围；行内 npm“未发布”描述仅指 0.15.0 当时的状态，0.16.0 已发布 npm scoped 包。

## 0.15.0 · 历史已落地范围 / Historical delivered scope

**0.15.0 已于 2026-12-28 发布**（GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)，npm 未发布）。

- [x] **dsh-go 精简用量面板** — 3 个额度指标 + 3 行额度明细 + 3 个本期指标（调用/Token/成本）+ 单行页脚；只留「模型与档位」「刷新用量」；`cc-usage-panel` 增加插件详情入口（同时保留会话页签与全部功能）。
- [x] **dsh-go 原生「模型与档位」`cc-models`** — GOAT / Pro / Max 切换、已选/已发布计数、自动同步状态、「同步 / 发布模型」、「打开模型页」；`cc-guide` 仅在「全部功能」，四步指向原生模型与档位操作。
- [x] **宿主插件管理更新** — 设置页向 DSH `pluginManager` 查询 npm 版本、选版本一键更新，失败与宿主回滚以摘要展示；仅可写的 npm Registry 安装可用，GitHub/tgz 明确显示不是 npm 安装；GitHub Releases 只读检查保留为后备。
- [x] **ZDR（默认关闭）** — `zdrEnabled` / `zdrModelExceptions`；通过 DSH 0.4 `llm-pi-ai/request-headers` 仅对本插件生成 route 的每次推理请求加 `x-cmd-zdr: 1`；全局开启时**能力未知的模型也按用户选择发头，capability 仍为 `unknown`**，显式 `off` 不发；422 不自动去头重试；用量与提醒页有状态/开关/例外编辑，模型选择器有 ZDR 徽标；桥接 `/describe` 暴露 `zdr`；便携配置导出包含 ZDR 字段。
- [x] **CI 与发布流水线（已运行并全绿）** — ubuntu/windows × DSH 0.3.0-rc.2 / 0.4.0-rc.1 / latest 0.4.x + Node 20 + package：测试、构建检查、宿主 smoke、dsh-go 检查器、打包与安装 smoke；dollar 步骤用 `npm run verify:dollar -- --allow-drift`（实时目录漂移 warning 不阻断，快照超 14 天仍失败；本地 strict `verify:dollar` 通过）；tag 流水线校验版本与 SHA-256、创建 GitHub Release。**main CI [run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355) 8/8 job success；tag Release workflow [run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587) 10/10 job success；npm job 虽 success 但实际 skipped，日志确认 `NPM_TOKEN` 未配置、无假发布。**
- [x] **0.15.0 发布（GitHub Release）** — 2026-12-28 发布（`publishedAt` 2026-12-28T00:58:16Z，非 draft / prerelease）；tag `v0.15.0` 指向 commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同；Release 资产 `dsh-commandcode-0.15.0.tgz`（1,344,325 bytes，SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`）、`dsh-commandcode-0.15.0.tgz.sha256`、`SHA256SUMS`。**仅在 GitHub Release 分发，npm 未发布。**
- [x] **本地最终包验证（隔离宿主与官方检查）** — 离线 **796 tests / 114 suites / 796 pass**；DSH 0.4.0-rc.1 `node scripts/verify-host.mjs --packed --keep` **58 项通过**；DSH 0.3.0-rc.2 与 0.4.0-rc.1 `--packed --no-ui` 各 **21 项通过**；dsh-go 官方检查器中英文各 **10 views / 0 fatal / 4 原生贡献**，试验宿主动作通过。本地隔离宿主验证不是真实 Desktop 会话或真机；Actions runner 验证见上条。
- [x] **公开信任与设计文档** — 英文 [DETAIL](docs/DETAIL.md)、[兼容矩阵](docs/compatibility.md)、[隐私](docs/privacy.md)、[FAQ](docs/FAQ.md)、[故障排查](docs/troubleshooting.md)、[实验特性](docs/experimental.md)、[版本策略](docs/versioning.md)、[CONTRIBUTING](CONTRIBUTING.md)、[SECURITY](SECURITY.md)、issue/PR 模板、`docs/design/{host-updates,multi-account,go-compat,zdr}.md`、[reliability](docs/reliability.md)。

> **验证状态**：0.15.0 已于 2026-12-28 发布；main CI（run `52197020355`）8/8 job success、tag Release workflow（run `52198160587`）10/10 job success（npm job 实际跳过发布，**npm 未发布**）；离线测试 **796 tests / 114 suites / 796 pass**；本地最终 tarball 隔离宿主验证已通过（DSH 0.4.0-rc.1 完整 58 项；0.3.0-rc.2 与 0.4.0-rc.1 `--no-ui` 各 21 项；dsh-go 官方检查器中英文各 10 views / 0 fatal / 4 原生贡献，试验宿主动作通过）。**真实 Desktop 会话与 Android 真机 0.15 复验仍未做（待验证），不写成通过**；Actions/本地隔离宿主验证不等同于真实 Desktop、真机或真实账户。详见 [docs/compatibility.md](docs/compatibility.md)。

## 基础模块已实现、尚未接线 / Implemented modules, not wired (0.15.0)

| 方向 | 状态 | 摘要 |
| --- | --- | --- |
| 多账号 / Multi-account | 基础模块已实现，接线未完成 | `lib/account-pool.js`（29 项单测通过）覆盖有序凭据引用、模型资格/优先级、冷却/未授权、重复请求保护；**未接入 `llm-pi-ai` 或请求主路径**，运行时仍单账号。 |
| Go 档位实验兼容 / Go-tier compatibility | 基础模块已实现，provider 集成未完成 | `lib/go-compatibility.js`（20 项单测通过）基于官方 `command-code@1.100.3` 静态核实 `/v1/generate`、NDJSON 非 SSE、`x-cli-surface`、`individual-go-v1`；默认关闭、显式同意、kill switch；**未注册 `commandcode-go` provider，未接入正常/付费请求，真实 Go 账户验收未做**；非官方，可能违反上游条款。 |

## 仍未实现 / Not implemented in 0.15.0

| 方向 | 状态 | 摘要 |
| --- | --- | --- |
| 成本分析新增维度 / CSV 导出 | 未实现 | 现有会话 Token/估算成本仅按模型与 7/30/90 天窗口只读汇总；没有按日期/账号/轮次、耗时/失败重试统计或 CSV。 |
| 价格快照自动过期检查 | 未实现 | 仍使用带抓取日期的快照。 |
| 独立 TUI | 未实现 | 当前只有 DSH Web/Desktop 工作区与 dsh-go 原生面板。 |
| 跨协议 Vision 审计 | 未实现 | — |
| P2 截图 / 视频 / 无障碍 | 未实现 | — |
| npm 正式分发 | 已在 0.16.0 完成 | 0.16.0 起发布 `@plocr/dsh-commandcode@0.16.0` 到 npm，并同步 GitHub Release `v0.16.0`；无 scope 的 `dsh-commandcode` 仍属于 `code_tin` 的另一项目。0.15.0 当时未发布 npm 包（历史）。 |
| 宿主/设备验证扩展 | 部分待验证 | 0.15 本地隔离宿主、dsh-go 测试宿主、GitHub Actions main CI 与 tag Release workflow 已通过；**真实 Desktop 会话与 Android 真机 0.15 复验仍待验证**；后续扩展 DSH 0.4 后续与 0.5 预发布、更多 dsh-go 机型/版本（见 [compatibility](docs/compatibility.md)）。 |
| dsh-go 上游设置页跟进 | 跟踪 | 跟进 [dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)；当前继续使用原生新手引导。 |

## 非目标 / Non-goals

- 不收集或上传对话正文、提示词、工具参数用于遥测或分析。
- 不提供绕过 Command Code 计费、授权、额度或上游条款的机制；Go 方向不当作官方能力。
- 不在用户未确认时自动下载、安装或覆盖插件；GitHub/tgz 安装不伪装成一键 npm 更新。
- 不把未接线的基础模块或单测通过写成已交付运行时能力/真机验收。

详见：[docs/roadmap.md](docs/roadmap.md) · [docs/experimental.md](docs/experimental.md) · [docs/versioning.md](docs/versioning.md)
