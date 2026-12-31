# 贡献指南 · Contributing

感谢愿意改进 Command Code for DSH。提交前请先读 [README](README.md)、[兼容矩阵](docs/compatibility.md)、[差异对照](docs/COMPARE.md)、[UI 设计标准](docs/design/ui-standard.md) 与 [隐私](docs/privacy.md)；涉及 Go 档 / 上游变化的应急流程见 [上游变更应急](docs/upstream-emergency.md)；涉及安全问题请按 [SECURITY](SECURITY.md) 私下报告，不要公开提交带漏洞利用细节的 issue。

## 范围与底线

- 本项目是第三方 DSH 插件，不是 Command Code 或 DeepSeek 的官方仓库。请保持措辞准确，不声称官方认可。
- 不加入遥测、分析 SDK、广告、远程图片或第三方追踪；不记录 API Key、认证请求头或对话正文；不把密钥写入日志、配置、导出、状态文件、测试夹具或截图。
- 不提交绕过 Command Code 计费/授权/额度/上游条款的功能。实验方向按 [docs/experimental.md](docs/experimental.md) 的约束处理，默认不实现未获授权的能力。
- 变更应聚焦单一问题；不要混入无关格式化或依赖升级。

## 30 分钟上手路径

目标：在本地把仓库跑起来，并知道自己的改动该跑哪些验证。无需先理解全部架构；首次安装依赖会久一些，其余步骤按顺序执行即可。

1. **克隆并进入仓库**（Node 版本：本包 `engines.node >=20` 是安装下限；宿主验证推荐 **Node 24.22.3**，与 CI 一致；DSH 0.4.0-rc.1 自身要求 Node `^24.22.3 || >=26.13.1`）

   ```sh
   git clone https://github.com/Plocr/dsh-commandcode.git
   cd dsh-commandcode
   node --version
   ```

2. **安装依赖**

   ```sh
   npm install
   ```

3. **跑离线测试**（默认不访问真实外部服务、不使用真实 Key）

   ```sh
   npm test
   ```

4. **构建客户端产物**（修改 `src/client/` 后必须执行；`lib/client.js` 是生成产物，不要手改）

   ```sh
   npm run build:client
   npm run verify:client   # 确认产物与源码同步
   ```

5. **宿主 smoke（隔离；需要本机有 DSH CLI）**

   ```sh
   npm run verify:host -- --no-ui   # 无浏览器 UI，较快
   npm run verify:host              # 完整验证：本机有 Chrome/Edge 时跑真实 Chrome UI
   ```

   - **隔离说明**：`verify:host` 不会碰你的 `DSH_HOME` 或凭据，而是在 `scratch/verify-host/` 下创建一次性 profile（`scratch/verify-host/home`）与临时 Chrome profile；`scratch/` 不进入发行包。可用 `DSH_BIN` 指向其他 DSH CLI（默认 Windows 为 `dsh.cmd`、其他平台为 `dsh`）；`--no-ui` 跳过浏览器 UI；浏览器 UI 依赖本机 Chrome（Windows 也识别 Edge）或 `CHROME_BIN`，找不到时会跳过浏览器 UI；`--packed` 用打包后的 tarball 在一次性 profile 中安装并做宿主 smoke；`--keep` 保留现场便于排查。
   - 不要用真实 Key / 真实账户跑默认验证；`npm run verify:live` 是可选的真实网络/宿主验证，只在本人环境按需运行，输出（含账户名等）不要贴到 issue，也不要拿真实 Key 生成测试夹具。

6. **提交前自检**（按改动范围）
   - 文档改动至少跑 `npm test`；客户端改动跑 `npm run build:client` 与 `npm run verify:client`；行为修改补对应测试；涉及真实宿主/原生界面在 PR 写明实际跑过的命令、DSH / dsh-go 版本与平台。
   - 更多约定见下方「代码与文档约定」「测试要求」「Pull Request 流程」；状态边界以 [docs/roadmap.md](docs/roadmap.md)、[docs/compatibility.md](docs/compatibility.md) 与 [docs/experimental.md](docs/experimental.md) 为准。

## 开发环境

