# 路线图 · Roadmap

> 这是方向性文档，不是交付承诺；除已列入当前版本的范围外，不提供日期或 ETA。状态以代码、[CHANGELOG](../CHANGELOG.md) 与 [0.15.0 发行说明](../RELEASE_NOTES_0.15.0.md) 为准。

## 0.15.0（当前版本：已落地范围）

0.15.0 把 dsh-go 原生用量/档位操作做精简，并补上分发、更新、ZDR 与信任文档。**0.15.0 已于 2026-12-28 发布**（GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)）；本地最终 tarball 隔离宿主验证已通过，GitHub Actions 的 main CI 与 tag Release workflow 均全绿；**真实 Desktop 会话 0.15 复验仍未做（待验证）**；**Android 真机 0.15 复验已在发布后补做**（vivo V2324A / Android 17 / dsh-go 2.3.3，未输入真实 Key 的范围见 [Android 真机复验](design/android-verification.md)），不沿用 0.14 的通过结论（见 [compatibility](compatibility.md)）。

- [x] **dsh-go 精简用量面板**（已落地）：`cc-usage-panel` 一行 3 个额度百分比 +「额度明细 · 积分」3 行 + 本期调用/Token/成本 3 块指标 + 单行页脚，只保留「模型与档位」「刷新用量」两个动作；`cc-usage-panel` 增加 `plugin` placement（插件详情、对话页签、全部功能）。
- [x] **dsh-go 原生「模型与档位」面板 `cc-models`**（已落地）：GOAT / Pro / Max 切换、已选/已发布计数、自动同步状态、「同步 / 发布模型」、「打开模型页」；切档保存 `plan`，发布调用既有同步流程，失败不改当前对话模型。
- [x] **dsh-go 入口与引导更新**（已落地）：`cc-guide` 仅保留在「全部功能」，四步指向「模型与档位」「同步 / 发布模型」「打开模型页」；首个表单项仍直接保存 API Key（write-only、保存后清空）。
- [x] **宿主插件管理更新**（已落地）：设置页「宿主插件管理更新」向 DSH `pluginManager` 查询 npm 可更新版本、选择版本并一键更新，失败与回滚（`restore`/`restored`）以摘要展示；仅支持**可写的 npm Registry 安装**，GitHub/tgz/本地包明确显示不是 npm Registry 安装；GitHub Releases 只读检查保留为后备，仍不自动下载/覆盖/重启。
- [x] **ZDR（零数据保留）接入**（已落地，默认关闭）：`zdrEnabled`（默认 `false`）/`zdrModelExceptions`；DSH 0.4 `llm-pi-ai/request-headers` 仅对本插件生成 route 的推理请求加 `x-cmd-zdr: 1`（不发给无关 provider 或模型发现）；**全局开启时未知能力模型也按用户选择发头，capability 仍为 `unknown`**；显式 `off` 不发；上游拒绝（含 422）不自动去头重试；用量与提醒页有状态/开关/例外编辑，模型选择器有 ZDR 徽标；桥接 `/describe` 暴露 `zdr`；便携配置导出/导入包含 ZDR 字段。
- [x] **CI 与发布流水线（已实际运行并全绿）**：`ubuntu-latest` / `windows-latest` × DSH `0.3.0-rc.2`、`0.4.0-rc.1`、`latest-0.4.x` + Node 20 + package 的测试/构建/宿主 smoke/dsh-go 检查器/打包安装 smoke；dollar 步骤使用 `npm run verify:dollar -- --allow-drift`（实时目录漂移 warning 不阻断，快照超 14 天仍失败；本地 strict `verify:dollar` 通过）；tag 流水线做校验 tag 与包版本、SHA-256、上传 `.tgz` 与校验文件并创建 GitHub Release；仅配置 `NPM_TOKEN` 时尝试 npm 发布，否则明确跳过并记录。**main CI [run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355) 全部 8 个 job success；tag Release workflow [run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587) 全部 10 个 job success（npm job 虽 success 但实际跳过发布，日志确认 NPM_TOKEN 未配置、无假发布）。**
- [x] **0.15.0 发布（GitHub Release）**：2026-12-28 发布（`publishedAt` 2026-12-28T00:58:16Z，非 draft / prerelease）；tag `v0.15.0` 指向 commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同；资产 `dsh-commandcode-0.15.0.tgz`（1,344,325 bytes，SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`）、`dsh-commandcode-0.15.0.tgz.sha256`、`SHA256SUMS`。**0.15.0 目前只在 GitHub Release 分发，npm 未发布。**
- [x] **本地最终包验证（隔离宿主与官方检查）**：离线 **796 tests / 114 suites / 796 pass**；DSH 0.4.0-rc.1 `node scripts/verify-host.mjs --packed --keep` **58 项通过**；DSH 0.3.0-rc.2 与 0.4.0-rc.1 `--packed --no-ui` 各 **21 项通过**；dsh-go 官方检查器中英文各 **10 views / 0 fatal / 4 原生贡献**，试验宿主动作通过。本地隔离宿主验证不是真实 Desktop 会话或真机；Actions runner 结果另见上条。
- [x] **公开信任与设计文档**：英文 `DETAIL`、兼容矩阵、隐私数据流、FAQ、故障排查、实验特性、版本策略、路线图、CONTRIBUTING、SECURITY、issue/PR 模板；新增 `docs/design/{host-updates,multi-account,go-compat,zdr}.md` 与 [reliability](reliability.md)。

## 基础模块已实现，但未接线（0.15.0 不可作为运行时功能）

| 方向 | 当前状态 | 说明 |
| --- | --- | --- |
| 多账号 | **基础模块已实现，接线未完成** | `lib/account-pool.js` 实现有序凭据引用、按模型资格/优先级固定路由、429/quota 冷却、401/403 未授权、显式恢复、重复请求选择保护、切换原因与安全序列化；29 项单测通过。**未接入 `llm-pi-ai` 或请求主路径**，运行时仍是单账号；真实验证待接线后。详见 [design/multi-account](design/multi-account.md)。 |
| Go 档位实验兼容 | **基础模块已实现，provider 集成未完成** | `lib/go-compatibility.js` 基于官方 `command-code@1.100.3` 静态核实：`/v1/generate`、NDJSON 非 SSE、`x-cli-surface`、识别 `individual-go-v1`；守门/显式同意/三版本重确认/kill switch/默认关闭；20 项单测通过。**没有注册独立 `commandcode-go` provider，也未接入正常请求或付费套餐路径；真实 Go 账户验收未执行**。非官方，可能违反上游条款。详见 [design/go-compat](design/go-compat.md) 与 [experimental](experimental.md)。 |

## 仍未实现（0.15.0 未交付，继续规划）

- **成本分析新增维度与 CSV 导出**：按日期/账号/轮次的新维度、耗时与失败/重试统计、CSV 导出未实现；现有「会话用量」仅保留按模型与 7/30/90 天窗口的只读 Token/估算成本汇总，不采集对话正文。
- **价格快照自动过期检查**：未实现，仍使用带抓取日期的快照。
- **TUI**：未实现；当前只有 DSH Web/Desktop 工作区与 dsh-go 原生面板。
- **跨协议 Vision 审计**：未实现。
- **P2 截图 / 视频 / 无障碍**：未实现。
- **npm 正式分发**：`npm view dsh-commandcode` 实际为 **0.3.0**、维护者 **`code_tin`**（另一个项目）；`@plocr/dsh-commandcode` 为 **404**；`npm whoami` 为 **ENEEDAUTH**，NPM_TOKEN、包名归属与 `@plocr` scope 权属未确认。0.15.0 已于 2026-12-28 通过 GitHub Release 发布，但**未发布 npm 包**（tag workflow 的 npm job 虽 success 但实际 skip，无假发布）；当前 GitHub/tgz 安装只能只读检查 + 手动 tgz/GitHub 引用升级。
- **宿主与设备验证扩展**：0.15 本地隔离宿主、dsh-go 测试宿主、GitHub Actions main CI（run `52197020355`）与 tag Release workflow（run `52198160587`）已通过；**真实 Desktop 会话 0.15 复验仍待验证**；Android 真机 0.15 复验已在发布后补做（vivo V2324A / Android 17 / dsh-go 2.3.3，未输入真实 Key 的边界见 [Android 真机复验](design/android-verification.md)）；后续扩展 DSH 0.4 后续/0.5 预发布适配与更多 dsh-go 机型/版本（见 [compatibility](compatibility.md)）。
- **dsh-go 上游设置页跟进**：跟进 [dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)，修复后验证标准 `apiKey` 字段渲染；当前继续用原生「新手引导」。

## 非目标

- 不收集或上传对话正文、提示词、工具参数用于分析或遥测；不做对话内容变现。
- 不提供绕过 Command Code 计费、授权、额度或上游条款的机制；Go 实验方向未获上游授权，不当作官方能力。
- 不在用户未确认时自动下载、安装或覆盖插件；不静默改写用户配置。GitHub/tgz 安装不伪装成一键 npm 更新。
- 不把未接线的基础模块、单测通过或模拟宿主结果写成已交付的运行时能力或真机验收。

相关文档：[实验特性](experimental.md) · [版本策略](versioning.md) · [兼容性](compatibility.md) · [隐私](privacy.md) · [设计文档索引](README.md) · [顶层 ROADMAP](../ROADMAP.md)
