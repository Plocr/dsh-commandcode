<p align="center"><a href="README.en.md">English</a> | <strong>简体中文</strong></p>

<p align="center">
  <img src="assets/logo-native.png" width="72" height="72" alt="Command Code for DSH">
</p>

<p align="center">
  <a href="https://github.com/Plocr/dsh-commandcode/releases/latest"><img alt="当前发行版" src="assets/badges/release.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/releases"><img alt="GitHub Release 资产累计下载（含校验文件，不是商店安装量）" src="assets/badges/downloads.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/stargazers"><img alt="GitHub stars" src="assets/badges/stars.svg"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="支持 DSH 0.3 与 0.4" src="assets/badges/dsh.svg"></a>
  <a href="https://github.com/ccch1mneyyy/dsh-Go"><img alt="dsh-go 原生界面" src="assets/badges/dsh-go.svg"></a>
  <a href="https://awesome-dsh-plugin.com/p/Plocr/dsh-commandcode/"><img alt="收录于 dsh-market 社区目录" src="assets/badges/market.svg"></a>
  <a href="LICENSE"><img alt="MIT 许可" src="assets/badges/license.svg"></a>
</p>

# Command Code for DSH

**按套餐隔离的多账户 · OpenAI / Anthropic / Responses 三协议同组调用 · dsh-go 原生面板** —— 把 Command Code 的 Go（实验兼容）/ GOAT / Pro / Max 接入 DeepSeek Harness。详见 [差异对照](docs/COMPARE.md)。

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@latest
```

![Command Code for DSH 概览与多账户入口](assets/workspace-0.18-main/light/overview-terminal.png)

Command Code for DSH 是一个第三方 DSH 插件，用来把 Command Code 的 **Go（实验兼容）/ GOAT / Pro / Max** 订阅接入 DeepSeek Harness。同步后的模型会出现在 DSH 的模型选择器里，模型请求仍由 Command Code 处理。

GOAT / Pro / Max 的官方 Provider API 路由通过 DSH 自带的 `llm-pi-ai` 生成；Go 档使用独立的实验适配器 `commandcode-go`，多账户使用组合路由 `commandcode-pool`。API Key 保存在 DSH 凭据库中，插件配置只记录引用名；导出设置时不会带走密钥。

## 功能

**模型管理**

- 按订阅档位同步模型，在「模型」里搜索、收藏、隐藏或重新选择要发布的模型。
- 为单个模型设置上下文窗口、输出上限和推理预设。扩展推理模型提供 `Off / Low / Medium / High / Max`；支持原生 Max 的模型发送 `max`，其余模型在网关层降级为 `high`。
- 同步前可预览新增、移除和变化的模型。模型列表或连通性有问题时，可以对已发布模型做诊断。

**用量与额度**

- 读取账户的 5 小时窗口、每周窗口、月度额度、购买余额和赠送余额。订阅额度用「积分」表示，美元只用于实际费用字段，或按官方模型价格表给出标注抓取日期的估算。
- 提供三套概览仪表盘：终端仪表、分段看板、周期仪表。侧栏有明细行、迷你仪表、三栏速览三种额度卡；个性化中可直接预览样式。
- 底栏 mini 支持简洁文字、分段刻度、色点胶囊三种显示方式，也可以单独隐藏。点击 mini 查看用量详情，包括各周期已用比例、积分用量和上限、重置倒计时、数据时间，以及当前模型的额度倍率与预计还可消耗次数（按当前账号月度剩余额度与典型单轮估算；缺失数据时显示未知，不当作 0）。估算块只显示倍率、次数和完整模型名，完整估算依据放在悬停提示中，未知状态只显示简短原因。
- 额度提醒、模型变化提醒与最近通知统一在「通知与提醒」卡片：左侧直接编辑规则与阈值，右侧查看通知历史；刷新、全部已读、清空使用图标按钮。会话 Token 和估算费用按上游计数汇总，不保存对话正文。

**多账户（实验）**

- 当前主账号 Key 会自动导入为首个账号；添加其他账号时只需粘贴 API Key，插件会调用只读账户接口校验、识别身份与套餐（Go / GOAT / Pro / Max），并自动生成账号名称与凭据引用。无效 Key 会被拒绝，不会留在账号池中。
- 账号按套餐分组：**Go 组只和 Go 账号自动换号，GOAT / Pro / Max 也各自成组**；不同套餐之间只允许主动切换，不会互相充当备用账号。同一组内按优先级在本轮输出前遇到 429 / 额度耗尽 / 认证错误时自动换号。
- Command Code 右上角原「刷新用量」按钮现在是多账户入口：显示当前账号，展开后按套餐分组列出各账号及其自己的 5 小时、每周、月度额度；点击账号即可切换套餐组/首选账号，跨套餐时若当前模型不可用会自动切到目标套餐的可用模型并提示。
- 侧栏额度卡、底栏 mini 与总览只显示**当前账号自己的额度**，不再显示多账户汇总或把不同账号百分比相加；账号的增删、启停与额度刷新仍可在设置页管理。
- 启用多账户后，模型选择器只保留唯一的 `Command Code Multi-Account (Experimental)` 分组；DSH「设置 → 模型」仍保留官方生成的 pi-ai 供应商行（如 `Command | goat`、`· Claude`、`· Responses`）便于确认实际路由，仅隐藏内部账号路由 `commandcode-pool-acct-*`。该组合路由会同时接入当前套餐已同步的 OpenAI / Anthropic / Responses 三套协议模型目录，因此 GPT、Claude 等模型可在同一分组中直接选择调用；每个账号仍按协议分别注册内部路由。
- 模型选择器会把当前模型的额度消耗倍率（如 `1.38×`）映射到模型名称旁，与插件模型管理页使用同一份 `quotaRate`；悬停可查看计算依据。免费模型保留 `FREE` 徽标，不额外显示 `0×`。Go 档使用官方 Go 页面公布的每模型 Monthly credits（未列出的新/旧模型按官方说明采用 `$6` 标准兜底），因此 Go 模型也会显示倍率。

**ZDR（零数据保留，默认关闭）**

- 设置页的「访问与隐私」提供零数据保留（ZDR）开关和「模型例外」入口（每行 `模型=on` 或 `provider/模型=off`）；模型选择器在 ZDR 实际启用时显示 `ZDR` 徽标。默认不发送 `x-cmd-zdr`。
- 全局开启后，即使模型能力没有明确声明，也会按你的选择发送 `x-cmd-zdr: 1`，但界面只显示「已开启」，不宣称模型支持 ZDR。按模型 `off` 例外会强制关闭。
- 请求头只加在每次推理请求上，不发给无关 provider 或模型发现请求；上游拒绝（包括 422）不会自动去掉请求头重试。**ZDR 可能更贵，真实单价以 Studio 为准。**

**凭据与联网搜索**

- API Key 可从环境变量读取，也可保存到 DSH 凭据库。设置页支持验证、更换、清除，以及通过浏览器完成 Command Code Studio 授权。
- 第一次打开时，概览页显示可执行的「开始使用」清单：连接账户（粘贴 API Key 或浏览器授权）、发布当前套餐模型、一键选择推荐的 Command Code 模型。每一步直接完成真实操作而不是讲解；全部完成后收成「Command Code 已就绪」。点击「稍后继续」不会标记完成，页眉「开始使用」可随时重开完整清单。
- 浏览器授权用于拿到一把新的 Command Code API Key，不是登录 DSH。已有可用密钥或环境变量时不需要再授权。点击「使用浏览器授权」会创建只绑定 `127.0.0.1` 的一次性回调和随机 state，并尝试打开默认浏览器，同时在设置页保留「打开 Command Code 授权页面」按钮；链接 15 分钟有效，离开设置页再回来仍可继续，也可以随时点「取消登录」。
- 可选的 `web_search` 和 `commandcode_usage` 工具复用同一份凭据；`web_search` 默认关闭，开启后由当前 Command Code 账户执行（各档位一致，是否可用以实际调用结果为准）。当 `webSearch` 关闭时，插件会清除 profile 里残留的 `commandcode` 搜索选择，避免 DSH 报告配置的 provider 不可用。设置页可替换其他可用的 DSH 搜索提供方（或自动选择）；仪表盘风格、额度显示和功能开关集中在对应设置页。布尔设置使用 44×24 方正开关，同步间隔与默认思考强度使用 2px 小圆角的横向分段栏；**功能开关点击即生效，无需再点保存。** 模型和额度读取默认关闭工具测试中的真实调用，诊断提示放在按钮悬停提示中。
- 设置页的「辅助模型」直接读写 DSH 官方统一的 `auxiliary-model` 设置（会话标题、时间线报告等任务共用），不同步成插件私有配置。可选「自动（官方顺序）」或本插件当前路由的模型；只修改模型，保留已有推理等级。
- Go 使用独立 `commandcode-go` 适配器：设置页只显示对 Go 有效的共享项，标准 `pi-ai` 路由专用的模型启用/重试/推理档位/接口地址等会隐藏；`maxContextWindow`、上下文保护和 ZDR 策略已同步到 Go 适配器。

**连接恢复**

- 对可重试的网络错误和指定上游状态启用有界重试。
- 长上下文接近网关限制时，可按配置调用 DSH 的 pruner 收缩过大工具结果，并在网关拒绝时重试或压缩。相关阈值随宿主版本适配。

**插件更新**

- 设置页只有一个「插件更新」入口：从 npm Registry 安装的拷贝通过 DSH 官方 `pluginManager` 检查并安装最新兼容版本，点击「更新到 vX」由宿主替换并在失败时恢复旧版本；更新期间插件可能卸载或重新加载。
- 不再维护额外的 GitHub Release 只读检查或版本下拉；GitHub/tgz 等非 npm 安装会提示当前安装来源不能在此自动更新，请在 DSH 插件管理中更新或重新安装 npm 包。
- 从 0.16.0 起 npm 包名为 **`@plocr/dsh-commandcode`**，由 `Plocr` 的 `@plocr` scope 发布；npm 安装后可直接在设置页一键更新。

**dsh-TUI 终端 profile**

- 同一包安装到 `dsh-tui` profile 后，终端 `/settings` 会出现 **Command Code（非官方）** 页：只有一个 **API 密钥** secret 字段，写入 DSH 凭据库的当前 `targetApiKeyEnv`（默认 `COMMANDCODE_API_KEY`），不回显、不写入 profile 配置。
- `/commandcode`（或 `/commandcode status`）显示当前账号用量面板（account / plan / requests / cost / tokens / credits）；`/model` 可直接选择本插件已发布的 Command Code 路由模型（如 `Command | goat` 下；实际路由 ID 形如 `commandcode-goat-autosync/...`）。dsh-TUI 服务缺失时自动 no-op，普通 Web / headless profile 不注册。
- 安装：`dsh plugin --profile dsh-tui add @plocr/dsh-commandcode@latest`（dsh-TUI profile 拥有独立插件列表）。dsh-TUI 0.22.2 的 peer 范围只到 DSH 0.4.0-rc.2；在 DSH 0.4.1-alpha.1 上如被兼容门禁拒绝，请按 dsh-TUI 提示做 exact-version exemption 或使用其适配版。独立只读 `commandcode-tui` 仍保留。

**手机端（dsh-go）**

- 同一安装包为 [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go) 的本机引擎提供原生状态条、「Command Code 用量」面板、「模型与档位」面板和「新手引导」面板；状态条/用量面板显示峰/谷与本地时段，模型与档位面板提供 Go 同意/启用入口、官方模型价格摘要与五步引导。
- **插件详情主要展示用量**：精简后的用量面板只保留上方 3 个额度百分比、3 行额度明细（含重置倒计时）、下方 3 个本期指标（调用次数、Token、成本/积分）和一行更新时间/账户状态；底部只保留「模型与档位」与「刷新用量」。新手教程不再占用插件详情。
- **模型与档位在原生端完成**：从用量面板或引导点「模型与档位」，可选择 Go / GOAT / Pro / Max，Go 需按提示明确同意并启用；点「同步 / 发布模型」调用现有同步流程发布到 DSH，或点「打开模型页」进入 dsh-go 的模型页面。面板还显示前 8 个模型的官方名称、上下文、智能度与输入/输出/缓存读取价格摘要。搜索、ZDR、多账户与界面个性化设置仍通过 Web/桌面版设置管理。
- **密钥填入后自动保存并清空**：原生「新手引导」只在「全部功能」中提供。第 1 步直接在面板内粘贴 API Key 并点「保存密钥」，宿主写入 DSH 凭据库后立即清空输入并刷新账户状态与额度，不回显到面板数据、插件配置或导出文件。dsh-go 原生表单没有密码输入框，输入阶段仍是普通文本框；这与 dsh-go 的视图协议限制有关。
- 插件也声明了 dsh-go 标准的 `apiKey`（secret）与 `targetApiKeyEnv`（credential-ref）配置字段。当前 Android 版 dsh-go 2.3.3 对所有第三方插件的原生设置页有已知上游问题（[dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)），会显示「暂不支持在这里设置」；本版不依赖该页面，密钥直接在原生「新手引导」面板中配置。上游问题修复后，插件详情的「设置」也会自动呈现原生 API Key 表单。
- 原生界面复用同一份 Command Code 账户汇总，只在状态条或面板打开时读取，最多每 60 秒刷新一次，并合并多个界面的请求。读取失败会保留上次结果并标明已过期；清除密钥后不再展示旧账户数据。DSH Desktop / Web 的界面和功能不因此改变。
- 原生位置只在 dsh-go 的**本机引擎**中生效；连接 SSH、远程或中转主机时由 dsh-go 按其宿主能力降级，不保证显示状态条、面板或引导。验证范围包括官方插件检查器、启停与刷新测试、模拟宿主和实机验证；具体结果见发行说明。
- 浏览器授权回调固定绑定在运行插件的 `127.0.0.1`，只有插件与打开授权页的浏览器在同一台设备上时本机回环才可达。插件在远程主机上运行时，请直接在那台主机的 DSH 中保存 API Key 或设置环境变量，不要把回调端口暴露到局域网或公网。

## 截图

0.18.0 在隔离 profile 的真实 DSH 0.4.1-alpha.1 与无头 Chrome 中渲染（数据来自回环测试夹具，不是真实账户）：

![0.18.0 概览与多账户入口](assets/workspace-0.18-main/light/overview-terminal.png)

![0.18.0 概览内联「开始使用」清单](assets/workspace-0.18-main/light/onboarding-inline-steps.png)

![0.18.0 用量与提醒：账户用量与通知卡片](assets/workspace-0.18-main/light/workspace-account.png)

![0.18.0 模型管理](assets/workspace-0.18-main/light/workspace-models.png)

![0.18.0 设置页：API 密钥、辅助模型、搜索提供方与开关](assets/workspace-0.18-main/light/workspace-settings.png)

界面中英双语，控件随 DSH 亮/暗主题适配。复现：`npm run verify:host -- --keep`。更早版本的历史截图见 [`assets/workspace-0.12.0/`](assets/workspace-0.12.0) 与 [`assets/workspace-0.15-main/`](assets/workspace-0.15-main)。

## 视频

0.17.0 Web 宿主功能走查（隔离 profile、回环夹具，2880×1800 · 30fps · 静音，录制于 2026-12-31）：

[观看走查视频](https://github.com/Plocr/dsh-commandcode/blob/main/assets/workspace-0.17-web-video/web-host-management-walkthrough.mp4) · [观测记录](assets/workspace-0.17-web-video/observations.json) · [光标遥测](assets/workspace-0.17-web-video/telemetry.json) · [dsh-market 社区讨论](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/discussions/28700)

复现：`node scripts/record-web-video.mjs --keep`（默认 `--dsf 2 --fps 30`，输出到 `assets/workspace-0.17-web-video/`）。

## 安装

要求 DSH `^0.3.0-rc.2` 或 `>=0.4.0-alpha.1 <0.5.0-0`。当前版本为 **0.18.1**，保持对 **DSH 0.4.0-rc.2** 与 **DSH 0.4.1-alpha.1** 的兼容。

从 npm 安装：

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@0.18.1
```

