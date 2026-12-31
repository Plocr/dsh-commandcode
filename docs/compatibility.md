# 兼容性与验证范围 · Compatibility and verification scope

本文区分三件事：**声明支持**（`package.json` 的 `engines` 与宿主协议）、**已验证**（有可复查的实测记录）、**待验证**（尚未完成，不作为通过声明）。

**0.18.1 是当前版本（2027-01-01）**：补丁修复多账户在主账号非 Go、池中选中 Go 账号时 Go 同意弹窗消失与复合路由注册失败的问题。Go 兼容门禁与 `commandcode-go` 凭据改用选中的 Go 池账号；池用量刷新触发运行态刷新；同意启用后 Web 管理路径与 dsh-go 原生路径都重新同步并激活多账户路由；README 恢复 logo/徽章置顶与末尾换行。离线 **1016 tests / 136 suites / 1016 pass**（定向 `management-host` 52 pass）；`verify:client` 通过（781,882 bytes，gzip 174,142；CSS 167,088 bytes，gzip 23,813，客户端未改）；本机 DSH **0.4.1-alpha.1** 隔离 profile：`verify:host -- --no-ui` **21 项**、完整真实 Chrome UI **74 项**通过；dsh-TUI 0.22.2 真实终端验收为 0.18.0 记录（0.18.1 未改 TUI/客户端）；`verify:dollar -- --allow-drift` 通过。GitHub Actions / tag Release 由 `v0.18.1` 推送触发，结果以 GitHub/npm 实况为准。

