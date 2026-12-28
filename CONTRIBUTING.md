# 贡献指南 · Contributing

感谢愿意改进 Command Code for DSH。提交前请先读 [README](README.md)、[兼容矩阵](docs/compatibility.md) 与 [隐私](docs/privacy.md)；涉及安全问题请按 [SECURITY](SECURITY.md) 私下报告，不要公开提交带漏洞利用细节的 issue。

## 范围与底线

- 本项目是第三方 DSH 插件，不是 Command Code 或 DeepSeek 的官方仓库。请保持措辞准确，不声称官方认可。
- 不加入遥测、分析 SDK、广告、远程图片或第三方追踪；不记录 API Key、认证请求头或对话正文；不把密钥写入日志、配置、导出、状态文件、测试夹具或截图。
- 不提交绕过 Command Code 计费/授权/额度/上游条款的功能。实验方向按 [docs/experimental.md](docs/experimental.md) 的约束处理，默认不实现未获授权的能力。
- 变更应聚焦单一问题；不要混入无关格式化或依赖升级。

## 开发环境

- Node 版本按所装 DSH 的要求准备；本包 `engines.node >=20`（仅安装下限）。DSH 0.4.0-rc.1 自身要求 Node `^24.22.3 || >=26.13.1`。
- 源码结构：
  - `lib/`：宿主端 ESM 代码（插件入口、桥接、用量读取、模型同步、诊断、原生 dsh-go 适配、`host-updates.js` 宿主更新适配、`zdr.js` ZDR 策略，以及尚未接线的 `account-pool.js` / `go-compatibility.js` 基础模块）。
  - `src/client/`：浏览器端源码；`lib/client.js` 是由它拼接生成的产物，**不要手工修改**。
  - `tests/`：离线测试（`node:test`）与真实宿主 smoke；`scripts/`：构建、校验与 fixture；`locale/`：中英文文案；`docs/`：公开文档。
- 可选：本机已安装 DSH Desktop/CLI，用于 `verify:host` 与界面核对。

## 常用命令

```sh
npm install
npm test                      # 离线测试，默认不访问真实外部服务，不使用真实密钥
npm run build:client          # 从 src/client/*.js 生成 lib/client.js
npm run verify:client         # 确认构建产物与源码同步
npm run verify:dollar         # 校验美元折算表产物
npm run verify:host           # 在临时 DSH_HOME 中做真实宿主 smoke（可用 DSH_BIN 指定 CLI）
npm run verify:live           # 可选的真实网络/宿主验证；按需运行，不放进默认离线测试
```

