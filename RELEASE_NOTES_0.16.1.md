# Command Code for DSH 0.16.1 · 发行说明

发布时间：2026-12-30  
包名：`@plocr/dsh-commandcode`（GitHub Release：`v0.16.1`）

本版修复 0.16.0 改 scoped 包名后浏览器端客户端模块无法激活的问题，适配 DSH 新发布的 **0.4.0-rc.2** 与 **0.4.1-alpha.1**，并在设置/概览的订阅档位中补上 **Go 档（实验兼容）** 的切换入口。

## 1. 修复 issue #7：侧栏入口、侧栏额度卡与底栏读数不显示

根因与排查结论一致：0.16.0 的 `package.json` 已改为 `@plocr/dsh-commandcode`，但生成的 `lib/client.js` 仍以旧包名 `dsh-commandcode` 调用 `window.__ModuleLoader__.load({ id })`；DSH 按包名建立客户端模块图，id 不一致时工厂不会被激活，所有客户端槽位都不挂载。

本版修复内容：

- `scripts/build-client.mjs` 从 `package.json` 的 `name` 生成 `window.__ModuleLoader__.load({ id })`，当前产物为 `id: "@plocr/dsh-commandcode"`，与 DSH 启动入口及模块图 id 一致。
- `src/client/bootstrap.js` 的 `PACKAGE_NAME` 同步为 `@plocr/dsh-commandcode`，`ROW_CONFIG_KEY` 随之使用 scoped 包名；构建脚本会校验该常量必须等于 `package.json.name`，避免以后改包名再次漂移。
- `scripts/ci/smoke-install.mjs` 从已安装包名推导期望的客户端模块 id，并解析生成产物里的注册 id 做严格比较。
- `tests/client.test.mjs` 断言客户端注册 id、`PACKAGE_NAME` 必须等于 `package.json.name`，并校验 `ROW_CONFIG_KEY` 派生关系。
- 内部桥接路由 `/api/dsh-commandcode`、设置命名空间 `commandcode`、profile 行 id `commandcode` 保持不变，已有配置与凭据不受影响。

修复后 DSH 0.4.0-rc.1、0.4.0-rc.2、0.4.1-alpha.1 上侧栏 Command Code 入口、侧栏额度卡、底栏 mini 读数与完整控制台恢复正常。

## 2. 适配 DSH 0.4.0-rc.2 与 0.4.1-alpha.1

- `package.json` 的 `engines.dsh` 仍为 `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`，覆盖两个新版本。
- CI 宿主验证矩阵新增 `0.4.0-rc.2` 与 `0.4.1-alpha.1`（Ubuntu / Windows × 各版本），Node 固定 `24.22.3`。
- 本地以 DSH Desktop 自带 Node 24.22.3 隔离安装并验证：
  - `@deepseek-ai/dsh@0.4.0-rc.2`：`verify-host --no-ui` 21 项通过；完整 `verify-host`（真实 Chrome、含界面与交互）**58 项通过**。
  - `@deepseek-ai/dsh@0.4.1-alpha.1`：`verify-host --no-ui` 21 项通过；完整 `verify-host` **58 项通过**。
- 覆盖插件行加载、WebServer 鉴权与信任栅栏、同步写入 `llm-pi-ai`、生成路由在 DSH 模型注册表可见、凭据写入/清除、浏览器授权回环、额度与通知、禁用/重启用、真实浏览器渲染与页面交互；两版运行期间无未捕获异常。`0.4.1-alpha.1` 的设置导航变化（“会话模式”）与 Cordis 生命周期调整不影响本插件。
- 未改变插件内部桥接路由、provider 行 key 与设置命名空间，升级无需迁移配置。

## 3. 设置/概览可选择 Go 档（实验兼容）

- 客户端档位选择器现在有四个选项：**Go、GOAT、Pro、Max**；宿主 `Config.plan` 接受 `go`，`individual-go` / `individual-go-v1` 账户映射到 `go` 档。
- `plan: 'go'` 的同步/预览不再调用官方 Provider API（Go 在该 API 上会返回 `403 upgrade_required`），也不写入 `commandcode-go-*` 标准路由；而是刷新既有的实验 `commandcode-go` 适配器并返回其已验证的 70 个 Go 模型快照。
- `/describe` 在 Go 档下把实验适配器作为唯一 target（`key: commandcode-go`）暴露：注册成功后概览显示 70 个模型；未启用时明确提示前往设置同意启用。
- Go 档仍保持安全边界：仅对已确认的 Go 账户可见设置页同意区；首次不预勾选、必须显式同意；受 operator kill switch 控制；不保存密钥；不编造 Go 档价格或额度（档位卡只给官方文档链接）。
- 该路径仍属**非官方实验兼容**，可能失效或带来账号风险；GOAT / Pro / Max 的官方 Provider API 路径不变。

## 4. 验证摘要

- 离线回归：**934 tests / 129 suites / 934 pass**（含新增的 Go 档 bridge/describe 与宿主同步测试）。
- `npm run verify:client` 通过（`lib/client.js` 656,546 bytes），`scripts/ci/pack-dist.mjs` 重新打包与 `scripts/ci/smoke-install.mjs` 隔离安装冒烟通过。
- DSH 0.4.0-rc.2 / 0.4.1-alpha.1 完整宿主验证各 58 项通过（详见第 2 节）。

## 5. 升级方式

- npm 安装：`dsh plugin --profile web add @plocr/dsh-commandcode@0.16.1`（或在 DSH 插件管理中使用宿主更新）。
- GitHub：`dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.16.1`。
- 本地包：下载 Release 附件 `plocr-dsh-commandcode-0.16.1.tgz` 后安装；DSH 凭据库中的 API Key 不受影响。

## 6. 已知边界

- Go 档实验兼容仍以 Go 模型快照绑定 `catalogVersion`，需随官方目录人工复核更新；402/403 `upgrade_required`、429/quota 实网错误体与真实宿主 retry 演练未在此版本新增验收。
- 真实 DSH Desktop 人工会话、真实读屏/人工 WCAG、macOS 仍未验证；本版宿主验证为隔离 DSH profile + 无头 Chrome（真实渲染与交互）。
- 0.15.x 及更早的未 scoped `dsh-commandcode` 安装仍需先卸载旧 bundle 再安装 scoped 包，不要同时启用。