或从 GitHub 安装：

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.18.1
```

也可以下载 Release 里的 `plocr-dsh-commandcode-0.18.1.tgz`，再执行：

```sh
dsh plugin --profile web add ./plocr-dsh-commandcode-0.18.1.tgz
```

在 DSH Desktop 的插件管理里安装本地包也可以。装好后从侧栏打开 **Command Code**。

从 0.15.0 或更早的未 scoped `dsh-commandcode` 安装迁移时，先卸载旧 bundle，再安装 `@plocr/dsh-commandcode`；不要在同一 profile 同时启用新旧包（两者声明同一 `commandcode` 行和设置命名空间）。DSH 凭据库中的 API Key 不受影响。

## 开始使用

1. 打开侧栏的 **Command Code**：概览页的「开始使用」清单会直接带你完成三步——连接账户（粘贴 API Key 或点击「使用浏览器授权」）、发布当前套餐模型、选择一个默认模型并写入 DSH。点「稍后继续」只会收起清单，页眉的「开始使用」可随时重开。之后也可在「设置」里更换、验证或清除密钥，或设好 `COMMANDCODE_API_KEY` 环境变量。
2. 输入并验证 API Key 后会自动识别账户套餐（Go / GOAT / Pro / Max）并切换到对应档位，概览会显示“已自动识别”，无需手动切换。Go 档使用实验兼容：需要账户确认为 Go，并在「设置 → Go 档位实验兼容（非官方）」阅读风险后显式同意启用；GOAT / Pro / Max 仍走官方 Provider API。
3. 自动同步默认开启，清单里的「发布模型」会执行真实同步。「模型」里可以筛选需要的模型；改好了模型选择或推理配置后，点「创建 / 更新」发布到 DSH。
4. 回到对话，在模型选择器里选择已同步的 Command Code 模型。底栏 mini 和侧栏额度卡会按各自的设置显示。

## 兼容性

0.18.1 在 **DSH 0.4.1-alpha.1** 的隔离 profile 中完成真实宿主验证（含无头 Chrome UI：`verify:host` **74 项**，`--no-ui` **21 项**）；dsh-TUI 0.22.2 的终端验收记录保留自 0.18.0（0.18.1 未改 TUI 注册代码与客户端 bundle，也未改 `engines.dsh` 声明）。0.16.2 已在 DSH 0.4.0-rc.2 与 0.4.1-alpha.1 完成适配验证；dsh-go 本机引擎按上方的原生插件协议做检查，不包含在 DSH Desktop 的宿主验证范围内。更细结果见 [0.18.1 发行说明](RELEASE_NOTES_0.18.1.md)、[0.18.0 发行说明](RELEASE_NOTES_0.18.0.md) 和 [CHANGELOG](CHANGELOG.md)。

CI 矩阵在 Ubuntu / Windows 上对 DSH `0.3.0-rc.2`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1` 与 `latest-0.4.x` 运行 `verify:host --no-ui`；每日 [DSH prerelease canary](.github/workflows/dsh-canary.yml) 自动选择 npm 上最新的 `>=0.4` 版本（含 alpha / rc）执行构建检查、离线测试、价格表校验和无界面宿主 smoke，因此新的 0.5 预发布出现时会先在该工作流报警。未列入矩阵的 `engines.dsh` 版本属于“声明兼容 / 未逐版实测”。上游端点或 Go 兼容异常时按 [上游变更应急](docs/upstream-emergency.md) 处理。