- `verify:host` 默认使用 PATH 中的 `dsh.cmd`，可用 `DSH_BIN` 指向其他 CLI；临时文件写入 `scratch/`，该目录不进入发行包。
- `verify:live` 可能接触真实网络/账户端点，只在自己的环境按需运行，不要把输出（含账户名等）贴到 issue；不要用真实 Key 生成测试夹具。
- 测试使用合成凭据、隔离 `DSH_HOME` 或 fixture 服务；默认 `npm test` 必须保持离线可重复。
- CI 的 dollar 步骤使用 `npm run verify:dollar -- --allow-drift`：实时目录漂移只输出 warning、不阻断发布；快照超过 **14 天**仍失败。本地 strict `npm run verify:dollar` 通过；PR 中只跑 strict 命令即可，不要改成忽略过期。
- 0.15.0 当前离线套件为 **796 tests / 114 suites**（以实际 `npm test` 输出为准；最近细分为 DOM 69、plugin 83、dsh-go native 13、account-pool 29、go-compatibility 20、zdr 27、host-updates 9、reliability 15、dollar 14）。GitHub Actions main CI [run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355) **8/8 job success**、tag Release workflow [run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587) **10/10 job success**（npm job 虽 success 但实际跳过发布，日志确认 `NPM_TOKEN` 未配置、无假发布）。新增模块单测在 `tests/` 下独立可跑。
- 0.15.0 本地最终 tarball 隔离宿主验证已通过：DSH 0.4.0-rc.1 `verify-host.mjs --packed --keep` 58 项；DSH 0.3.0-rc.2 与 0.4.0-rc.1 `--packed --no-ui` 各 21 项；dsh-go 官方检查器中英文各 10 views / 0 fatal / 4 原生贡献，试验宿主动作通过。Actions runner 验证已全绿（见上），但这些都**不是真实 Desktop 会话或 Android 真机验证**；真实 Desktop 会话与 Android 真机 0.15 复验仍未做（待验证）。
- 0.15.0 已于 **2026-12-28** 发布为 GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)（`publishedAt` 2026-12-28T00:58:16Z，非 draft / prerelease；tag `v0.15.0` 指向 commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同）；资产 `dsh-commandcode-0.15.0.tgz`（1,344,325 bytes，SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`）、`dsh-commandcode-0.15.0.tgz.sha256`、`SHA256SUMS`。仅有 GitHub Release 分发，**npm 未发布**（NPM_TOKEN、包名归属与 `@plocr` scope 权属仍阻塞）。

## 代码与文档约定

- 不手工编辑 `lib/client.js`；修改 `src/client/` 后运行 `npm run build:client`，并提交产物与源码一致的构建结果（`verify:client` 通过）。
- 设置字段以 `Config` schema 为准，保持 `volatile()`；`apiKey` 为 `secret` 角色，`targetApiKeyEnv` 为 `credential-ref` 角色；保存路径只把 Key 写入 DSH 凭据库，失败时保留旧凭据。
- 账户与用量读取要保留“缺失不是 0”的语义：拿不到的数字显示不可用，不伪造进度或估算。
- 生成的供应商路由只清理本插件生成且不带用户 `modelOverrides` 的条目；退役档位路由要能被识别。
- ZDR：配置字段为 `zdrEnabled`（默认 `false`）与 `zdrModelExceptions`（`on`/`off`）；请求头只通过 `llm-pi-ai/request-headers` 加到本插件生成 route 的推理请求，不发给无关 provider 或模型发现；全局开启时能力未知的模型也按用户选择发送，但 capability 仍为 `unknown`，不得改成宣称 supported；422 不去头重试。相关设计见 [docs/design/zdr.md](docs/design/zdr.md)。
- 宿主插件管理更新：只经 DSH `pluginManager` 执行，仅限可写的 npm Registry 安装；GitHub/tgz 必须明确显示不是 npm Registry 安装并保留 GitHub Releases 只读后备；摘要不得返回安装日志、原始诊断或凭据。见 [docs/design/host-updates.md](docs/design/host-updates.md)。
- `lib/account-pool.js` 与 `lib/go-compatibility.js` 目前只是未接线的内部基础模块，不要把它们描述为已注册 provider、已接入请求路径或真实账户已验收；文档状态用“基础模块已实现，provider/运行时集成未完成”。见 [docs/design/multi-account.md](docs/design/multi-account.md)、[docs/design/go-compat.md](docs/design/go-compat.md)。Go 方向按 [docs/experimental.md](docs/experimental.md) 的非官方、默认关闭、显式同意、可能违反上游条款处理。
- 仍未实现的方向（成本分析新维度/CSV、价格快照自动过期、TUI、跨协议 Vision 审计、P2 截图/视频/无障碍）不要写成已完成；现状见 [docs/roadmap.md](docs/roadmap.md) 与 [docs/experimental.md](docs/experimental.md)。
- 新增或修改界面时同步更新 `locale/zh.json`、`locale/en.json` 或客户端文案表，检查可访问性（键盘操作、焦点归还、对比度）与深浅主题。
- 文档：新增/修改行为时更新相关 `docs/` 文档；相对链接必须指向存在的文件；中文为主，英文 `docs/DETAIL.md` 保持完整；不要在文档里粘贴邀请链接、联系方式或未脱敏数据。不要夸大验证状态：未跑的宿主/平台写“待验证”，不写“通过”。

## 测试要求

- 行为修复与新功能请附对应测试；只改文案/文档时至少跑 `npm test` 与 `verify:client`（若改动客户端产物）。
- 涉及真实宿主/原生界面的改动，在 PR 中写明实际跑过的命令、宿主版本、平台；涉及 dsh-go 的改动注明官方插件检查器（`@dsh-go/plugin-kit check --load`）结果与其版本，真机验证与模拟宿主验证分开写。
- 若测试依赖其他 agent 正在进行的 `package.json` 或 `lib/` 改动，请在 PR 里标明依赖范围。

## 提交 Issue

- **Bug**：使用仓库的 Bug 模板，给出最小复现：插件版本、DSH 或 dsh-go 版本、操作系统/设备、安装来源（Release `.tgz` / `github:`）、订阅档位、操作步骤、期望与实际结果、脱敏后的错误分类与截图。
- **功能请求**：使用 Feature 模板，先说明使用场景与现状限制；多账号与 Go 档位实验兼容已有基础模块但未接线，请直接引用对应设计文档；ZDR 已在 0.15.0 接入（默认关闭），问题按 Bug/用法反馈；成本分析新维度/CSV、TUI 等未实现方向见路线图，不重复开新方向。
- 不要在 issue/PR 中粘贴：API Key、`Authorization` / `x-api-key` 头、Cookie、完整对话、工具参数、附件内容或未脱敏日志。截图请遮挡账户名、邮箱与密钥。
- 安全漏洞走私下的 [SECURITY](SECURITY.md) 渠道，不公开提交细节或 PoC。

## Pull Request 流程

1. 从 `main` 拉分支，做最小范围修改；确认没有提交密钥、`node_modules`、`.npm-cache`、`scratch/` 与临时 tarball。
2. 本地运行与改动相关的检查（见上），在 PR 描述中写明命令与结果；UI 改动附深浅主题与中英文截图（脱敏）。
3. 填写 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md)；关联 issue；列出兼容性影响（DSH/dsh-go/Node）、设置或导出格式变化、隐私影响。
4. 维护者审核后合并；发布版本、CHANGELOG、README 版本引用、发行说明、tag 与 Release 由维护者在发布流程中处理，贡献者无需自行发版。

## 许可

本项目使用 [MIT](LICENSE)。提交贡献即表示同意按相同许可发布。