- Node 版本按所装 DSH 的要求准备；本包 `engines.node >=20`（仅安装下限）。DSH 0.4.0-rc.1 自身要求 Node `^24.22.3 || >=26.13.1`。
- 源码结构：
  - `lib/`：宿主端 ESM 代码（插件入口、桥接、用量读取、模型同步、诊断、原生 dsh-go 适配、`host-updates.js` 宿主更新适配、`zdr.js` ZDR 策略，以及默认关闭、按 opt-in 接线的 `account-pool.js` / `go-compatibility.js` 基础模块；边界见 [docs/experimental.md](docs/experimental.md)）。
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
- 当前 0.18.1 离线套件为 **1016 tests / 136 suites / 1016 pass**（以实际 `npm test` 输出为准）；定向 `management-host` 52 pass；`verify:client` 781,882 bytes（gzip 174,142），CSS 167,088 bytes（gzip 23,813，客户端未改）。DSH 0.4.1-alpha.1 隔离 profile：`verify:host` 74 项 + `--no-ui` 21 项通过；dsh-TUI 0.22.2 验收为 0.18.0 记录（0.18.1 未改 TUI/客户端 bundle）；`verify:dollar -- --allow-drift` 通过。
- 发布前验证与历史 0.15–0.17 的 CI、宿主、TUI 和真机记录见 [RELEASE_NOTES_0.18.1.md](RELEASE_NOTES_0.18.1.md)、[RELEASE_NOTES_0.18.0.md](RELEASE_NOTES_0.18.0.md)、[docs/compatibility.md](docs/compatibility.md) 与 [docs/design/android-verification.md](docs/design/android-verification.md)。本地隔离宿主不等同于真实 Desktop、真机或真实账户；0.18.1 的 GitHub Actions / tag 发布由推送 `v0.18.1` 触发，结果以实际运行为准。

## 代码与文档约定

- 不手工编辑 `lib/client.js`；修改 `src/client/` 后运行 `npm run build:client`，并提交产物与源码一致的构建结果（`verify:client` 通过）。
- 设置字段以 `Config` schema 为准，保持 `volatile()`；`apiKey` 为 `secret` 角色，`targetApiKeyEnv` 为 `credential-ref` 角色；保存路径只把 Key 写入 DSH 凭据库，失败时保留旧凭据。
- 账户与用量读取要保留“缺失不是 0”的语义：拿不到的数字显示不可用，不伪造进度或估算。
- 生成的供应商路由只清理本插件生成且不带用户 `modelOverrides` 的条目；退役档位路由要能被识别。
- ZDR：配置字段为 `zdrEnabled`（默认 `false`）与 `zdrModelExceptions`（`on`/`off`）；请求头只通过 `llm-pi-ai/request-headers` 加到本插件生成 route 的推理请求，不发给无关 provider 或模型发现；全局开启时能力未知的模型也按用户选择发送，但 capability 仍为 `unknown`，不得改成宣称 supported；422 不去头重试。相关设计见 [docs/design/zdr.md](docs/design/zdr.md)。
- 宿主插件管理更新：只经 DSH `pluginManager` 执行，仅限可写的 npm Registry 安装；GitHub/tgz 必须明确显示不是 npm Registry 安装，并引导到 DSH 插件管理或重新安装。0.16.2 起没有 GitHub Releases 只读后备；摘要不得返回安装日志、原始诊断或凭据。见 [docs/design/host-updates.md](docs/design/host-updates.md)。
- `lib/account-pool.js`、多账户宿主/组合路由与 Go 实验适配器已经接入，但仍默认关闭且需满足各自同意/确认条件；不要写成默认启用、官方授权或已完成全量真实验收。文档状态以代码、测试和 [docs/experimental.md](docs/experimental.md) 的未验证边界为准。
- 剩余未验证方向包括真实双账号网关换号、Go 完整错误/取消/多模态矩阵、真实读屏与人工 WCAG、真实账单对账以及逐版本真实 Desktop/设备复验；不要写成已完成。现状见 [docs/roadmap.md](docs/roadmap.md)、[docs/compatibility.md](docs/compatibility.md) 与 [docs/experimental.md](docs/experimental.md)。
- 新增或修改界面时同步更新 `locale/zh.json`、`locale/en.json` 或客户端文案表，检查可访问性（键盘操作、焦点归还、对比度）与深浅主题。
- 文档：新增/修改行为时更新相关 `docs/` 文档；相对链接必须指向存在的文件；中文为主，英文 `docs/DETAIL.md` 保持完整；不要在文档里粘贴邀请链接、联系方式或未脱敏数据。不要夸大验证状态：未跑的宿主/平台写“待验证”，不写“通过”。

