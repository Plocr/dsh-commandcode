<p align="center">
  <a href="https://commandcode.ai">
    <img src="assets/commandcode-wordmark.png" width="632" height="213" alt="Command Code">
  </a>
</p>

<h1 align="center"><img src="assets/logo-native.png" width="46" height="46" alt="" align="absmiddle"> Command Code for DSH</h1>

<p align="center"><strong>把 Command Code 的订阅模型、额度与真实用量，收进一个安静、清晰的 DSH 工作区。</strong></p>

<p align="center">
  <a href="https://github.com/Plocr/dsh-commandcode/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/Plocr/dsh-commandcode?style=flat-square&color=4B36D9&labelColor=18181B"></a>
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img alt="DSH 0.4.0" src="https://img.shields.io/badge/DSH-0.4.0-4B36D9?style=flat-square&labelColor=18181B"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/License-MIT-3F3F46?style=flat-square"></a>
</p>

**Command Code for DSH** 将 Command Code 的 **GOAT / Pro / Max** 订阅接成 DeepSeek Harness 的原生模型供应商：聊天模型、上下文窗口、推理强度、真实 Token 用量、订阅额度和联网搜索在一起管理。插件只生成官方 `llm-pi-ai` 路由，不另造模型适配器，也不需要复制 API 密钥到配置里。

## 效果预览

### 第一次打开：四步、可跳过的使用教程

新用户第一次进入会看到清晰的四步引导：连接账户 → 选择档位 → 发布模型 → 开始对话。可随时跳过，之后从页眉「使用教程」重开；配置与安全提示始终可查。

![四步使用教程，深色](assets/workspace-0.12.0/dark/onboarding-quick-start.png)

### 一个工作区：概览、模型、用量、设置、个性化

![终端仪表，深色](assets/workspace-0.12.0/dark/workspace-overview-terminal.png)

三款可持久化仪表盘：**终端仪表**、**分段看板**和**周期仪表**。5 小时窗口、每周窗口、月度额度与实际用量各有清楚的层级；未知周期诚实显示为「—」，估算费用明确标注 ≠ 账单实收。

<p align="center">
  <img src="assets/workspace-0.12.0/dark/workspace-overview-segmented.png" alt="分段看板，深色" width="48%">
  <img src="assets/workspace-0.12.0/dark/workspace-overview-gauge.png" alt="周期仪表，深色" width="48%">
</p>

### 个性化：侧栏卡与底栏 mini 样式

侧栏额度卡有三款窄栏布局：**明细行 / 迷你仪表 / 三栏速览**；底栏 mini 用量可独立显隐，并在「个性化」里选择 **简洁文字 / 分段刻度 / 色点胶囊** 三种样式。设置页用真实读数样例逐款预览，选择即时生效并持久化。

![个性化：侧栏卡、底栏 mini 开关与样式，深色](assets/workspace-0.12.0/dark/workspace-appearance.png)

点击真实底栏 mini 打开的是只读 **「用量详情」**：三档周期的已用比例、积分用量／上限、重置倒计时、数据时间与手动刷新。它不是样式选择器；要换样式请到「个性化」。

![真实 Desktop 0.12.0：点击底栏 mini 打开的用量详情](assets/workspace-0.12.0/live-desktop-quota-details.png)

### 检查插件更新

设置 →「插件更新」显示已安装版本，点击 **检查更新** 由宿主只读查询 GitHub Releases 最新正式版，区分「发现新版本 / 已是最新 / 当前版本较新 / 暂无发布」，并显示检查时间。发现更新时只提供经过校验的发布说明与发行包链接；不会自动下载、安装、覆盖或重启插件，也不会发送 GitHub 令牌。DSH 官方插件管理器的版本检测面向 registry／固定 commit 的 Git 安装；本插件另外提供 GitHub Releases 来源，避免与 npm 上同名但无关的包混淆。

![真实 Desktop 0.12.0：点击检查更新后显示已是最新版本 v0.12.0](assets/workspace-0.12.0/live-desktop-update-check.png)

### 浅色主题，同样克制

<p align="center">
  <img src="assets/workspace-0.12.0/light/onboarding-quick-start.png" alt="四步使用教程，浅色" width="48%">
  <img src="assets/workspace-0.12.0/light/workspace-settings.png" alt="设置页，浅色" width="48%">
</p>

## 主要能力

- **三档订阅路由** — GOAT、Pro、Max 独立发布，切换不覆盖其他档位；按模型能力走 Anthropic Messages、OpenAI Responses 或 Chat Completions。
- **模型精选与诊断** — 搜索、筛选、收藏、隐藏、每模型上下文／输出上限、推理预设与自定义映射；真实目录刷新和连通性诊断。
- **账户用量** — 5 小时与每周窗口、月度额度、购买／赠送余额；侧栏卡、底栏 mini、概览仪表盘共享一个读取来源。中文界面把订阅 credits 统一称为「积分」，不混同为美元。
- **推理等级到 Max** — 所有扩展推理模型（包括 DeepSeek 与其他 OpenAI Chat 模型）都提供 Off / Low / Medium / High / **Max**。能原生处理 Max 的模型发送 `max`，其余模型安全降级到 `high`；非推理模型与旧版两级映射不伪造。
- **四种模型检索能力，一个密钥** — 聊天、额度读取、`commandcode_usage` 工具与可选择启用的 `web_search` 共用 DSH 凭据。密钥只写，不回显，不进入导出或 profile patch。
- **会话与任务用量** — 只读汇总 DSH 会话中上游报告的 Token、估算成本、按模型／子代理分支明细；不保留提示词或工具正文。大账户逐个读取并即时释放日志，达到预算明确标注数据不完整。
- **网络瞬断恢复** — 搜索网关 502/52x/429 等瞬态错误有界退避；支持 `retryPolicy` 的宿主为三条生成路由写入最多 8 次的耐心重连，默认开启可关闭；确定性错误不重试。
- **上下文与网关保护** — 到达比例时按宿主 pruner 收缩工具结果；溢出时按策略减少并重试。已适配 DSH 0.4.0-rc.1 的压缩压力公式，同时兼容 0.3 到 0.4 alpha 的旧公式。
- **一页管理偏好** — 设置页分「选项 / 高级与诊断」；支持 JSON 导入导出，导入前预览；错误有原因、重试与回滚，不把失败画成成功。

