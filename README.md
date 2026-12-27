<p align="center"><a href="README.en.md">English</a> | <strong>简体中文</strong></p>

<p align="center">
  <img src="assets/logo-native.png" width="112" height="112" alt="Command Code for DSH">
</p>

<h1 align="center">Command Code for DSH</h1>

<p align="center">在 DeepSeek Harness 中使用 Command Code 的订阅模型</p>

<p align="center">
  <a href="https://github.com/Plocr/dsh-commandcode/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Plocr/dsh-commandcode?style=flat-square&color=4B36D9&labelColor=18181B"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="DSH 0.4.0" src="https://img.shields.io/badge/DSH-0.4.0-4B36D9?style=flat-square&labelColor=18181B"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/License-MIT-3F3F46?style=flat-square"></a>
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

**凭据与联网搜索**

- API Key 可从环境变量读取，也可保存到 DSH 凭据库。设置页支持验证、更换、清除，以及通过浏览器完成 Command Code Studio 授权。
- 浏览器授权用于拿到一把新的 Command Code API Key，不是登录 DSH。已有可用密钥或环境变量时不需要再授权。点击「使用浏览器授权」会创建只绑定 `127.0.0.1` 的一次性回调和随机 state，并尝试打开默认浏览器，同时在设置页保留「打开 Command Code 授权页面」按钮；链接 15 分钟有效，离开设置页再回来仍可继续，也可以随时点「取消登录」。
- 可选的 `web_search` 和 `commandcode_usage` 工具复用同一份凭据。模型和额度读取默认关闭工具测试中的真实调用，诊断会明确提示可能消耗额度。

**连接恢复**

- 对可重试的网络错误和指定上游状态启用有界重试。
- 长上下文接近网关限制时，可按配置调用 DSH 的 pruner 收缩过大工具结果，并在网关拒绝时重试或压缩。相关阈值随宿主版本适配。

**插件更新**

- 设置页显示当前版本，点击「检查更新」由宿主查询 GitHub Releases 的最新正式版，比较 SemVer 后提示有新版本、已是最新、本地版本领先或查询失败。
- 检测只读，不会自动下载、安装、覆盖插件或修改配置。发现新版本时只提供发布说明和发行包的链接。

## 截图

深色主题：

![终端仪表概览](assets/workspace-0.12.0/dark/workspace-overview-terminal.png)

![侧栏和底栏的个性化设置](assets/workspace-0.12.0/dark/workspace-appearance.png)

![点击底栏 mini 查看用量详情](assets/workspace-0.12.0/live-desktop-quota-details.png)

![检查插件更新](assets/workspace-0.12.0/live-desktop-update-check.png)

浅色主题的设置页：

![浅色主题设置页](assets/workspace-0.12.0/light/workspace-settings.png)

仓库里还保留了分段看板、周期仪表、首次引导和浅色个性化页的截图，见 [`assets/workspace-0.12.0/`](assets/workspace-0.12.0)。

## 安装

要求 DSH `^0.3.0-rc.2` 或 `>=0.4.0-alpha.1 <0.5.0-0`。当前版本为 **0.12.2**。

从 GitHub 安装：

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.12.2
```

也可以下载 Release 里的 [dsh-commandcode-0.12.2.tgz](release/dsh-commandcode-0.12.2.tgz)，再执行：

```sh
dsh plugin --profile web add ./release/dsh-commandcode-0.12.2.tgz
```

在 DSH Desktop 的插件管理里安装本地包也可以。装好后从侧栏打开 **Command Code**。

## 开始使用

1. 打开侧栏的 **Command Code**，在「设置」里填写 API Key、点击「使用浏览器授权」，或设好 `COMMANDCODE_API_KEY` 环境变量。
2. 在「概览」选择 GOAT、Pro 或 Max。
3. 自动同步默认开启。「模型」里可以筛选需要的模型；改好了模型选择或推理配置后，点「创建 / 更新」发布到 DSH。
4. 回到对话，在模型选择器里选择已同步的 Command Code 模型。底栏 mini 和侧栏额度卡会按各自的设置显示。

## 兼容性

当前发布在 **DSH 0.4.0-rc.1** 上做了完整实装验证，测试环境包括实际 Desktop 和临时隔离 profile。`engines.dsh` 同时覆盖 0.3.0-rc.2 之后的 0.3 与 0.4 预发布版本；更细的版本测试结果放在 [发行说明](RELEASE_NOTES_0.12.2.md) 和 [CHANGELOG](CHANGELOG.md) 中。

DSH 0.4.0-rc.1 的 npm 包要求 Node `^24.22.3 || >=26.13.1`。本仓库在 Node 24.15.0 上做过临时兼容性验证，正式使用仍建议按 DSH 要求准备 Node 版本。本仓库不包含或修改 DSH 本身。

## 本地开发

```sh
npm install
npm test                 # 离线测试
npm run build:client     # 从 src/client/*.js 生成 lib/client.js
npm run verify:client    # 检查构建产物与源码同步
npm run verify:host      # 在临时 DSH_HOME 中做真实宿主测试
```

Host 代码在 `lib/`，客户端源码在 `src/client/`，`lib/client.js` 是拼接后的浏览器产物，不手工修改。新增或修改界面后先运行 `npm run build:client`。

`verify:host` 会启动临时 DSH Web profile，默认使用 PATH 里的 `dsh.cmd`，也可以用 `DSH_BIN` 指定 CLI。测试产生的文件放在 `scratch/`，该目录不进入发行包。

## 文档

- [CHANGELOG.md](CHANGELOG.md)：全部版本和修复记录
- [RELEASE_NOTES_0.12.2.md](RELEASE_NOTES_0.12.2.md)：本版浏览器授权修复、验证和升级说明
- [English README](README.en.md)

## 许可

[MIT](LICENSE)
