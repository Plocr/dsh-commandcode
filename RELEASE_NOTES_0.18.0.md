# Command Code for DSH 0.18.0 · 发行说明

发布时间：2027-01-01

包名：`@plocr/dsh-commandcode`（GitHub Release：`v0.18.0`）

社区讨论：[dsh-market Show and tell #28700](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/discussions/28700)（三卖点、安装命令与 0.17 走查视频）。

本版补上清单里最影响选择的三块：**dsh-TUI 终端 profile**、**模型选择器套餐/峰谷标注**、**输入框与完成轮的 ≈ 成本估算**；同时把首屏定位收窄为三件差异，补齐差异对照、兼容矩阵、上游应急页和 DSH 0.5 预发布 canary。

## 1. dsh-TUI 终端 profile

- 同一包安装到 `dsh-tui` profile 后，自动接入 [dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI) 的两个可选服务；普通 Web / headless profile 不注册、不受影响：
  - `tuiSettingsSections`：`/settings` 出现 **Command Code（非官方）** 页，提供一个 **API 密钥** secret 字段，写入 DSH 凭据库的当前 `targetApiKeyEnv`（默认 `COMMANDCODE_API_KEY`）；页面只显示是否已配置，不回显明文，不写进 profile 配置。
  - `commands`：注册 `/commandcode`（`/commandcode status` 等价），显示当前账号用量面板（account / plan / requests / cost / tokens / credits）；复用 `readUsage` + `describeUsage` + 报告价格表，丢弃原始错误详情，任何失败都返回固定文案，不抛异常、不泄漏密钥。
- `/model` 直接使用本插件发布的 Command Code 路由模型（如标准档的 `commandcode-goat-autosync/...`、Go 档的 `commandcode-go/...`；显示名可能是 `Command | goat`）。本版在隔离 `DSH_HOME` 中实装 `@deepseek-harness-tui/dsh-tui@0.22.2` + 本插件的 0.18.0 本地打包件，使用回环夹具实际走通：`/settings` 写入合成 Key → 显示 `已配置`；`/commandcode` 显示 Fixture 账户/套餐/请求/费用/Token/积分/5 小时窗口；`/model` 选到 `Command | goat` → `Fixture Reasoner` 并提示「模型已切换为 Fixture Reasoner」。
- **上游版本边界**：dsh-TUI 0.22.2 的 peer 声明只到 DSH `0.4.0-rc.2`，在 DSH `0.4.1-alpha.1` 上会被宿主兼容门禁拒绝；需要按宿主提示做 exact-version exemption（或等 dsh-TUI 发布适配版）。本插件自身的 `engines.dsh` 仍覆盖 `0.3.0-rc.2` 之后的 0.3/0.4。
- 独立的只读 `commandcode-tui` 仍然保留；它不是 dsh-TUI 的替代品。

## 2. 模型选择器标注补齐

- `ModelPickerLabel` 现在在原有 **额度倍率 / FREE / ZDR / 视觉 / 推理 / 上下文** 之外，新增：
  - **套餐档位**（`Go` / `GOAT` / `Pro` / `Max`）：生成路由按 provider 前缀映射；`commandcode-pool` 取 `managementState.data.plan`；未知/旧值不显示。
  - **峰谷徽标**（高峰/低谷，trigger 使用短版「峰/谷」）：只使用已解析的 `model.peak` / `quotaRate.peakKnown` 状态，倒计时进入 title；未知/过期不编造。
- 与侧栏/底栏既有的峰谷徽标与倒计时共存，不新增解释小字；套餐栏位不改变模型顺序或请求协议。

## 3. 输入框与完成轮的 ≈ 成本估算

- 新增两个公开客户端 slot 注册：
  - `conversation.composer.dock`：`commandcode-composer-cost`，在当前会话的输入框 dock 显示只读 `≈ $x` 估算。
  - `conversation.chat.turnTail`：`commandcode-turn-cost`，在完成轮 footer 显示当轮 `≈ $x`。
- 数据来自现有 `/session-usage` 桥接报告（`totals.estimatedCostUsd`、`byTurn`、`pricing.status`、`coverage`）；不是行为追踪，不保存提示词或工具内容：
  - `estimated` 显示 `≈ $x`；`partial` / 含未定价调用 / 覆盖不完整显示 `≈ $x+`，title/无障碍文案注明是目录估算、不是账单；
  - `unavailable`、无定价样本、金额缺失或为 0 时不显示，不把未知当 0；
  - 仅当该轮匹配当前 session/branch 的 turn 时显示 turn footer；共享 cache 按 session 去重，不参与流式刷新。
- 宿主 `readSessionUsage` 的 `rateOf` 扩展覆盖 `commandcode-go`、`commandcode-pool` 与 `commandcode-pool-*`（除原有 `commandcode-goat/pro/max-*`），使 Go 与组合路由也能计入估算；未定价的调用仍按 partial 处理。
- 边界：当前没有宿主 cost projection 可做流式轮内更新，因此要等一轮完成后刷新/显示；真实 UI 的 slot 契约在 DSH 0.3.0-rc.2 与 0.4.1-alpha.1 源码中核对，并通过 DOM 回归；完整真实模型回合的屏幕复核仍建议在发布后做一次。

## 4. 卖点收口、对照与分发首屏

- [README](../README.md) / [README.en.md](../README.en.md) 顶部改为：一句三卖点定位（按套餐隔离的多账户、OpenAI/Anthropic/Responses 三协议同组调用、dsh-go 原生面板）→ `dsh plugin --profile web add @plocr/dsh-commandcode@latest` → 一张概览截图；徽章、logo 移到首屏之后。
- `package.json` description 改为差异化三卖点，不再只写「把订阅接入 DSH」。
- 新增 [docs/COMPARE.md](COMPARE.md)：与 `Mars-Sea/dsh-commandcode-provider`、`xinhang725-code/dsh-commandcode` 对照三条差异，并如实列出社区规模/终端体验仍不如头部项；明确多账户默认关闭且缺双真实账号验收、Go 属非官方实验兼容。
- 新增 [docs/upstream-emergency.md](upstream-emergency.md)：上游 401/403/429、5xx、目录异常、Go 端点/条款变化时的止血、回退官方 Provider API、Go 快照人工核对、发布后 72h 观察清单。

## 5. 兼容矩阵、DSH 0.5 预警与贡献入口

- [docs/compatibility.md](compatibility.md) 增加「DSH 版本 → 插件版本 → 验证方式」表（0.3.0-rc.2 / 0.4.0-rc.1 / 0.4.0-rc.2 / 0.4.1-alpha.1 / latest-0.4.x），标明真实 Chrome UI 与仅 CI 无界面 smoke 的边界。
- 新增 [`.github/workflows/dsh-canary.yml`](../.github/workflows/dsh-canary.yml)：每日解析 npm 上最新的 DSH `>=0.4` 版本（包含 alpha/rc），跑构建检查、`npm test`、dollar 与 `verify:host --no-ui`；`install-dsh.mjs --spec latest-canary` 支持解析。新 0.5 alpha 出现时会先在 canary 报警；`engines.dsh` 未改，0.5 尚未声明兼容。
- [ROADMAP.md](../ROADMAP.md) / [docs/roadmap.md](roadmap.md) 新增真实验收缺口表：Android 真机、读屏（NVDA/VoiceOver/TalkBack）、双真实账号网关换号明确标为「不具备条件（需真实设备/真实账号；未在本机验证）」，不把 0.15 历史证据写成 0.17/0.18 通过。
- [CONTRIBUTING.md](../CONTRIBUTING.md) 补「30 分钟上手路径」与 good-first-issue 方向；仓库已开 issues #8（英文对照/应急文档翻译）、#9（TUI `/commandcode` 本地化）以及一条终端截图/走读文档方向。外部 PR 合并仍由社区决定，不声称已经发生。

## 6. 修复与安全细节

- 修改 Go「解除 Kill Switch」中文文案为「解除 Kill Switch（不恢复同意）」，与英文「does not restore consent」及实际行为一致：释放 kill switch 不会恢复已撤销的同意；若旧同意仍有效，账户仍为 Go 时可能重新注册，应急时应同时撤销同意。
- 修正 README 中关于 Go 适配器/官方 Provider API 路由的表述，避免与「没有另写适配层」矛盾。
- 本版所有测试、TUI 验收与截图均使用合成凭据 / 回环夹具；未读取或上传任何真实 API Key、账号数据或用户 profile。TUI 隔离实验只改了 `scratch/` 下的临时 home，并已清理。

## 7. 安装与升级

```sh
# Web / Desktop 主 profile
dsh plugin --profile web add @plocr/dsh-commandcode@0.18.0

# dsh-TUI 终端 profile（独立插件列表）
dsh plugin --profile dsh-tui add @plocr/dsh-commandcode@0.18.0
```

- 从 0.17.0 升级无需迁移：包名、配置键、`commandcode` 行 id、设置命名空间与凭据引用不变。
- dsh-TUI 0.22.2 在 DSH 0.4.1-alpha.1 上如被兼容门禁拒绝，先按 dsh-TUI 提示执行 exact-version exemption，或使用 dsh-TUI 适配版；插件本身仍支持 DSH 0.3.0-rc.2 之后的 0.3/0.4 声明范围。
- 旧的未 scoped `dsh-commandcode` 不要与 `@plocr/dsh-commandcode` 同时启用。

## 8. 验证

- 离线测试：**1015 tests / 136 suites / 1015 pass**。
- 构建：`verify:client` 通过（**781,882** bytes，gzip **174,142** bytes），CSS **167,088** bytes（gzip **23,813**）；`verify:dollar -- --allow-drift` 通过。
- 真实 DSH 0.4.1-alpha.1 隔离 profile：`verify:host -- --no-ui` **21 项**、完整真实 Chrome UI **74 项**通过（最终构建）。
- dsh-TUI 真实验收：隔离 `DSH_HOME` + `@deepseek-harness-tui/dsh-tui@0.22.2`（0.4.1-alpha.1 exact-version exemption）+ 0.18.0 本地打包件，实走 `/settings` 合成 Key 保存为已配置、`/commandcode` Fixture 用量面板、`/model` 选择 `Command | goat` 的 `Fixture Reasoner`；14 项 TUI 离线回归在 `tests/tui-profile.test.mjs`。
- `pack-dist`（101+ 文件、校验文件）、`smoke-install`、`check-release --tag v0.18.0`、`plugin-kit-check` 与 CI/Release 结果见发布后记录。