## 安装

要求 **DSH `^0.3.0-rc.2` 或 `>=0.4.0-alpha.1 <0.5.0-0`**。推荐直接使用 GitHub：

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode
```

或使用本次发行包 [dsh-commandcode-0.12.0.tgz](release/dsh-commandcode-0.12.0.tgz)：

```sh
dsh plugin --profile web add ./release/dsh-commandcode-0.12.0.tgz
```

在 DSH Desktop 中也可通过插件管理安装本地/打包来源；安装后打开侧栏 **Command Code**，按引导完成。

## 快速配置

1. **连接账户** — 工作区「设置」粘贴 API Key，或点「浏览器授权」。凭据只写入 DSH 凭据库；`COMMANDCODE_API_KEY` 环境变量可作后备。
2. **选择档位** — 「概览」选 GOAT / Pro / Max。
3. **发布模型** — 自动同步默认开启；也可在「模型」预览并点「创建 / 更新」。成功后会出现在 DSH 的模型选择器。
4. **开始对话** — 在 DSH 输入区选择 Command Code 模型。底部 mini 用量和侧栏卡自动刷新；外观都在「个性化」独立调整。

## 兼容与验证

| 项目 | 结果 |
|---|---|
| DSH 0.4.0-alpha.1 实际隔离宿主 | 0.12.0 深／浅主题各 **58 项**通过；包含插件更新卡、加载版本与只读空闲状态 |
| DSH 0.4.0-alpha.3 实际隔离宿主 | 从 npm 临时安装的 alpha.3 基础 **55 项**通过，验证新版清单兼容、真实加载、模型/用量/设置/个性化与插件更新卡；未改动用户安装 |
| DSH 0.4.0-rc.1 实际隔离宿主 | **0.12.0 最终 tarball 实装**：基础 **55 项**、深／浅各 **58 项**全部通过，每主题 **144 行**对比度通过；已直接覆盖最新正式候选版 |
| 离线测试 | **672** 项、94 suites，全量通过；包含更新检测版本比较、安全过滤、网络错误、真实 DOM 状态和宿主管理路由 |
| 真实对比度 | 深／浅主题各 **144 行**，全部通过 WCAG AA；新增插件更新标题、已安装版本、按钮和说明均已计算 |
| 底栏详情交互 | 真实 React DOM slot 回归覆盖比例、积分明细、重置倒计时、未知周期、刷新和 Escape；真实 Desktop 0.12.0 点击核验实际账户数据并截图。隔离临时 profile 无活跃会话 composer，因此宿主 smoke 不声称覆盖此弹层 |
| 当前运行 Desktop | DSH 0.4.0-alpha.1；0.12.0 同命名空间热重载并实际验证用量详情与检查更新；rc.1／alpha.3 用临时完整 npm CLI／临时 `DSH_HOME` 验证，不覆盖用户安装 |

> rc.1 的 npm 包声明 Node `^24.22.3 || >=26.13.1`。本次在 Node 24.15.0 上实际通过隔离验证，但正式生产建议使用 DSH 要求的 Node 版本。DSH Desktop 0.4.0-rc.1 安装器可从官方更新渠道获取；本仓库不捆绑或修改 DSH。

## 开发

```sh
npm test                 # 全部离线测试
npm run build:client     # 从 src/client 生成 lib/client.js
npm run verify:client    # 校验生成物
npm run verify:host      # 隔离真实宿主 smoke（可用 DSH_BIN 指向新版 CLI）
```

源码在 `src/client/`，Host 在 `lib/`；`lib/client.js` 是构建产物。发行包只包含运行所需代码、当前标识与 0.12.0 展示截图，不携带历史版本图片／日志或临时测试目录。

## 更新与故障记录

- [CHANGELOG.md](CHANGELOG.md) — 版本变化与修复索引
- [RELEASE_NOTES_0.12.0.md](RELEASE_NOTES_0.12.0.md) — 本版详细改动、兼容验证、迁移与残留说明

## English summary

**Command Code for DSH** brings Command Code GOAT / Pro / Max subscriptions into DeepSeek Harness as native model providers, with a five-tab workspace for models, real usage, quota, alerts and personalization. It offers a skippable quick start, three composer mini styles configured under Personalization, independent mini visibility, and Max on extended reasoning models with native use where supported and safe High fallback elsewhere.

In 0.12.0, clicking the mini opens read-only **Usage details** with live per-period usage, credits, limits, reset timing and manual refresh; styles remain under Personalization. Settings also adds a read-only **Plugin updates** card that checks the latest stable GitHub release, compares SemVer, reports up-to-date / newer / network states, and offers validated release links without installing or overwriting anything. The release also confirms the duplicate catalog-id fix for DeepSeek V4.1 Flash (#5) on the actual snapshot and verifies the bundle on **DSH 0.4.0-alpha.3**. See [release notes](RELEASE_NOTES_0.12.0.md) and [changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
