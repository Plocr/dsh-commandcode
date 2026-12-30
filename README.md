<p align="center"><a href="README.en.md">English</a> | <strong>简体中文</strong></p>

<p align="center">
  <img src="assets/logo-native.png" width="112" height="112" alt="Command Code for DSH">
</p>

<h1 align="center">Command Code for DSH</h1>

<p align="center">在 DeepSeek Harness 中使用 Command Code 的订阅模型</p>

<p align="center">
  <a href="https://github.com/Plocr/dsh-commandcode/releases/latest"><img alt="当前发行版" src="assets/badges/release.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/releases"><img alt="GitHub Release 资产累计下载（含校验文件，不是商店安装量）" src="assets/badges/downloads.svg"></a>
  <a href="https://github.com/Plocr/dsh-commandcode/stargazers"><img alt="GitHub stars" src="assets/badges/stars.svg"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="支持 DSH 0.3 与 0.4" src="assets/badges/dsh.svg"></a>
  <a href="https://github.com/ccch1mneyyy/dsh-Go"><img alt="dsh-go 原生界面" src="assets/badges/dsh-go.svg"></a>
  <a href="https://awesome-dsh-plugin.com/p/Plocr/dsh-commandcode/"><img alt="收录于 dsh-market 社区目录" src="assets/badges/market.svg"></a>
  <a href="LICENSE"><img alt="MIT 许可" src="assets/badges/license.svg"></a>
</p>

Command Code for DSH 是一个第三方 DSH 插件，用来把 Command Code 的 **GOAT / Pro / Max** 订阅接入 DeepSeek Harness。同步后的模型会出现在 DSH 的模型选择器里，模型请求仍由 Command Code 处理。

插件通过 DSH 自带的 `llm-pi-ai` 生成供应商路由，没有另写模型适配层。API Key 保存在 DSH 凭据库中，插件配置只记录引用名；导出设置时不会带走密钥。

## 功能

**模型管理**

- 按订阅档位同步模型，在「模型」里搜索、收藏、隐藏或重新选择要发布的模型。
- 为单个模型设置上下文窗口、输出上限和推理预设。扩展推理模型提供 `Off / Low / Medium / High / Max`；支持原生 Max 的模型发送 `max`，其余模型在网关层降级为 `high`。
- 同步前可预览新增、移除和变化的模型。模型列表或连通性有问题时，可以对已发布模型做诊断。

**用量与额度**

- 读取账户的 5 小时窗口、每周窗口、月度额度、购买余额和赠送余额。订阅额度用「积分」表示，美元只用于实际费用字段，或按官方模型价格表给出标注抓取日期的估算。
- 提供三套概览仪表盘：终端仪表、分段看板、周期仪表。侧栏有明细行、迷你仪表、三栏速览三种额度卡；个性化中可直接预览样式。
- 底栏 mini 支持简洁文字、分段刻度、色点胶囊三种显示方式，也可以单独隐藏。点击 mini 查看用量详情，包括各周期已用比例、积分用量和上限、重置倒计时与数据时间。
- 可为额度阈值、余额和模型变化开启通知。会话 Token 和估算费用按上游计数汇总，不保存对话正文。

**ZDR（零数据保留，默认关闭）**

- 「用量与提醒」页提供 ZDR 状态、全局开关和按模型例外（每行 `模型=on` 或 `provider/模型=off`）；模型选择器在 ZDR 实际启用时显示 `ZDR` 徽标。默认不发送 `x-cmd-zdr`。
- 全局开启后，即使模型能力没有明确声明，也会按你的选择发送 `x-cmd-zdr: 1`，但界面只显示「已开启」，不宣称模型支持 ZDR。按模型 `off` 例外会强制关闭。
- 请求头只加在每次推理请求上，不发给无关 provider 或模型发现请求；上游拒绝（包括 422）不会自动去掉请求头重试。**ZDR 可能更贵，真实单价以 Studio 为准。**

**凭据与联网搜索**