## 适合 good-first-issue 的方向（建议，不代表已有 issue）

以下方向中已有三个 open 的 good-first-issue 可先查看，**仍不表示已有外部 PR 或已合并**：

- [#8 Add English docs for COMPARE and upstream incident response](https://github.com/Plocr/dsh-commandcode/issues/8)
- [#9 Localize dsh-tui /commandcode usage panel](https://github.com/Plocr/dsh-commandcode/issues/9)
- [#10 Add reproducible dsh-TUI terminal walkthrough and fixture screenshots](https://github.com/Plocr/dsh-commandcode/issues/10)

想动手前请先在对应 issue 确认方向与范围；维护者是否接受以实际评审为准。

1. **文档**：校对 `docs/` 的相对链接与术语一致性（例如区分「Go 档位实验兼容」与「dsh-go」、核对验证状态措辞），或把常见问题补进 [docs/FAQ.md](docs/FAQ.md) / [docs/troubleshooting.md](docs/troubleshooting.md)。涉及能力/验证状态时以实际代码、测试与 [差异对照](docs/COMPARE.md)、[兼容矩阵](docs/compatibility.md)、[上游变更应急](docs/upstream-emergency.md) 为准，不写未核实的声称。
2. **翻译**：核对 `locale/zh.json` 与 `locale/en.json` 的键覆盖与英文语感，保持「非官方 / 默认关闭 / 未验证 / 实验特性」等边界措辞准确；英文 `docs/DETAIL.md` 保持完整对应。不要为了提高可读性删掉风险或限制说明。
3. **小 UI**：按 [UI 设计标准](docs/design/ui-standard.md) 修一个范围明确的可访问性或布局小问题（如 `aria-label`、`title` 悬停提示、窄屏换行、焦点归还、深浅主题对比），或给一个小型视图补 DOM 测试。修改界面需同步更新 `locale/` 或客户端文案表，跑 `npm run build:client` / `verify:client` 与相关测试，并在 PR 中附中英文、深浅主题的脱敏截图。

## 测试要求

- 行为修复与新功能请附对应测试；只改文案/文档时至少跑 `npm test` 与 `verify:client`（若改动客户端产物）。
- 涉及真实宿主/原生界面的改动，在 PR 中写明实际跑过的命令、宿主版本、平台；涉及 dsh-go 的改动注明官方插件检查器（`@dsh-go/plugin-kit check --load`）结果与其版本，真机验证与模拟宿主验证分开写。
- 若测试依赖其他 agent 正在进行的 `package.json` 或 `lib/` 改动，请在 PR 里标明依赖范围。

## 提交 Issue

- **Bug**：使用仓库的 Bug 模板，给出最小复现：插件版本、DSH 或 dsh-go 版本、操作系统/设备、安装来源（Release `.tgz` / `github:`）、订阅档位、操作步骤、期望与实际结果、脱敏后的错误分类与截图。
- **功能请求**：使用 Feature 模板，先说明使用场景与现状限制；多账号与 Go 档位实验兼容已接入但仍是默认关闭的实验特性，请先阅读 [docs/experimental.md](docs/experimental.md) 与对应设计文档；ZDR 是默认关闭的正式功能；其余方向与已验证边界见路线图与兼容矩阵。
- 不要在 issue/PR 中粘贴：API Key、`Authorization` / `x-api-key` 头、Cookie、完整对话、工具参数、附件内容或未脱敏日志。截图请遮挡账户名、邮箱与密钥。
- 安全漏洞走私下的 [SECURITY](SECURITY.md) 渠道，不公开提交细节或 PoC。

## Pull Request 流程

1. 从 `main` 拉分支，做最小范围修改；确认没有提交密钥、`node_modules`、`.npm-cache`、`scratch/` 与临时 tarball。
2. 本地运行与改动相关的检查（见上），在 PR 描述中写明命令与结果；UI 改动附深浅主题与中英文截图（脱敏）。
3. 填写 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md)；关联 issue；列出兼容性影响（DSH/dsh-go/Node）、设置或导出格式变化、隐私影响。
4. 维护者审核后合并；发布版本、CHANGELOG、README 版本引用、发行说明、tag 与 Release 由维护者在发布流程中处理，贡献者无需自行发版。

## 许可

本项目使用 [MIT](LICENSE)。提交贡献即表示同意按相同许可发布。
