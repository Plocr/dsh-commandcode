# 安全策略 · Security policy

## 支持范围

| 版本 | 安全修复 |
| --- | --- |
| 0.15.x（最新版本，发布后） | 支持；修复进入最新正式版 |
| 0.14.x（上一个 MINOR） | 视影响与可行性尽力修复；优先建议升级 |
| 0.13.x 及更早 | 不再支持，请先升级到最新版再复现 |

只支持 GitHub Release `.tgz` 与 `github:Plocr/dsh-commandcode#vX.Y.Z` 安装来源。0.15.0 已于 **2026-12-28** 发布为 GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)（tag commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同；资产 `dsh-commandcode-0.15.0.tgz` 1,344,325 bytes，SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`，另附 `.sha256` 与 `SHA256SUMS`）。0.15.0 **未发布 npm 包**：NPM_TOKEN 未配置，tag Release workflow 的 npm job 实际跳过发布；npm 上的 `dsh-commandcode` 实际为 **0.3.0**、维护者 **`code_tin`** 的另一项目（`@plocr/dsh-commandcode` 为 404，`npm whoami` 为 ENEEDAUTH），不在本仓库支持范围。详细版本规则见 [docs/versioning.md](docs/versioning.md)。

## 私下报告漏洞

**请通过 GitHub Security Advisory 私下报告**：

- 打开 <https://github.com/Plocr/dsh-commandcode/security/advisories/new>（仓库 **Security → Advisories → Report a vulnerability**），填写复现、影响与受影响版本。
- 如果无法使用 GitHub，可发送邮件至 **`[SECURITY_EMAIL]`**（维护者在发布前替换为真实私密邮箱；本文不填写虚构地址）。

请不要先开公开 issue、讨论区或 PR 透露漏洞细节或 PoC。请在修复发布并协调后再公开。

### 报告应包含

- 受影响的插件版本、精确组件（`lib/`、`src/client/`、原生 dsh-go 界面、设置桥接等）、宿主与版本（DSH Desktop/Web、dsh-go 客户端的版本与平台）。
- 复现步骤、前置条件、实际影响、最小化的合成验证（不要使用真实账户或他人的数据）。
- 已脱敏的日志/截图/错误信息（移除 API Key、`Authorization`/`x-api-key`、Cookie、账户名、邮箱、对话正文与工具参数）。
- 可选：受影响的设置或导出字段、建议的修复思路。

### 不要发送

- 真实 API Key、生产账户凭据、他人隐私数据或完整对话内容。若怀疑密钥已经泄露，请先在 Command Code 账户侧撤销/轮换该 Key，再报告插件侧原因。
- 针对第三方服务、他人设备或公网目标的大规模利用、拒绝服务或数据窃取内容。

## 报告后会发生什么

- 我们按 GitHub Security Advisory 的私密协调机制确认、评估并修复；会尽量告知进展，但不承诺固定响应时限或时间表。
- 修复发布后，会在 CHANGELOG/发行说明与 Advisory 中说明；是否在致谢中署名为可选项。
- 报告 Command Code 服务、DeepSeek Harness/dsh-go 客户端本身的问题时，请分别联系对应项目的维护者；本仓库只处理插件代码及其文档中承诺的能力。dsh-go Android 2.3.3 第三方设置页显示“暂不支持在这里设置”是已知上游功能问题（dsh-go issue #4015），不属于安全漏洞。

## 安全设计要点与已知边界

- **凭据**：API Key 保存在 DSH 凭据库，设置页/原生新手引导保存后不回显；插件配置只保留引用名；偏好导出（0.15.0 起包含非密钥的 ZDR 开关与模型例外）仍排除密钥、凭据引用、端点与请求头。浏览器授权通过 `127.0.0.1` 回环、随机 state、一次性尝试、15 分钟有效与常量时间比较完成，密钥先验证再替换旧值，不进入日志或状态响应。
- **诊断**：错误详情截断为 300 字符并脱敏已知密钥与认证类请求头；`tools` 诊断只检查返回的工具调用，不执行工具。
- **ZDR**：`x-cmd-zdr: 1` 仅通过 DSH 0.4 `llm-pi-ai/request-headers` 加到本插件生成 route 的推理请求上，不发给无关 provider 或模型发现；默认关闭，显式 `off` 不发，全局开启时能力未声明模型也按用户选择发送且 capability 保持 `unknown`；上游拒绝（含 422）不自动去头重试。ZDR 服务能力/计费以上游为准，详见 [docs/design/zdr.md](docs/design/zdr.md)。
- **宿主插件管理更新**：仅由用户在设置页触发，经 DSH `pluginManager` 对**可写的 npm Registry 安装**查询/替换；插件不直接安装包，结果只返回脱敏状态/摘要（不返回安装日志、原始诊断、token 或密钥）；GitHub/tgz 安装明确显示不是 npm Registry 安装并继续使用 GitHub Releases 只读检查。详见 [docs/design/host-updates.md](docs/design/host-updates.md)。
- **隐私**：插件不上传遥测或分析数据给作者；详见 [docs/privacy.md](docs/privacy.md)。
- **按设计而非漏洞**：插件需要在本地 DSH 进程中使用凭据访问 Command Code；浏览器授权要求同机回环，不支持远程回环；GitHub Releases 检查为只读，不自动下载或执行发布资产；一键替换只发生在用户确认且宿主支持的可写 npm Registry 安装上。公开仓库中的示例 Key 必须为占位符；测试只用合成凭据。
- **未接线模块**：`lib/account-pool.js` 与 `lib/go-compatibility.js` 是未接入请求路径的基础模块；Go 模块不联网且默认关闭，不构成已发布的 Go 运行时能力；若报告相关问题请说明是模块级还是集成路径。

相关文档：[docs/privacy.md](docs/privacy.md) · [docs/compatibility.md](docs/compatibility.md) · [CONTRIBUTING.md](CONTRIBUTING.md)