- API Key 可从环境变量读取，也可保存到 DSH 凭据库。设置页支持验证、更换、清除，以及通过浏览器完成 Command Code Studio 授权。
- 第一次打开时的「使用教程」第 1 步可以直接粘贴 API Key，或使用浏览器授权；保存后会立即更新连接状态并刷新用量，不必再跳到设置页。页眉的「使用教程」可随时重新打开引导。
- 浏览器授权用于拿到一把新的 Command Code API Key，不是登录 DSH。已有可用密钥或环境变量时不需要再授权。点击「使用浏览器授权」会创建只绑定 `127.0.0.1` 的一次性回调和随机 state，并尝试打开默认浏览器，同时在设置页保留「打开 Command Code 授权页面」按钮；链接 15 分钟有效，离开设置页再回来仍可继续，也可以随时点「取消登录」。
- 可选的 `web_search` 和 `commandcode_usage` 工具复用同一份凭据；`web_search` 默认关闭，开启后由当前 Command Code 账户执行（各档位一致，是否可用以实际调用结果为准）。当 `webSearch` 关闭时，插件会清除 profile 里残留的 `commandcode` 搜索选择，避免 DSH 报告配置的 provider 不可用。新手引导第 4 步与设置页可替换为其他可用的 DSH 搜索提供方（或自动选择），并调整仪表盘风格、额度显示与功能开关。**设置页开关点击即生效，无需再点保存。** 模型和额度读取默认关闭工具测试中的真实调用，诊断会明确提示可能消耗额度。
- Go 使用独立 `commandcode-go` 适配器：设置页只显示对 Go 有效的共享项，标准 `pi-ai` 路由专用的模型启用/重试/推理档位/接口地址等会隐藏；`maxContextWindow`、上下文保护和 ZDR 策略已同步到 Go 适配器。

**连接恢复**

- 对可重试的网络错误和指定上游状态启用有界重试。
- 长上下文接近网关限制时，可按配置调用 DSH 的 pruner 收缩过大工具结果，并在网关拒绝时重试或压缩。相关阈值随宿主版本适配。

**插件更新**

- 设置页只有一个「插件更新」入口：从 npm Registry 安装的拷贝通过 DSH 官方 `pluginManager` 检查并安装最新兼容版本，点击「更新到 vX」由宿主替换并在失败时恢复旧版本；更新期间插件可能卸载或重新加载。
- 不再维护额外的 GitHub Release 只读检查或版本下拉；GitHub/tgz 等非 npm 安装会提示当前安装来源不能在此自动更新，请在 DSH 插件管理中更新或重新安装 npm 包。
- 从 0.16.0 起 npm 包名为 **`@plocr/dsh-commandcode`**，由 `Plocr` 的 `@plocr` scope 发布；npm 安装后可直接在设置页一键更新。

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

深色主题：

![终端仪表概览](assets/workspace-0.12.0/dark/workspace-overview-terminal.png)

![侧栏和底栏的个性化设置](assets/workspace-0.12.0/dark/workspace-appearance.png)

![点击底栏 mini 查看用量详情](assets/workspace-0.12.0/live-desktop-quota-details.png)

![检查插件更新](assets/workspace-0.12.0/live-desktop-update-check.png)

浅色主题的设置页：

![浅色主题设置页](assets/workspace-0.12.0/light/workspace-settings.png)

仓库里还保留了分段看板、周期仪表、首次引导和浅色个性化页的截图，见 [`assets/workspace-0.12.0/`](assets/workspace-0.12.0)。

### 当前 main（post-0.15）真实宿主渲染（未进入冻结的 v0.15.0 tag）

以下截图由 `scripts/verify-host.mjs` 在隔离 profile、真实 DSH 0.4.0-rc.1 与无头 Chrome 中渲染当前 `main` 得到，数据来自回环测试夹具，不是真实账号数据，也**不是已发布的 v0.15.0 资产**。

深色主题（760px 断点）：

![当前 main 深色概览](assets/workspace-0.15-main/dark/settings-overview-760.png)

![当前 main 深色模型管理](assets/workspace-0.15-main/dark/settings-models-760.png)

浅色主题（760px 断点）：

![当前 main 浅色概览](assets/workspace-0.15-main/light/settings-overview-760.png)

![当前 main 浅色模型管理](assets/workspace-0.15-main/light/settings-models-760.png)

更多 330/390/480/760 宽度、overview/models PNG 与真实渲染对比度/键盘/按钮 JSON 见 [`assets/workspace-0.15-main/`](assets/workspace-0.15-main)；完整证据与方法见 [docs/design/visual-verification.md](docs/design/visual-verification.md)。