**0.18.0（历史，2027-01-01 发布）**：新增 dsh-TUI profile 可选集成（`/settings` 写 API Key、`/commandcode` 当前账号用量、`/model` 选择已发布路由）、模型选择器套餐/峰谷标注、composer/完成轮 ≈ 成本估算；README 首屏收窄为三卖点 + 安装命令 + 截图，新增 [COMPARE](COMPARE.md)、[上游应急](upstream-emergency.md)、每日 DSH prerelease canary 与兼容矩阵。离线 **1015 tests / 136 suites / 1015 pass**；`verify:client` 通过（781,882 bytes，gzip 174,142；CSS 167,088 bytes，gzip 23,813）；本机 DSH **0.4.1-alpha.1** 隔离 profile：`verify:host -- --no-ui` **21 项**、完整真实 Chrome UI **74 项**通过；dsh-TUI 0.22.2 隔离实测 `/settings`、`/commandcode`、`/model` 通过（DSH 0.4.1-alpha.1 需上游 exact-version exemption）；`verify:dollar -- --allow-drift` 通过。`v0.18.0` tag Release workflow [run `53012383875`](https://github.com/Plocr/dsh-commandcode/actions/runs/53012383875) **14/14 job success**，main CI [run `53012353706`](https://github.com/Plocr/dsh-commandcode/actions/runs/53012353706) **12/12 job success**，npm 已发布 0.18.0。

**0.17.0（历史，2026-12-31 发布）**：统一方正设计语言、把「开始使用」改为概览内联清单、合并通知与提醒并把 ZDR 移到「设置 → 访问与隐私」、接入 DSH 官方统一辅助模型，并收口多账户按套餐分组与三协议组合路由；发布前修正候选模型只取已发布/实际可服务模型、Go 多账户真实同意门禁与撤销清理、旧宿主「开始使用」兼容。离线 **987 tests / 133 suites / 987 pass**；`verify:client` 通过（774,320 bytes，gzip 172,296；CSS 167,088 bytes，gzip 23,813）；本机 DSH **0.4.1-alpha.1** 隔离 profile 上 `verify:host -- --no-ui` **21 项**、完整 `verify:host`（真实 Chrome UI）**74 项**通过；`verify:dollar -- --allow-drift` 通过。0.16.2 在 DSH 0.4.0-rc.2 与 0.4.1-alpha.1 的宿主/浏览器验证记录保留；0.17.0 已发布（GitHub Release `v0.17.0`，publishedAt `2026-12-31T02:37:13Z`，tag commit `2c990cc69bace8afa0a17e4fcfa9b8762d138668`，资产 `plocr-dsh-commandcode-0.17.0.tgz` 2,705,220 bytes），tag Release workflow [run `52887029705`](https://github.com/Plocr/dsh-commandcode/actions/runs/52887029705)（Release / push，created `2026-12-31T02:32:20Z`，conclusion **success**）共 **14 个 job 全部 success**，其中 10 个 `verify` 矩阵 job 在 ubuntu-latest / windows-latest × DSH `0.3.0-rc.2`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`、`latest-0.4.x` 上各自运行 `npm test`、`npm run verify:host -- --no-ui` 等步骤（见 [ci.yml](../.github/workflows/ci.yml) 与本次 run 的 job 列表）。

**0.16.2（历史）**：按 API Key 对应的账户用量接口自动识别 Go / GOAT / Pro / Max 并自动切换配置档位；账户档位已确认时概览/设置只显示“已自动识别”，不再提供手动单选，仅在未确认时保留后备选择；保存新 Key 后先识别档位再自动同步。离线回归 **937 tests / 937 pass**，`verify:client` 通过（657,350 bytes）；DSH 0.4.0-rc.2 完整 `verify-host`（真实 Chrome UI）**58 项**通过。

**0.16.1（历史）**：修复 0.16.0 scoped 包名回归导致的客户端模块未激活（`lib/client.js` 注册 id 与 `package.json.name` 一致，`PACKAGE_NAME`/`ROW_CONFIG_KEY` 同步 scoped 名，`smoke-install` 与单测锁定），并适配 DSH 新发布的 **0.4.0-rc.2** 与 **0.4.1-alpha.1**：CI 矩阵加入两版（Node 24.22.3）；本地用隔离 profile + Node 24.22.3 对两版分别完成 `verify-host --no-ui` **21 项**与完整 `verify-host`（真实 Chrome UI）**58 项**通过，Cordis 生命周期/设置导航变化下加载、桥接、同步、凭据、额度、禁用/重启用正常。设置/概览档位选择器新增 **Go（实验兼容）**：`plan: 'go'` 走既有 `commandcode-go` 适配器（70 个已验证 Go 模型），不写官方 Provider API 路由；`individual-go` / `individual-go-v1` 映射为 `go` 档；仍需确认 Go 账户 + 设置页显式同意 + 非 kill switch。离线回归 **934 tests / 129 suites / 934 pass**，`verify:client` 通过（656,546 bytes）。

**0.16.0（历史）**：包名切换为 `@plocr/dsh-commandcode`，通过 `NPM_TOKEN` 发布到 npm（`latest: 0.16.0`，带 GitHub Actions provenance），并同步 GitHub Release `v0.16.0`；main CI [run `52342138752`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138752) **8/8 job success**，tag Release workflow [run `52342138476`](https://github.com/Plocr/dsh-commandcode/actions/runs/52342138476) **10/10 job success**（npm job 实际发布）。离线回归 **900 tests / 127 suites / 900 pass**，`verify:client` 通过（655,289 bytes），本地 packed `verify:host --packed --no-ui` **21 项通过**。0.16.0 已包含此前 post-0.15 main 的 Go provider（70 模型快照、2 次真实 `/v1/generate` 最小验收，默认关闭）、多账号 opt-in 宿主原型、成本/模型分析、TUI、隐私可靠性与 axe-core 5 视图 dark/light 扫描；这些不改变 0.15.0 发布时的历史记录。**0.15.0 已于 2026-12-28 发布**（GitHub Release `v0.15.0`，commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同；0.15.0 当年未发布 npm，npm job 为 success 但实际跳过）。0.15.0 的本地最终 tarball 隔离宿主验证已完成（DSH 0.4.0-rc.1 完整 58 项；0.3.0-rc.2 与 0.4.0-rc.1 `--no-ui` 各 21 项；dsh-go 官方检查器中英文各 10 views、0 fatal、4 原生贡献，试验宿主动作通过）；main CI（run `52197020355`）**8/8 job success**，tag Release workflow（run `52198160587`）**10/10 job success**。**真实 Desktop 会话 0.15 复验仍未完成**；**Android 真机 0.15 复验已于发布后补做**（vivo V2324A / Android 17 / dsh-go 2.3.3，详见 [Android 真机复验](design/android-verification.md)），覆盖范围见矩阵与 §3。

## 0. DSH 版本 → 插件版本 → 验证方式 / 证据（0.17.0 已发布证据；0.18.x 验证见顶部）

> `engines.dsh` 只是**安装兼容声明**，不等于每个版本都实测过。下表只列有可复查记录的版本；不在表内的 DSH 版本一律按「**声明兼容 / 未实测**」对待。

| DSH 版本 | 插件版本 | 验证方式 / 证据 | 结论边界 |
| --- | --- | --- | --- |
| `0.3.0-rc.2` | `0.17.0` | GitHub Release workflow [run `52887029705`](https://github.com/Plocr/dsh-commandcode/actions/runs/52887029705) 的 `verify` 矩阵：ubuntu-latest + windows-latest 各跑 `verify:host -- --no-ui`（无浏览器 UI；[ci.yml](../.github/workflows/ci.yml)）；该 run 14/14 job success（2026-12-31）。历史：0.15.0 最终 tarball 本地 `verify-host --packed --no-ui` 21 项 | 0.17.0 在该版本只有 CI 的无 UI 宿主 smoke；未在本机做真实 Chrome UI，也不等于真实 Desktop 会话 |
| `0.4.0-rc.1` | `0.17.0` | 同上 CI 矩阵（ubuntu + windows，每个 verify job 跑 `verify:host -- --no-ui`）。历史：0.15.0 最终 tarball 本地 `verify-host --packed --keep` 58 项、`--packed --no-ui` 21 项 | 0.17.0 在该版本未单独做真实 Chrome UI；58 项是 0.15.0 历史记录，不是 0.17.0 的浏览器验证 |
| `0.4.0-rc.2` | `0.17.0` | 同上 CI 矩阵（ubuntu + windows，每个 verify job 跑 `verify:host -- --no-ui`）。历史：0.16.x 本地隔离 profile 完整 `verify-host`（真实 Chrome UI）**58 项**、`--no-ui` **21 项**（见上方 0.16.2 / 0.16.1 记录） | 0.17.0 在该版本未单独做真实 Chrome UI；58 项是 0.16.x 历史包的记录 |
| `0.4.1-alpha.1` | `0.17.0` | 同上 CI 矩阵（ubuntu + windows，每个 verify job 跑 `verify:host -- --no-ui`）。**本地隔离 profile（真实 DSH 0.4.1-alpha.1）**：`verify:host -- --no-ui` **21 项**、完整 `verify:host`（真实 Chrome UI）**74 项**通过（[RELEASE_NOTES_0.17.0 §9](../RELEASE_NOTES_0.17.0.md)、[CHANGELOG](../CHANGELOG.md)） | 本地隔离 profile 不等于真实 Desktop 会话；未做真实设备 / 读屏 / 双真实账号网关验收（见 [roadmap](roadmap.md)） |
| `latest-0.4.x`（CI 浮动标签） | `0.17.0` | 同上 CI 矩阵的 ubuntu + windows verify job（`verify:host -- --no-ui`）；另有 package job 用 `latest-0.4.x` 隔离安装后跑 `verify:host -- --packed --no-ui`（打包 tarball 的宿主 smoke） | 浮动标签不固定到某一构建，只证明该次 run 当时解析到的版本；未做真实 Chrome UI / 真实 Desktop 会话 |
| `^0.3.0-rc.2` 或 `>=0.4.0-alpha.1 <0.5.0-0` 范围内的其他版本（如 `0.4.0-alpha.1`） | `0.17.0` | 仅 `package.json` `engines.dsh` 声明，无逐版本实测记录 | **声明兼容 / 未实测** |

**读法**：①「CI 矩阵」= 自动化无浏览器 UI 的宿主 smoke（`verify:host -- --no-ui`），只覆盖该次 run 的 ubuntu / windows runner；②「本地隔离 profile」= 开发机一次性 `DSH_HOME` + 真实 Chrome 的验证，不等同真实 Desktop 会话；③ 真实 Android 设备 / 读屏 / 双真实账号网关换号等仍缺，见 [roadmap](roadmap.md) 与 [Android 真机复验（0.15.0 历史）](design/android-verification.md)。

## 1. 宿主与客户端矩阵

| 组件 | 版本 | 0.14.0（历史） | 0.15.0（2026-12-28 已发布） | 说明 |
| --- | --- | --- | --- | --- |
| DSH Desktop（Windows，真实会话） | 0.4.0-rc.1 | 已实测 | 待验证（本轮未做真实 Desktop 会话） | 0.14.0 在真实 Desktop 会话和临时隔离 profile 中完成实装验证；记录见 [0.14.0 发行说明](../RELEASE_NOTES_0.14.0.md) 与 [CHANGELOG](../CHANGELOG.md)。0.15 的隔离宿主与 Actions 通过不等于真实 Desktop 会话验证。 |
| DSH Desktop（真实会话） | 0.4.0-alpha.1 | 已实测 | 待验证 | 开发期内使用中的 Desktop 旧版；0.15 以发布时矩阵为准。 |
| DSH 隔离宿主（npm 包，0.14 记录） | 0.4.0-alpha.3 | 已实测 | 待验证（本版未列该版本最终包记录） | 从 npm 临时安装完整包后做真实隔离宿主验证（0.14 沿用的兼容记录）。 |
| DSH 隔离宿主（最终 tarball） | 0.4.0-rc.1 | 已实测 | **已通过（本地隔离宿主）** | `node scripts/verify-host.mjs --packed --keep` **58 项全部通过**；`--packed --no-ui` **21 项通过**。不是真实 Desktop 会话。 |
| DSH 隔离宿主（最终 tarball） | 0.3.0-rc.2 | 仅 `engines.dsh` 声明；发行记录未单列实测 | **已通过（本地隔离宿主）** | `node scripts/verify-host.mjs --packed --no-ui` **21 项通过**。不是真实 Desktop 会话。 |
| DSH 0.3 线其他版本 | `^0.3.0-rc.2` 内未列出的版本 | 未逐个验证 | 待验证 | 声明范围不等于已逐版验证。 |
| DSH 0.4 后续版本 | `>=0.4.0-alpha.1 <0.5.0-0` 内未列出的版本 | 未逐个验证 | 待验证 | 0.4 预发布/补丁可能移动公开接口；不在上表内即未验证。 |
| dsh-go Android（本机引擎） | 2.3.3，Android 17，设备 M098FE（0.14 历史）/ vivo V2324A（0.15 发布后复验） | 已真机验证（M098FE） | **已通过（发布后补做；范围见 §3）** | 2026-12-28 在 vivo V2324A（Android 17）用 dsh-go 2.3.3 导入已发布 0.15.0 tarball（SHA-256 与 Release 一致）：重启后原生底栏、全部功能入口、精简用量面板、模型与档位面板、新手引导面板显示正常；空表单校验、Pro 档切换、同步/发布与恢复 GOAT 已实操。**随后使用用户提供的真实 GOAT API Key 完成真机保存、保存后自动刷新、真实账户用量读取与重启后底栏/凭据持久化**；保存当次输入框未即时清空（重开为 0/2000）作为 dsh-go 原生表单观察记录；浏览器授权路径、真实账单、Go 订阅/Go 账户与真实 Key 撤销/清除界面未在真机复验。详见 [Android 真机复验](design/android-verification.md)。 |
| dsh-go 官方检查器 / 测试宿主 | dsh-go 2.3.3 测试宿主；中英文视图 | 已实测（0.14 检查） | **已通过（官方检查器 + 测试宿主动作）** | 中英文各 **10 views / 0 fatal / 4 原生贡献**；试验宿主动作通过。 |
| dsh-go 其他版本 / 机型 | — | 未验证 | 待验证 | 原生贡献依赖 dsh-go 的 `dshGo` v1 协议；其他版本可能缺少对应能力。 |
| dsh-go 远程 / SSH / 中转宿主 | — | 不保证；按上游宿主能力降级 | 不保证 | 状态条、原生面板与引导仅针对本机引擎；远程场景请在主机侧配置 Key。 |

## 2. 运行时与声明范围

- **DSH 引擎声明**：`package.json` 的 `engines.dsh` 为 `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`。这是安装兼容声明，不是每个版本的通过证明；0.15.0 已于 2026-12-28 发布，以发布包内实际 `package.json` 为准。
- **Node**：本包声明 `engines.node >=20`。DSH 0.4.0-rc.1 的 npm 包要求 Node `^24.22.3 || >=26.13.1`；0.14.0 的临时兼容验证在 Node 24.15.0 上执行。0.15.0 的本地离线与隔离宿主验证在开发机环境执行（以实际运行输出为准）；main CI 的 Node 20 单元测试与 package job 均已通过（见 §3）。正式使用请按所装 DSH 的 Node 要求准备运行时。本仓库不包含或修改 DSH。
- **dsh-go**：由社区维护的 Android 客户端，不是 Command Code 或 DeepSeek 的官方产品。Android 2.3.3 对第三方插件原生设置页存在上游问题（[dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)），会显示“暂不支持在这里设置”；本插件不依赖该页面，Key 在原生「新手引导」面板内保存。上游修复后，标准 `apiKey` / `targetApiKeyEnv` 字段会被原生设置页识别。
- **npm 分发**：0.16.0 的包名是 `@plocr/dsh-commandcode`，已发布到 npm；安装 `dsh plugin --profile web add @plocr/dsh-commandcode@0.16.0`。npm token 通过 GitHub `NPM_TOKEN` 注入，scope 为 `@plocr`；无 scope 的 `dsh-commandcode` 在 npm 上仍为 **0.3.0**、维护者 **`code_tin`**，属于另一个项目，不要安装。0.15.0 及更早版本**没有发布 npm 包**（0.15.0 的 npm job 状态为 success，但实际跳过，日志为 “NPM_TOKEN repository secret is not configured; no fake publish was performed.”）。使用旧 GitHub/tgz 安装时可参考 [GitHub Release v0.15.0](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)，但升级到 0.16.0 应重新从 scoped 包安装；迁移时先卸载旧的 `dsh-commandcode` bundle，不要和新包同时启用。
- **宿主插件管理更新**：需要 DSH 宿主提供可用的 `pluginManager` 服务，且安装方式是**可写的 npm Registry 安装**。GitHub、tarball、本地包会返回“不是 npm Registry 安装”；插件管理只读或缺失时返回对应状态。实际替换与失败回滚由宿主完成，插件只转发请求并展示脱敏摘要；GitHub Releases 只读检查始终保留为后备。0.16.0 已具备真实 npm Registry 安装来源（临时 profile 实测 `dsh plugin add @plocr/dsh-commandcode@0.16.0`），但真实宿主 `pluginManager.updateBundle` 的 npm 端到端更新/回滚仍未实测；现有证据为 `host-update` bridge 1 项集成测试（`tests/plugin.test.mjs`，fake `pluginManager`）与 9 项适配层测试。
- **ZDR**：`x-cmd-zdr: 1` 通过 DSH 0.4 的 `llm-pi-ai/request-headers` waterfall 仅加到本插件生成 route 的每次推理请求上，不带往无关 provider 或模型发现请求。模型能力没有明确声明时保持 `unknown`；**全局开关开启时按用户选择仍发送请求头**，不表示模型支持 ZDR；显式 `off` 例外不发送。上游拒绝（包括 422）不会自动去掉请求头重试。DSH 0.4.0-rc.1 的本地最终 tarball 隔离宿主验证已通过；DSH 0.3 宿主未验证支持该扩展点，0.3 上不应假定 ZDR 生效。

## 3. 平台、CI 与发布（0.17.0 当前 / 0.16.0、0.15.0 历史）

### 0.17.0 已验证范围（发布后）

- **离线**：**987 tests / 133 suites / 987 pass**；`npm run verify:client` 通过（`lib/client.js` **774,320 bytes**，gzip 172,296；CSS **167,088 bytes**，gzip 23,813）；`npm run verify:dollar -- --allow-drift` 通过。
- **真实宿主（本地隔离 profile）**：本机 DSH **0.4.1-alpha.1** 上 `verify:host -- --no-ui` **21 项**、完整 `verify:host`（真实 Chrome UI）**74 项**通过（[RELEASE_NOTES_0.17.0 §9](../RELEASE_NOTES_0.17.0.md)）；不等同真实 Desktop 会话。
- **CI 与 Release**：tag Release workflow [run `52887029705`](https://github.com/Plocr/dsh-commandcode/actions/runs/52887029705)（Release / push，conclusion **success**）**14/14 job success**，其中 10 个 `verify` 矩阵 job 在 ubuntu-latest / windows-latest × DSH `0.3.0-rc.2`、`0.4.0-rc.1`、`0.4.0-rc.2`、`0.4.1-alpha.1`、`latest-0.4.x` 上运行 `npm test`、`npm run verify:host -- --no-ui` 等；另有 Node 20 unit job、package job（`latest-0.4.x` 的 `--packed --no-ui` 宿主 smoke）、GitHub Release 与 npm job 均 success。GitHub Release `v0.17.0` 为正式发布（非 draft / 非 prerelease，publishedAt `2026-12-31T02:37:13Z`，tag commit `2c990cc6…`），资产 `plocr-dsh-commandcode-0.17.0.tgz` **2,705,220 bytes**，另附 `.sha256` 与 `SHA256SUMS`。npm job 的 success 只表示该 job 成功，是否实际发布以 npm 页面为准，本文不代替其结论。
- **发布后仍待验证**：真实 Desktop 会话、真实读屏（NVDA / VoiceOver / TalkBack）、人工 WCAG、Android 真机 0.17.0 导入（仅有 0.15.0 的 [真机记录](design/android-verification.md)）、双真实账号网关换号、真实账单与 Go 完整错误矩阵；详见 [roadmap](roadmap.md) 的 0.17.0 验收缺口表。

### 0.16.0 已验证范围（历史）

- **离线**：**900 tests / 127 suites / 900 pass**；`npm run verify:client` 通过（`lib/client.js` **655,289 bytes**）；`node scripts/verify-host.mjs --no-ui` **21 项通过**。
- **真实宿主无障碍**：真实 DSH 0.4.0-rc.1 + 无头 Chrome + axe-core 4.14.1，overview / models / account / settings / appearance 五视图 × dark/light，WCAG A/AA 违规 0、serious/critical 0、**65 项检查/主题**；仍有 6 条 best-practice/8 节点建议、270 个 `color-contrast` incomplete/主题。自动扫描不等于真实读屏/人工 WCAG。
- **真实 Go 账户**：`planId=individual-go-v1` 只读分类为 `kind:'go', isGo:true`；官方匿名目录端点返回 144 个模型，按 CLI 1.100.3 筛出并冻结 70 个 Go 模型（`lib/go-models.js`）；经适配器 2 次最小真实 `/v1/generate`（reasoning/max-tokens、tool-call/ping）HTTP 200。仍默认关闭，纯文本/取消/错误体/图片/长输出/多轮/真实宿主 retry 未验收。
- **Android 真机**：0.15.0 实机记录仍是已发布的 0.15.0 验证，不是 0.16.0 包的重新验证；0.16.0 未改变 dsh-go 原生面板布局，但发布后没有重新做真机导入。
- **发布后真实验收**：`gh release view v0.16.0` 为正式发布（非 draft / 非 prerelease，publishedAt `2026-12-28T17:03:19Z`），附件 `plocr-dsh-commandcode-0.16.0.tgz` **2,245,929 bytes**，SHA-256 `b85e2f8da09e26a30a09b9e2ba524e5c82c8e9c8e8b27cf602f3d1bfc6477029`，另附 `.sha256` 与 `SHA256SUMS`；Release workflow 的 npm job 日志确认 `+ @plocr/dsh-commandcode@0.16.0` 与 Sigstore provenance。`npm view @plocr/dsh-commandcode@0.16.0` 显示 `latest: 0.16.0`、`gitHead: 834e547bbd17b8fa8ea3cbbf77f809adf2d5d393`、94 files、integrity `sha512-CjaInh8T4+jtMcTp...`；`npm pack @plocr/dsh-commandcode@0.16.0` 得到与 GitHub Release 附件**完全相同**的 SHA-256。干净目录 `npm install @plocr/dsh-commandcode@0.16.0` 成功（4 packages，模块导出 `apply`/`Config`、`PLUGIN_VERSION: 0.16.0`、20 exports，TUI bin shim 存在）；临时 profile 中 `dsh plugin --profile web add @plocr/dsh-commandcode@0.16.0` 成功，`dsh --dump-config` 正确解析 `name: '@plocr/dsh-commandcode'`/`id: commandcode`（profile 生成 `dsh.bundles` 包含 `@plocr/dsh-commandcode`）。真实 DSH Desktop 会话、真实读屏（TalkBack/VoiceOver/NVDA）、人工 WCAG、Web 宿主视频、onboarding 完成率、dsh-market 更新仍未做。

| 平台 / 流程 | 验证范围 | 0.14.0 状态 | 0.15.0 状态 |
| --- | --- | --- | --- |
| 本地隔离宿主（开发机，最终 tarball） | DSH 0.4.0-rc.1：`verify-host.mjs --packed --keep` 58 项；DSH 0.3.0-rc.2 与 0.4.0-rc.1：`--packed --no-ui` 各 21 项 | 0.14 有隔离宿主实测记录 | **已通过（本地隔离宿主）**；不是真实 Desktop 会话或真机；GitHub Actions runner 见下方两行（已通过） |
| Windows（DSH Desktop，真实会话） | 真实 Desktop 会话 + 临时隔离 profile：加载、设置工作区、同步、额度读取、浏览器授权回环、更新检测等 | 已实测 | 待验证（本轮未做真实 Desktop 会话） |
| Ubuntu / Linux（DSH Web / CLI，真实环境） | 真实桌面或真机上的 DSH Web / CLI | 未单独实测 | 待验证（未声明真实环境验证；GitHub Actions `ubuntu-latest` 已通过，但 runner 不等于真实 Desktop/设备） |
| GitHub Actions main CI（`ci.yml`） | ubuntu/windows × DSH `0.3.0-rc.2`、`0.4.0-rc.1`、`latest-0.4.x`（6 个 job）+ Node 20 + package，共 **8 个 job**：构建检查、离线测试、dollar 校验（`--allow-drift`）、宿主 smoke、dsh-go kit 检查、打包与安装 smoke | 无 | **已通过**：[run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355)，**全部 8 个 job success** |
| GitHub Actions tag Release workflow（`release.yml`） | 复用 CI gate、GitHub Release、npm job，共 **10 个 job** | 无 | **已通过**：[run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587)，**全部 10 个 job success**；npm job 为 success 但**实际跳过发布**（NPM_TOKEN 未配置，无假发布） |
| Android（dsh-go 本机引擎，真机） | 真机导入、插件详情、原生面板（0.15 精简用量面板/模型与档位/新手引导）显示与诊断；空表单校验、原生档位切换/发布与恢复；保存动作由官方测试宿主验证 | M098FE / Android 17 / dsh-go 2.3.3 已实测（0.14 界面） | **已通过（发布后补做，0.15.0 最终 tarball）**：V2324A / Android 17 / dsh-go 2.3.3 真机导入、详情、重启后底栏、全部功能入口、三块原生面板与空表单校验显示正常；Pro 档切换与同步/发布（105/105）、恢复 GOAT（86/86）实测。随后使用用户提供的真实 GOAT Key 完成真机保存、保存后自动刷新真实账户用量、重启后底栏/凭据持久化；保存当次输入框未即时清空（重开空白）与未覆盖的浏览器授权/真实账单/Go 订阅/Key 撤销边界见 [Android 真机复验](design/android-verification.md)。 |
| macOS | 未验证 | 未验证 | 待验证 |
| 远程 / SSH / 中转主机（dsh-go） | 按宿主能力降级，不承诺原生界面 | 不保证 | 不保证 |

说明：Actions job 全部 success 代表自动化测试、构建、宿主 smoke、打包与 Release 流程在 GitHub runner 上成功；本地隔离宿主验证是在开发机 SDK 测试宿主中用最终 tarball 实装完成。两者都**不等于真实 Desktop 会话、真实 Android 设备、真实账户的完整验证**。**真实 Desktop 会话 0.15 复验仍未做（待验证）**；Android 真机 0.15 复验已在发布后补做，随后又用用户真实 GOAT Key 完成真机保存、保存后刷新、真实账户用量与重启持久化；浏览器授权、真实账单、Go 订阅与 Key 撤销/清除仍未在真机复验。

### 发布与 Actions（0.15.0）事实

- **GitHub Release**：[`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0) 已发布，`publishedAt` 为 **2026-12-28T00:58:16Z**，非 draft / 非 prerelease；tag `v0.15.0` 指向 commit **`75e33851479cf056d1c9594aecfeffdc7d33445c`**，与 main 相同。
- **main CI**：[run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355)，全部 **8 个 job success**（ubuntu/windows × DSH 0.3.0-rc.2 / 0.4.0-rc.1 / latest-0.4.x，以及 Node 20、package）。
- **tag Release workflow**：[run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587)，全部 **10 个 job success**（复用 CI gate、GitHub Release、npm job）。npm job 虽为 success，但**实际跳过发布**；日志通知确认：“NPM_TOKEN repository secret is not configured; no fake publish was performed.”。
- **Release 资产**：
  - `dsh-commandcode-0.15.0.tgz` — **1,344,325 bytes**，SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`
  - `dsh-commandcode-0.15.0.tgz.sha256`
  - `SHA256SUMS`
- **分发结论**：0.15.0 目前**只在 GitHub Release 分发**；npm 仍未发布本项目版本。NPM_TOKEN、`dsh-commandcode` 包名归属与 `@plocr` scope 权属仍阻塞；npm 上的 `dsh-commandcode@0.3.0`（维护者 `code_tin`）与本项目无关。

### 本地验证补充事实

- **CI 的 dollar 步骤**：`npm run verify:dollar -- --allow-drift`：实时目录漂移输出 warning、不阻断发布；快照超过 **14 天**仍失败。本地 strict `npm run verify:dollar` 通过。
- **离线测试**：**796 tests / 114 suites / 796 pass**。细分：DOM **69**、plugin **83**（含 1 项 host-update bridge 集成测试）、dsh-go native **13**、account-pool **29**、go-compatibility **20**、zdr **27**、host-updates **9**、reliability **15**、dollar **14**。
- **本地隔离宿主与官方检查**：DSH 0.4.0-rc.1 `node scripts/verify-host.mjs --packed --keep` **58 项全部通过**；DSH 0.3.0-rc.2 与 0.4.0-rc.1 `--packed --no-ui` 各 **21 项通过**；官方 dsh-go kit check 中英文各 **10 views / 0 fatal / 4 原生贡献**，试验宿主动作通过。

## 4. 已记录的兼容边界

- **0.4.0-rc.1** 的上下文压缩策略与旧公式不同，插件按宿主实际解析出的配置形状选择策略；修改 DSH 版本后遇到长上下文行为变化时，先看 [troubleshooting](troubleshooting.md) 的长上下文一节。
- 模型请求依赖上游 `supported_endpoints` 与模型目录；某个协议通道没有可用模型时，同步不会为它生成路由，并在同步结果中说明原因。
- 浏览器授权回调固定绑定 `127.0.0.1`；插件运行在远程主机时，本机浏览器的回环回调不可达。请在远程主机的 DSH 中保存 Key 或设置环境变量，不要暴露回调端口。
- dsh-go 原生界面读取复用账户用量读取路径，最多每 60 秒刷新一次；失效时保留旧值并标记过期，清除 Key 后不再显示旧账户数据。0.15 真机复验实测了导入、插件详情、重启后底栏/入口、三块原生面板、空表单校验与档位/发布控制；后续已用用户提供的真实 GOAT Key 完成真机保存、保存后刷新、真实账户用量与重启持久化；浏览器授权、真实账单/Go 订阅与 Key 撤销/清除界面仍未真机验证，部分路径仍由官方检查器/测试宿主的合成凭据覆盖。
- **多账号 `lib/account-pool.js` / `lib/multi-account-router.js` / `lib/multi-account-host.js`**：0.16.x 起默认关闭的 opt-in 宿主集成原型已接线（`piAiProviders.register` 内部账号路由 + `llm.registerAdapter('commandcode-pool')` 组合 adapter + `/manage` `account-pool` actions；首包前 429/quota/AUTH 换号、usage 丢弃、输出后不重放、SERVER 不重试、凭据缺失零上游、禁用/目录变化对账）。0.17.0 已接入设置页账号池 UI、**按套餐分组**（Go 只和 Go 自动换号，GOAT / Pro / Max 各自成组，跨套餐只允许主动切换）、**OpenAI / Anthropic / Responses 三协议组合目录**与每账号 Go 独立适配器；**仍缺双真实账号网关 429/quota/AUTH 端到端验收**（现有为模拟 / 假上游测试）、账号级 usage/probe 边界与真实账单核对。详见 [experimental](experimental.md)、[多账号设计](design/multi-account.md)。**Go 档位实验兼容**：守门/同意/kill switch、`commandcode-go` runtime/adapter、设置页与 dsh-go 原生同意 UI、真实 Go 账户只读分类已核验；官方匿名目录端点筛出并冻结 70 个 Go 模型（`lib/go-models.js`），`models`/`modelCatalogReady:true` 已接线；真实 Go 账户（`individual-go-v1`）经适配器完成 2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call）均 HTTP 200，验证 NDJSON→StreamChunk、usage、finish 与 CLI headers；2026-12-29 补测纯文本 text-delta、长输出、多轮 tool-result、调用方取消、坏 Key 401、图片 fail-closed 与 1ms 超时。仍默认关闭 / 显式同意；仍未实测 402/403 `upgrade_required` / 429 quota 错误体、真实宿主 retry-coordinator 演练与 pause-turn 续跑；70 模型为绑定 `catalogVersion` 的冻结快照需人工更新。这些是 0.15.0 之后的 main 原型，**0.16.0 已纳入，0.17.0 已接入账号池 UI、按套餐分组与三协议组合**，但仍按实验边界说明。上游变更应急见 [upstream-emergency](upstream-emergency.md)。
- 0.15.0 发布包未包含、但 0.16.0 及之后已纳入：成本分析新增维度与 CSV 导出、价格快照过期提示、TUI、跨协议 Vision 审计、可靠性分类与诊断隐私、Android 真机截图/录屏、Web 宿主视频（0.16/0.17）等；完整未完成项见 [roadmap](roadmap.md)、[reliability](reliability.md) 与 [Android 真机复验](design/android-verification.md)，仍未做真实读屏、人工 WCAG 全扫描、Android 0.17.0 真机复验与双真实账号网关换号等。

相关文档：[版本策略](versioning.md) · [故障排查](troubleshooting.md) · [隐私与数据流](privacy.md) · [实验特性](experimental.md)