DSH 0.4.0-rc.2 与 0.4.1-alpha.1 的 npm 包要求 Node `^24.22.3 || >=26.13.1`；本版宿主验证使用 Node **24.22.3** 完成。正式使用请按所装 DSH 的要求准备 Node 版本。本仓库不包含或修改 DSH 本身。

## 本地开发

```sh
npm install
npm test                 # 离线测试
npm run build:client     # 从 src/client/*.js 生成 lib/client.js
npm run verify:client    # 检查构建产物与源码同步
npm run verify:dollar    # 检查积分换算表是否仍与官方计划页一致
npm run verify:host      # 在临时 DSH_HOME 中做真实宿主测试
node scripts/build-badges.mjs  # 发布前刷新本仓库徽章（会读取 GitHub 数字）
```

Host 代码在 `lib/`，客户端源码在 `src/client/`，`lib/client.js` 是拼接后的浏览器产物，不手工修改。新增或修改界面后先运行 `npm run build:client`。

`verify:host` 会启动临时 DSH Web profile，默认使用 PATH 里的 `dsh.cmd`，也可以用 `DSH_BIN` 指定 CLI。测试产生的文件放在 `scratch/`，该目录不进入发行包。

## 文档

- [CHANGELOG.md](CHANGELOG.md)：全部版本和修复记录
- [RELEASE_NOTES_0.18.1.md](RELEASE_NOTES_0.18.1.md)：修复多账户选中 Go 池账号时同意弹窗消失、Go 路由不可用；README 头部恢复
- [RELEASE_NOTES_0.18.0.md](RELEASE_NOTES_0.18.0.md)：dsh-TUI 接入、模型选择器套餐/峰谷标注、composer/完成轮 ≈ 成本估算与卖点收口
- [RELEASE_NOTES_0.17.0.md](RELEASE_NOTES_0.17.0.md)：0.17.0 统一方正设计语言、内联「开始使用」清单、通知与隐私重组、官方辅助模型与多账户收口
- [RELEASE_NOTES_0.16.2.md](RELEASE_NOTES_0.16.2.md)：0.16.2 按 API Key 自动识别 Go / GOAT / Pro / Max 套餐并自动切换档位
- [RELEASE_NOTES_0.16.1.md](RELEASE_NOTES_0.16.1.md)：0.16.1 DSH 0.4.0-rc.2 / 0.4.1-alpha.1 适配、Go 档入口与客户端注册 id 修复
- [RELEASE_NOTES_0.16.0.md](RELEASE_NOTES_0.16.0.md)：0.16.0 scoped npm 分发、Go provider、多账号、分析与无障碍验证说明
- [docs/COMPARE.md](docs/COMPARE.md)：三条差异化卖点与诚实短板的差异对照
- [dsh-market 社区讨论](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/discussions/28700)：0.18.x 三卖点、安装命令与 0.17 走查视频
- [docs/upstream-emergency.md](docs/upstream-emergency.md)：上游端点/Go 兼容异常时的应急与回退步骤
- [docs/DETAIL.md](docs/DETAIL.md)：英文插件详情（功能、数据流和限制）
- [docs/video-production.md](docs/video-production.md)：产品视频制作手册（光标遥测、鼠标跟随运镜、产品介绍分镜与剪辑流程）
- [docs/design/ui-standard.md](docs/design/ui-standard.md)：方正设计语言、信息层级、接入清单与无障碍评审清单
- [docs/compatibility.md](docs/compatibility.md)：DSH / dsh-go 版本兼容矩阵和验证范围
- [docs/privacy.md](docs/privacy.md)：隐私与数据流
- [docs/FAQ.md](docs/FAQ.md) / [docs/troubleshooting.md](docs/troubleshooting.md)：常见问题与故障排查
- [docs/experimental.md](docs/experimental.md) 与 [docs/versioning.md](docs/versioning.md)：实验特性边界与版本策略
- [docs/roadmap.md](docs/roadmap.md) / [ROADMAP.md](ROADMAP.md)：路线图与当前状态
- [CONTRIBUTING.md](CONTRIBUTING.md) / [SECURITY.md](SECURITY.md)：贡献与漏洞报告
- [English README](README.en.md)

## 收录授权

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库并展示其插件信息。

## 许可

[MIT](LICENSE)
