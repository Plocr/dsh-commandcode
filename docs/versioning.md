# 版本与兼容策略 · Versioning policy

Command Code for DSH 使用 [SemVer 2.0.0](https://semver.org/) 风格的版本号：`MAJOR.MINOR.PATCH`，可带预发布后缀（如 `-rc.1`）或构建元数据。发布以 GitHub 仓库的 `vX.Y.Z` 标签、GitHub Release 附件与 npm `@plocr/dsh-commandcode` 对应版本为准；0.16.0 起 npm 包已发布到 `@plocr/dsh-commandcode`。无 scope 的 `dsh-commandcode` 在 npm 上仍是 **0.3.0**、维护者 **`code_tin`** 的另一项目，不属于本插件（见 [FAQ](FAQ.md) 与 [compatibility](compatibility.md)）。

## 1. 版本号含义

| 变更 | 版本位 | 说明 |
| --- | --- | --- |
| 向后兼容的缺陷修复、文档/测试修正、兼容矩阵内的宿主适配 | PATCH | 不改变已文档化的设置语义、导出格式或凭据引用默认值。 |
| 向后兼容的新功能、新设置字段、UI 调整、宿主兼容范围调整 | MINOR | 0.x 阶段 MINOR **可能**包含不兼容变更（见下），必须在 CHANGELOG 与发行说明中写明迁移方式。 |
| 不兼容的公开行为/设置/数据格式变更 | MAJOR | 0.x 阶段通常以 MINOR 发布并明确标注破坏性变更；到达 1.0.0 后严格按 SemVer 处理。 |

- 当前处于 **0.x** 阶段：SemVer 允许 MINOR 位携带破坏性变更。因此升级前请阅读 [CHANGELOG](../CHANGELOG.md) 与对应发行说明，不要仅凭版本号判断是否兼容。
- 预发布版本（`-alpha.N`、`-beta.N`、`-rc.N`）优先级低于同版本正式版；不推荐普通用户安装。插件内更新入口只展示 DSH 宿主 `pluginManager` 报告的兼容且未弃用版本，不再单独比较或提示 GitHub Release 的预发布/正式版。
- 插件「设置 → 插件更新」只经 DSH 官方 `pluginManager` 查询版本并执行替换，仅对可写的 npm Registry 安装可用。GitHub、tarball、本地安装会明确提示到 DSH 插件管理更新或重新安装；0.16.2 起已移除独立的 GitHub Releases 只读检查和版本下拉，不再维护本地 SemVer 更新比较。

## 2. 发布与验证

- 每个正式版在发布前应完成：离线测试、`verify:client`、`verify:dollar`、宿主 smoke、dsh-go 官方插件检查器（有原生改动时）、真机/真实 Desktop 复验（影响对应平台时）、CI 工作流实际运行（如启用），以及文档链接检查；结果写入发行说明与 CHANGELOG。0.15.0 的离线测试记录为 **796 tests / 114 suites / 796 pass**；本地最终 tarball 隔离宿主验证已通过（DSH 0.4.0-rc.1 完整 **58 项**；0.3.0-rc.2 与 0.4.0-rc.1 `--packed --no-ui` 各 **21 项**），dsh-go 官方检查器中英文各 **10 views / 0 fatal / 4 原生贡献**、测试宿主动作通过。**真实 Desktop 会话 0.15 复验仍未完成（待验证）**；**Android 真机 0.15 复验已在发布后补做**（vivo V2324A / Android 17 / dsh-go 2.3.3；真实 Goat Key 保存/刷新/账户用量/重启持久化及未覆盖的浏览器授权/真实账单/Go 订阅/Key 撤销边界见 [Android 真机复验](design/android-verification.md)）；本地隔离宿主与 Actions runner 验证不等同于真实 Desktop/设备。
- **0.18.1（当前版本，2027-01-01 发布）**：补丁修复多账户选中 Go 池账号时 Go 同意门禁误判主账号（GOAT / Pro / Max）导致同意弹窗消失与 Go 复合路由无法注册；Go 门禁与 `commandcode-go` 凭据改用选中 Go 池账号；池用量刷新与同意启用后重新同步并激活路由；README 头部恢复 logo / 徽章置顶。包名 `@plocr/dsh-commandcode`、`engines.dsh` 与客户端 bundle 未变；离线 1016 tests / 136 suites，定向 `management-host` 52 pass；验证与发布记录见 [RELEASE_NOTES_0.18.1.md](../RELEASE_NOTES_0.18.1.md)；实际 GitHub Release 与 npm 结果以对应工作流实况为准。
- **0.18.0（历史，2027-01-01 发布）**：新增 dsh-TUI profile 可选集成、模型选择器套餐/峰谷标注、composer/完成轮 ≈ 成本估算、README/package 卖点收口与 COMPARE/上游应急/canary；包名 `@plocr/dsh-commandcode` 与 `engines.dsh` 未变。验证与发布记录见 [RELEASE_NOTES_0.18.0.md](../RELEASE_NOTES_0.18.0.md)；已发布至 GitHub Release 与 npm 0.18.0。
- **0.17.0（历史，2026-12-31 发布）**：统一方正设计语言、内联「开始使用」清单、重建通知与隐私设置、接入 DSH 官方统一辅助模型并收口多账户按套餐分组与三协议组合路由；包名 `@plocr/dsh-commandcode` 与 `engines.dsh` 不变。离线/宿主验证和发布前检查记录见 [RELEASE_NOTES_0.17.0.md](../RELEASE_NOTES_0.17.0.md)；发布由推送 tag `v0.17.0` 触发，实际 GitHub Release 与 npm 结果以对应工作流实况为准。
- **0.16.0（历史）**：包名 `@plocr/dsh-commandcode`、版本 `0.16.0`，`publishConfig.access` 为 `public`。真实 npm token 已配置为 GitHub secret `NPM_TOKEN`，并限定 `@plocr` scope；tag `v0.16.0`（commit `834e547bbd17b8fa8ea3cbbf77f809adf2d5d393`）的 Release workflow [run `52342138476`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138476) **10/10 job success**，实际发布 `@plocr/dsh-commandcode@0.16.0`（带 Sigstore provenance），GitHub Release 附件 `plocr-dsh-commandcode-0.16.0.tgz` 2,245,929 bytes、SHA-256 `b85e2f8da09e26a30a09b9e2ba524e5c82c8e9c8e8b27cf602f3d1bfc6477029`。main CI [run `52342138752`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138752) **8/8 job success**。离线验证 **900 tests / 127 suites / 900 pass**；`verify:client` 通过（655,289 bytes）；本地 `verify:host --packed --no-ui` **21 项通过**；干净 `npm install`、`npm pack` 校验与临时 DSH profile `dsh plugin add @plocr/dsh-commandcode@0.16.0` 均成功。真实 Go `/v1/generate`、axe-core 等补充验证见 [RELEASE_NOTES_0.16.0.md](../RELEASE_NOTES_0.16.0.md)。仍有真实读屏、人工 WCAG、真实 Desktop 会话、Go 完整错误/取消/多轮矩阵、双真实账号 failover 等未完成项。
- **0.15.0 发布与 Actions（历史）**：0.15.0 已于 **2026-12-28** 发布为 GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)（`publishedAt` 2026-12-28T00:58:16Z，非 draft / prerelease；tag `v0.15.0` → commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同）。资产：`dsh-commandcode-0.15.0.tgz`（1,344,325 bytes，SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`）、`dsh-commandcode-0.15.0.tgz.sha256`、`SHA256SUMS`。main CI [run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355) **8/8 job success**（ubuntu/windows × DSH 0.3.0-rc.2 / 0.4.0-rc.1 / latest 0.4.x，Node 20、package）；tag Release workflow [run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587) **10/10 job success**（CI gate、GitHub Release、npm job）。npm job 虽为 success 但**实际跳过发布**（日志：“NPM_TOKEN repository secret is not configured; no fake publish was performed.”），0.15.0 仅在 GitHub Release 分发，npm 未发布。
- **CI dollar 步骤**：使用 `npm run verify:dollar -- --allow-drift`；实时目录漂移输出 warning、不阻断发布，价格快照超过 **14 天**仍失败；本地 strict `npm run verify:dollar` 通过。该容错不改变“快照需保持有效”的发布要求。
- **未完成验证的宿主或平台不得写成“已通过”**；矩阵中统一使用“待 X 发布验证”。`engines` 声明表示安装兼容范围，不等于验证记录。
- 补丁版本不提高已验证范围；如果 DSH 预发布或上游端点变化需要适配，通常在新的 MINOR 中调整并更新矩阵。
- 发行包不放旧版 tarball；历史发行物保留在 GitHub Release。

## 3. 宿主兼容策略（DSH / dsh-go）

- **DSH**：以 `package.json` 的 `engines.dsh` 为声明范围，以 [compatibility](compatibility.md) 的“已实测”记录为验证结论。DSH 0.3/0.4 预发布期间公开接口仍可能调整；不在矩阵内的版本不承诺通过。适配新宿主版本以 MINOR 发布为主，必要时调整 `engines.dsh` 下限并记录。
- **Node**：跟随所装 DSH 的要求；本包的 `engines.node >=20` 只是安装下限，不是 DSH 的系统需求替代品。DSH 0.4.0-rc.1 自身要求 Node `^24.22.3 || >=26.13.1`。
- **dsh-go**：社区 Android 客户端集成，属于尽力而为的宿主适配，不是 Command Code/DeepSeek 官方保证。原生贡献依赖其 `dshGo` v1 协议；仅本机引擎受支持，远程/SSH/中转不保证。dsh-go 版本变化可能需要随插件 MINOR 升级；未验证版本列在矩阵中。
- **宿主扩展点**：ZDR 依赖 DSH 0.4 的 `llm-pi-ai/request-headers` waterfall（只在 0.4.0-rc.1 契约上核实，0.3 未验证；不可用时不发送头）；宿主插件管理更新依赖宿主可用的 `pluginManager` 服务并仅针对可写的 npm Registry 安装。缺少扩展点时会降级/提示，不属于插件可用性保证。
- **插件更新检测**：只比较插件自身的正式 Release，不检查 DSH 或 dsh-go 版本；宿主兼容性请对照矩阵。宿主插件管理更新由宿主校验目标版本声明与 DSH 兼容性，失败时由宿主恢复旧版本。

## 4. 配置、数据与凭据兼容

- **设置命名空间** `commandcode`；配置字段以 `Config` schema 为准。新增字段提供默认值；删除或改变字段语义属于兼容性变更，需在 CHANGELOG 记录迁移方式。
- **偏好导出格式**：`format: "dsh-commandcode/preferences"`、`version: 1`。只包含白名单内的非密钥偏好；0.15.0 起白名单包含 `zdrEnabled` 与 `zdrModelExceptions`（均非密钥）。导入会拒绝不支持的格式/版本并先预览变更。格式变更时独立递增版本号。导出始终排除 API Key、凭据引用、端点地址与请求头。
- **profile 状态文件**（`<document>.commandcode-<hash>.json`、`.commandcode-search.json`）：属于内部状态，版本字段为 1；跨 MINOR 可能调整内部形状，不承诺手工编辑或第三方读取兼容。加载失败时保持插件可用，不覆盖不可识别的状态。状态文件不包含 API Key 或对话正文。
- **凭据引用**：默认 `COMMANDCODE_API_KEY`，`targetApiKeyEnv` 可配置；运行时每个插件配置只有一个活动引用。改变默认引用名属于兼容性变更，需要迁移说明；用户自选的引用名不受默认值变化影响。
- **生成的供应商路由**：路由键与显示名前缀属于插件内部约定；退役档位（如历史 Go 档位）的路由会被识别并清理，带有用户 `modelOverrides` 的路由会被保留并报告，而不是静默删除。切换档位后的清理只影响本插件生成的路由。
- **未知值处理**：上游返回缺失或形状变化的数据时，插件显示未知/不可用，不用 0 或估算伪装成真实值；这属于兼容性行为的一部分。

## 5. 弃用与移除

- 计划移除的公开功能、设置或宿主支持，会在可行时提前至少一个 MINOR 在 CHANGELOG/发行说明中标注弃用；安全问题允许立即移除并在发布后说明。
- 旧版 profile 跨大版本迁移时按对应版本的升级说明操作；不要在同一 profile 同时启用旧新两个同名包。
- 实验特性（如未来出现）不受稳定兼容承诺约束，可能在任何 MINOR 中变化或移除，见 [experimental](experimental.md)。ZDR 自 0.15.0 起已是默认关闭的正式功能，不属于实验开关；Go 档位实验兼容与多账号在 0.15.0 只有未接线的内部基础模块，未作为运行时功能交付，也不在支持范围。

## 6. 支持范围

- 安全与缺陷修复通常只面向最新正式版与当前 MINOR 线；更早版本视为不再支持，建议先升级再报告问题（见 [SECURITY](../SECURITY.md)）。
- 发行渠道：从 **0.16.0** 起支持 npm `@plocr/dsh-commandcode`、GitHub Release `.tgz`（`plocr-dsh-commandcode-<version>.tgz`）与 `github:Plocr/dsh-commandcode#vX.Y.Z`。npm Registry 安装可走宿主插件管理更新（0.16.0 的真实宿主端到端更新记录需单独补齐）；GitHub/tgz 安装继续使用只读 GitHub Releases 检查并手动升级。无 scope 的 `dsh-commandcode` 0.3.0（`code_tin`）与本项目无关，不能安装。

相关文档：[兼容性](compatibility.md) · [路线图](roadmap.md) · [CHANGELOG](../CHANGELOG.md)
