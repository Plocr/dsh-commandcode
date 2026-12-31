# 差异对照 · Command Code 插件怎么选

> 核对日期：**2027-01-01**（Asia/Shanghai）。竞品能力与版本以各自 **README / Release** 为准；本文只写能从公开资料或本仓库代码/验证记录核对的内容，不编造数字，不把未验证功能写成既有优势。

**一句话定位**：Command Code for DSH 是面向 DeepSeek Harness 的第三方插件——**按套餐隔离的多账户**、**OpenAI / Anthropic / Responses 三协议同组调用**、以及 **dsh-go 原生状态条与面板**，把 Go（实验兼容）/ GOAT / Pro / Max 接入 DSH。

## 对照对象

- **头部竞品**：[Mars-Sea/dsh-commandcode-provider](https://github.com/Mars-Sea/dsh-commandcode-provider)（npm [`@mars-sea/dsh-commandcode-provider`](https://www.npmjs.com/package/@mars-sea/dsh-commandcode-provider)）。README 声明：多版本 DSH（0.3/0.4 若干版本）兼容、Node ≥24.9、单次安装注册 `commandcode` provider、实时模型目录、设置页账号管理（Key、浏览器登录、额度、专用模型）、多账号轮换 / pin / 专用模型、ZDR、Web 搜索、成本估算，以及 dsh-TUI 终端 profile 的 `/settings` → Command Code 页面等。本地参考快照：`scratch/competitor-mars-readme.md`（不随发行包分发）。
- **其他公开 Command Code 插件**：[xinhang725-code/dsh-commandcode](https://github.com/xinhang725-code/dsh-commandcode)（README 声明官方 Provider API 接入、`:free` 免费通道、多账号顺位切换、按模型自动匹配协议端点、7 标签控制台、本地用量账本、ZDR 等）。[dsh-plugin.org](https://dsh-plugin.org)（DSH 插件目录）上还存在多个同类插件，本文不逐一评估。
- **本仓库**：`@plocr/dsh-commandcode` 0.18.1（补丁发布，基于 0.18.0 与 2026-12-31 的 0.17.0；修复 Go 池账号同意门禁）；能力状态与验证边界见 [兼容矩阵](compatibility.md)、[实验特性](experimental.md)、[路线图](roadmap.md)。

## 对比表（只看三项差异化能力）

| 能力 | 本项目（0.18.1） | 头部竞品（Mars-Sea/dsh-commandcode-provider，据其 README） | 说明 |
| --- | --- | --- | --- |
| **按套餐隔离的多账户** | 账号按 API Key 只读识别为 Go / GOAT / Pro / Max 并分组；**Go 只和 Go 账号自动换号，GOAT / Pro / Max 各自成组**；跨套餐只允许主动切换，并提示当前模型是否仍可用。默认关闭的实验特性 | README 声明多账号轮换：额度耗尽时自动交给下一个账号；可 pin 首选账号、把模型指派给专用账号；**未声明按订阅套餐强制隔离**（以 README 为准） | 两者都解决多账号轮换；差别在「不同套餐能否自动互相兜底」。本项目仍缺双真实账号网关端到端验收 |
| **OpenAI / Anthropic / Responses 三协议组合路由** | 启用多账户后，模型选择器只显示 `Command Code Multi-Account (Experimental)` 分组；组合路由接入当前套餐已同步的 OpenAI / Anthropic / Responses 三套协议目录，**同一分组可选 GPT、Claude 等模型**；每账号按协议注册内部路由，失败切换只在同套餐组内进行 | README 声明 CLI / OpenAI / Messages 等多协议传输与推理回放，也支持多账号与专用模型；但本地 README 快照**未描述把三套协议合并进同一个多账户分组、在同组内选 GPT / Claude**（以 README 为准） | 本项目组合路由限定当前套餐、当前分组；未开启多账户时仍是单账号 / 单协议 profile 路径。协议可用性取决于上游 `supported_endpoints` 与目录；仍属实验特性 |
| **dsh-go 原生面板** | 通过 dsh-go `dshGo` v1 贡献：原生底栏状态条、精简用量面板（`cc-usage-panel`）、模型与档位（`cc-models`，含 GOAT/Pro/Max 与 Go 同意/撤销）、新手引导（`cc-guide`）。Android 真机证据见 0.15.0 记录；0.16.x–0.18.1 未重做真机导入 | README 声明 dsh-TUI 终端 profile 自带 `/settings` → Command Code 页面（含终端设置、模型目录等）；**未声明 dsh-go 原生面板**（以 README 为准） | 形态不同：本项目补 Android 原生界面，竞品补终端 profile；0.18.0 另补 dsh-TUI 的 `/settings` 与 `/commandcode`（见短板 1），但 dsh-go 原生面板仍是本项目独有方向 |

> 表中「未声明 / 未描述」只表示截至核对日期本地 README 快照没有对应描述，不代表对方没有该能力；功能以其 Release 与实际版本为准。本表没有列出的双方其他功能（ZDR、Web 搜索、成本估算、浏览器登录、模型目录等）不在本文比较范围。

## 三条差异化证据

1. **按套餐隔离的多账户**（不是「任意账号互相兜底」）
   - [0.17.0 发行说明 §5](../RELEASE_NOTES_0.17.0.md)：只填 API Key 添加账号并自动识别档位；「Go 只和 Go 账号自动换号，GOAT / Pro / Max 各自成组；跨套餐只允许主动切换」；侧栏 / 底栏 / 总览只显示当前账号自己的额度。
   - [多账号设计说明](design/multi-account.md)：`getAccountSource(account)` 对非当前套餐组返回 `null`，组合路由只注册当前组账号；`account-pool select` 切换组时更新 `plan`、重建路由并返回 `modelSwitch` 提示。
   - 可核对代码：`lib/account-pool.js`、`lib/multi-account-router.js`、`lib/multi-account-host.js`、`lib/index.js` 的 `getAccountSource` 接线。
   - 边界：默认关闭（`multiAccountEnabled` 未开启不注册组合路由）；仍缺双真实账号网关 429/quota/AUTH 端到端验收（现有为模拟 / 假上游测试）。
2. **OpenAI / Anthropic / Responses 三协议组合路由**
   - [0.17.0 发行说明 §5](../RELEASE_NOTES_0.17.0.md)：「组合路由补齐 OpenAI / Anthropic / Responses 三套协议目录：GPT、Claude 等模型可在同一个 Command Code Multi-Account (Experimental) 分组中选择调用；每个账号仍按协议注册内部路由，失败切换在同套餐组内按优先级进行。」
   - [0.17.0 CHANGELOG](../CHANGELOG.md) 记录了隔离实测：`sourceCount: 3`、GOAT 组合列表 86 个模型、选择 `GPT-5.6 Luna` 返回 `OK`；同一 ChangeLog 也记录了 Go 多账户内部 / 组合路由使用真实同意门禁。
   - [多账号设计说明](design/multi-account.md)：`lib/index.js` 改用 `getSourceProfiles`，把当前套餐已生成的 openai / anthropic / responses 三套源 profile 交给多账户宿主；宿主侧按模型归属协议路由到对应内部账号路由。
   - 边界：启用多账户后模型选择器只保留组合分组；DSH「设置 → 模型」仍保留官方生成的 pi-ai 供应商行供核对，`commandcode-pool-acct-*` 内部路由在模型选择器隐藏。
3. **dsh-go 原生面板**
   - [`package.json`](../package.json) 的 `dshGo`（v1）贡献：`composer.strip` 的 `cc-usage`（Command Code 用量），以及 `panels` 的 `cc-usage-panel`、`cc-guide`（新手引导）、`cc-models`（模型与档位），placement 含 `plugin`、`session.tab`、`features`。
   - [Android 真机复验（0.15.0 发布后补做）](design/android-verification.md)：vivo V2324A / Android 17 / dsh-go 2.3.3 导入与 Release SHA-256 一致的 0.15.0 tarball；重启后原生底栏、全部功能入口、精简用量面板、模型与档位面板、新手引导显示正常；空表单校验、Pro 档切换与同步 / 发布、恢复 GOAT、真实 GOAT Key 保存 / 刷新 / 重启持久化已实测；浏览器授权、真实账单、Go 订阅 / 撤销界面仍未真机验证。
   - [0.16.2 CHANGELOG](../CHANGELOG.md)：dsh-go 原生状态条 / 面板新增峰 / 谷前缀与本地时段摘要；原生「模型与档位」增加 Go 档位、明确同意并启用 / 撤销 Go 的操作与状态提示；原生引导更新为五步。
   - 边界：这是 **dsh-go（社区维护的 Android 客户端）** 的原生界面，不是 Command Code 或 DeepSeek 官方产品；需要本机引擎；0.16.x–0.18.1 未重新做真机导入，不得把 0.15.0 记录写成 0.17.0/0.18.0/0.18.1 真机通过。

## 两条如实短板

1. **dsh-TUI / 终端体验仍较窄（0.18.0 已补基础接入）**：0.18.0 在 `dsh-tui` profile 提供 `/settings` → Command Code 的 API Key 页面（secret 字段写 DSH 凭据库）、`/commandcode` 当前账号用量面板，并可通过 `/model` 选择本插件发布的路由；但本项目没有自己的完整终端前端，也没有头部项那样丰富的终端内设置与模型勾选页面；仓库的 `commandcode-tui` 仍只是独立的**只读**用量看板（`npm run tui`，不读取 DSH session / 模型目录）。另外 dsh-TUI 0.22.2 的 peer 声明只到 DSH `0.4.0-rc.2`，在 `0.4.1-alpha.1` 上需按上游提示做 exact-version exemption。对照见 [experimental](experimental.md)。
2. **社区规模、采用面与维护人数远不如头部项**：Mars 仓库 README 带 awesome 收录、npm / CI / 社区徽章并链接 Linux.do 社区，采用面更广；dsh-plugin.org 上还有多个同类 Command Code 插件可选。本项目发布历史较短（0.15.0 及更早只在 GitHub Release 分发，0.16.0 起才发布 npm scoped 包，0.17.0 于 2026-12-31 发布），社区规模与维护力量明显小于头部项。具体 star / 下载 / 维护者数量以各自 GitHub、npm 页面为准，本文不写未核实数字。

## 什么时候选 / 不选本项目

**适合选本项目**

- 你主要用 **dsh-go（Android）**，需要原生底栏状态条、用量面板、模型与档位、新手引导。
- 你同时有多个 Command Code 订阅，且**不希望不同套餐账号互相自动兜底**：Go 只和 Go 换号，GOAT / Pro / Max 各自成组，跨套餐由你主动切换。
- 你想在同一个多账户分组里跨协议调用 **GPT / Claude / Responses 模型**（需接受多账户是默认关闭的实验特性并自行启用）。
- 你需要 GOAT / Pro / Max 的官方 Provider API 路径、DSH 官方统一辅助模型设置、ZDR（默认关闭）、通知与提醒合并等 Web / Desktop 体验，并能接受当前验证边界（见 [兼容矩阵](compatibility.md)）。

**不适合选本项目**

- 你主要在 **dsh-TUI / 终端**里工作，要求完整的终端前端、丰富的终端内设置和成熟生态——我们的 0.18.0 只提供基础 `/settings`（写 Key）、`/commandcode` 用量与 `/model` 选择已发布路由，完整终端体验仍应优先看头部竞品；若只需要这三项，可试用本项目。
- 你要求**大规模社区采用、更多维护者与更成熟的生态支持**——优先看头部项与其他公开插件；本项目社区体量与维护人数明显更小。
- 你需要**默认开启、已经过双真实账号网关验收的多账户**，或无法接受 Go 实验兼容的非官方条款风险——不要依赖这些方向：多账户默认关闭且缺双真实账号验收；Go 是实验兼容、非官方，可能违反上游条款，受显式同意与 kill switch 控制（见 [Go 兼容设计](design/go-compat.md)、[上游变更应急](upstream-emergency.md)）。
- 你的 DSH 版本不在 `engines.dsh` 范围（`^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`）或 Node < 20——不适用；未逐版本实测的 DSH 版本按「声明兼容 / 未实测」对待。

相关文档：[兼容矩阵](compatibility.md) · [实验特性](experimental.md) · [上游变更应急](upstream-emergency.md) · [路线图](roadmap.md) · [UI 设计标准](design/ui-standard.md)
