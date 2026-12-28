# Command Code for DSH 0.15.0

本版先把 dsh-go 的原生用量与档位操作做精简，同时补上分发、更新、ZDR 和信任文档。**P1 的多账号与 Go 实验兼容只完成了可测试的基础模块，尚未接入模型请求主路径；本说明不会把它们写成已交付。**

## dsh-go 原生界面

- **插件详情主要展示用量**：`cc-usage-panel` 现在可出现在插件详情、对话页签和「全部功能」中。面板由原来的混合明细精简为：
  - 一行三个额度百分比（5 小时、每周、月度）；
  - 一行「额度明细 · 积分」和三行用量/上限/重置倒计时；
  - 一行三个本期指标：调用次数、Token（输入/输出）、成本（积分 + 估算）；
  - 一行更新时间和账户/档位；
  - 只保留「模型与档位」「刷新用量」两个动作。
- **新手教程不再占用插件详情**：`cc-guide` 只保留在「全部功能」。首个原生表单项仍直接提供 API Key 输入和「保存密钥」；保存后由 DSH 凭据库写入、清空输入并立即刷新，密钥不进入面板数据、配置或导出文件。
- **新增「模型与档位」原生面板 `cc-models`**：从用量面板或引导进入，可切换 GOAT / Pro / Max，点「同步 / 发布模型」调用既有同步流程发布到 DSH，点「打开模型页」进入 dsh-go 的 `models` 页面。引导四步不再要求跳转网页版。
- 原生数据与动作在官方 dsh-go 测试宿主机验证：档位切换、同步发布、面板数据更新、`open panel` / `open models` 效果与四步原生提示均无 issue / violation。

## 宿主插件管理更新

- 设置页新增「宿主插件管理更新」区域：向 DSH 的 `pluginManager` 查询可更新的 npm 版本，支持选择版本并由宿主执行一键更新；失败结果与宿主恢复旧版本的状态会被摘要显示。
- 只对 **npm Registry 安装且可写** 的拷贝提供自动更新；Git、tarball、本地包会明确显示「不是 npm Registry 安装」。
- 原 GitHub Releases 只读检查保留为后备，不自动下载、覆盖或重启插件；这仍是当前 GitHub/tgz 安装的主要升级方式。

## ZDR（默认关闭）

- 新增 `zdrEnabled`（默认 `false`）与 `zdrModelExceptions` 配置；在「用量与提醒」页显示 ZDR 状态、全局开关和按模型例外编辑区（`模型=on` / `provider/模型=off`）。
- 通过 DSH 0.4 的 `llm-pi-ai/request-headers` waterfall，仅对本插件生成的 Command Code 路由按请求添加 `x-cmd-zdr: 1`，不发给无关 provider，也不发给模型发现请求。
- 模型能力没有明确声明时，界面只显示 ZDR 是否开启，不宣称模型支持 ZDR；全局开启时仍按用户选择发送请求头。显式 `off` 例外会阻止发送。
- 上游拒绝（包括 422）不会自动去掉请求头重试；模型选择器在 ZDR 实际启用时显示 `ZDR` 徽标，并带「ZDR 可能更贵，真实单价以 Studio 为准」提示。
- ZDR 字段已纳入便携配置导出/导入；密钥、凭据引用和端点地址仍不导出。

## CI、发布与信任文档

- 新增 GitHub Actions：
  - `ci.yml`：Ubuntu/Windows × DSH `0.3.0-rc.2`、`0.4.0-rc.1`、`latest-0.4.x`，Node 20 单元测试，以及 `build:client --check`、`npm test`、`verify:dollar`、`verify:host`、官方 dsh-go kit `check --load`、打包和隔离安装 smoke。
  - `release.yml`：tag 触发 CI 门禁、校验 tag/package 版本与 SHA-256、上传 `.tgz`/校验文件并创建 GitHub Release；只有配置了 `NPM_TOKEN` 才会尝试带 provenance 的真实 npm 发布，否则明确 skip，不做假发布。
- 刷新了官方积分换算快照并修复生成器会删掉 `modelPlanValue` 导出的回归；`verify:dollar` 与依赖它的测试现在通过。
- 新增中英文信任与兼容文档：英文 `docs/DETAIL.md`、兼容矩阵、隐私数据流、FAQ、故障排查、实验特性说明、版本策略、路线图、贡献指南、安全政策和 issue/PR 模板。
- `RELEASE_NOTES` 与版本引用更新到 `0.15.0`；本地徽章按当前 GitHub 数据刷新。

## 基础模块与明确未完成项

- **多账号**：`lib/account-pool.js` 实现了有顺序、按模型固定路由、冷却/未授权状态、重复请求选择保护和切换原因的记录（测试通过）；**未接入 `llm-pi-ai`**，因为当前每条 route 只有一个 key 引用，宿主在流调用开始就冻结凭据，插件无法在不接管请求/重试链路的情况下透明换号。
- **Go 实验兼容**：`lib/go-compatibility.js` 基于公开可核实的 `command-code@1.100.3` CLI 静态信息，提供默认关闭、显式同意、版本/请求头指纹变化需重确认、撤销和 kill switch，以及 `/v1/generate` 请求、CLI 头与 NDJSON 事件的纯函数；**没有注册独立的 `commandcode-go` provider，也不接入任何普通请求或付费套餐路径**。真实 Go 账户的聊天、工具调用、推理、取消、长输出与额度验收尚未执行。
- **成本/模型分析**：现有会话 Token/估算成本按模型和 7/30/90 天窗口汇总仍在；本版没有完成按日期/账户/轮次的新维度、耗时/失败重试统计和 CSV 导出。
- **TUI、模型显示名与实时价格自动维护、跨协议 Vision 审计、P2 截图/GIF/无障碍**：未在本版实现。
- **npm 分发**：`dsh-commandcode` 在 npm 的实际版本为 `0.3.0`、维护者为 `code_tin`；`@plocr/dsh-commandcode` 仍为 404，`npm whoami` 为 `ENEEDAUTH`，scope 权属无法由本机确认。因此本版**没有发布 npm 包**，也不能把 `package.json` 改成一个未确认权属的 scoped 包名。

## 验证

- 离线：**796 tests / 114 suites / 796 pass**。
- 官方 dsh-go `plugin-kit check --load`：manifest 0 issue，注册 4 个原生贡献，10 份视图 0 fatal（中英文各 5 份）；测试宿主验证档位切换、同步发布、引导四步与数据刷新，且面板数据不含密钥。
- DSH 隔离宿主：最终 tarball 在 DSH 0.4.0-rc.1 上通过 **58 项**完整 `verify:host --packed`；DSH 0.3.0-rc.2 与 0.4.0-rc.1 的 `verify:host --packed --no-ui` 各通过 **21 项**。
- Android 真机：本轮开始时 ADB 未检测到已连接设备，未完成 0.15 真机复验；这项没有沿用 0.14 的通过结论。

## 升级

- 使用 Release 的 `dsh-commandcode-0.15.0.tgz`，或 `github:Plocr/dsh-commandcode#v0.15.0`；手机端从本地导入前需先卸载旧的同名插件，再选择新 `.tgz`。
- 既有 API Key、模型选择、额度配置和界面样式不会清除；ZDR 默认为关闭，新配置项首次出现。
- 本地旧版 `0.14.0` tarball 已移除，GitHub 历史 Release 保留；`RELEASE_NOTES_0.14.0.md` 仍保留在仓库以维持历史文档链接。
