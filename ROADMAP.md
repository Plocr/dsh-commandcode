# 路线图 · Roadmap

<sub>方向性文档，不构成交付承诺或时间表。状态以代码、[CHANGELOG](CHANGELOG.md) 与 [0.15.0 发行说明](RELEASE_NOTES_0.15.0.md) 为准。详细说明见 [docs/roadmap.md](docs/roadmap.md)。</sub>

## 0.15.0 · 已落地范围 / Delivered scope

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
| npm 正式分发 | 待条件 | `npm view dsh-commandcode` 实际为 **0.3.0**、维护者 **`code_tin`**（另一项目）；`@plocr/dsh-commandcode` 为 **404**；`npm whoami` 为 **ENEEDAUTH**，`NPM_TOKEN`、包名归属与 `@plocr` scope 权属未确认。0.15.0 已于 2026-12-28 通过 GitHub Release 发布，但**未发布 npm 包**（npm job success 但实际 skip，无假发布）；GitHub/tgz 安装只能只读检查 + 手动升级。 |
| 宿主/设备验证扩展 | 部分待验证 | 0.15 本地隔离宿主、dsh-go 测试宿主、GitHub Actions main CI 与 tag Release workflow 已通过；**真实 Desktop 会话与 Android 真机 0.15 复验仍待验证**；后续扩展 DSH 0.4 后续与 0.5 预发布、更多 dsh-go 机型/版本（见 [compatibility](docs/compatibility.md)）。 |
| dsh-go 上游设置页跟进 | 跟踪 | 跟进 [dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)；当前继续使用原生新手引导。 |

## 非目标 / Non-goals

- 不收集或上传对话正文、提示词、工具参数用于遥测或分析。
- 不提供绕过 Command Code 计费、授权、额度或上游条款的机制；Go 方向不当作官方能力。
- 不在用户未确认时自动下载、安装或覆盖插件；GitHub/tgz 安装不伪装成一键 npm 更新。
- 不把未接线的基础模块或单测通过写成已交付运行时能力/真机验收。

详见：[docs/roadmap.md](docs/roadmap.md) · [docs/experimental.md](docs/experimental.md) · [docs/versioning.md](docs/versioning.md)