## 安装

要求 DSH `^0.3.0-rc.2` 或 `>=0.4.0-alpha.1 <0.5.0-0`。当前版本为 **0.16.2**，已适配 **DSH 0.4.0-rc.2** 与 **DSH 0.4.1-alpha.1**。

从 npm 安装：

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@0.16.2
```

或从 GitHub 安装：

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.16.2
```

也可以下载 Release 里的 `plocr-dsh-commandcode-0.16.2.tgz`，再执行：

```sh
dsh plugin --profile web add ./plocr-dsh-commandcode-0.16.2.tgz
```

在 DSH Desktop 的插件管理里安装本地包也可以。装好后从侧栏打开 **Command Code**。

从 0.15.0 或更早的未 scoped `dsh-commandcode` 安装迁移时，先卸载旧 bundle，再安装 `@plocr/dsh-commandcode`；不要在同一 profile 同时启用新旧包（两者声明同一 `commandcode` 行和设置命名空间）。DSH 凭据库中的 API Key 不受影响。

## 开始使用

1. 打开侧栏的 **Command Code**：第一次的引导可直接填写 API Key 或点击「使用浏览器授权」，之后可在「设置」里更换、验证或清除密钥，也可设好 `COMMANDCODE_API_KEY` 环境变量。
2. 输入并验证 API Key 后会自动识别账户套餐（Go / GOAT / Pro / Max）并切换到对应档位，概览会显示“已自动识别”，无需手动切换。Go 档使用实验兼容：需要账户确认为 Go，并在「设置 → Go 档位实验兼容（非官方）」阅读风险后显式同意启用；GOAT / Pro / Max 仍走官方 Provider API。
3. 自动同步默认开启。「模型」里可以筛选需要的模型；改好了模型选择或推理配置后，点「创建 / 更新」发布到 DSH。
4. 回到对话，在模型选择器里选择已同步的 Command Code 模型。底栏 mini 和侧栏额度卡会按各自的设置显示。

## 兼容性

本版在 **DSH 0.4.0-rc.2** 与 **DSH 0.4.1-alpha.1** 的隔离 profile 中完成宿主验证（含真实 Chrome UI）。`engines.dsh` 同时覆盖 0.3.0-rc.2 之后的 0.3 与 0.4 预发布版本；dsh-go 本机引擎按上方的原生插件协议做检查，不包含在 DSH Desktop 的宿主验证范围内。更细的版本测试结果放在 [发行说明](RELEASE_NOTES_0.16.2.md) 和 [CHANGELOG](CHANGELOG.md) 中。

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
- [RELEASE_NOTES_0.16.2.md](RELEASE_NOTES_0.16.2.md)：本版按 API Key 自动识别 Go / GOAT / Pro / Max 套餐并自动切换档位
- [RELEASE_NOTES_0.16.1.md](RELEASE_NOTES_0.16.1.md)：0.16.1 DSH 0.4.0-rc.2 / 0.4.1-alpha.1 适配、Go 档入口与客户端注册 id 修复
- [RELEASE_NOTES_0.16.0.md](RELEASE_NOTES_0.16.0.md)：0.16.0 scoped npm 分发、Go provider、多账号、分析与无障碍验证说明
- [docs/DETAIL.md](docs/DETAIL.md)：英文插件详情（功能、数据流和限制）
- [docs/compatibility.md](docs/compatibility.md)：DSH / dsh-go 版本兼容矩阵和验证范围
- [docs/privacy.md](docs/privacy.md)：隐私与数据流
- [docs/FAQ.md](docs/FAQ.md) / [docs/troubleshooting.md](docs/troubleshooting.md)：常见问题与故障排查
- [docs/experimental.md](docs/experimental.md) 与 [docs/versioning.md](docs/versioning.md)：实验特性边界与版本策略
- [docs/roadmap.md](docs/roadmap.md) / [ROADMAP.md](ROADMAP.md)：路线图与当前状态
- [CONTRIBUTING.md](CONTRIBUTING.md) / [SECURITY.md](SECURITY.md)：贡献与漏洞报告
- [English README](README.en.md)

## 许可

[MIT](LICENSE)
