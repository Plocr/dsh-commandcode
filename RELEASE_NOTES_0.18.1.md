# Command Code for DSH 0.18.1 · 发行说明

发布时间：2027-01-01

包名：`@plocr/dsh-commandcode`（GitHub Release：`v0.18.1`）

0.18.1 是 0.18.0 的补丁版本，修复 **Go 多账户的同意门禁与路由激活**，并恢复 README 顶部的 logo / 徽章位置。包名、配置键、凭据引用、客户端 bundle 与 `engines.dsh` 保持不变。

## 1. 修复：多账户切到 Go 账号后 Go 不可用、同意弹窗消失

### 问题

当主凭据是 GOAT / Pro / Max，而多账户池中选中的是 Go 账号时，Go 兼容守卫仍读取主账号的用量报告，判定为非 Go：

- `/manage` 的 `go-compat status` 返回 `visible: false`，客户端不渲染「检测到 Go 订阅」同意弹窗；
- 没有 Go 同意记录时，组合路由注册被 `GO_PROVIDER_UNAVAILABLE` 拒绝，Go 模型不可用；
- `commandcode-go` 单路由的凭据解析也仍指向主账号引用。

### 修复

- `goAccountInfo()` 在多账户开启且当前档位为 Go 时，优先使用当前选中的已启用 Go 池账号报告；缓存缺失时用该账号的凭据引用做一次 fresh probe。未选中 Go 池账号时回退原主账号路径。
- 新增 `selectedGoPoolAccount()` 与 `goCredentialRef()`：`ensureGoRuntime()` 的 `resolveApiKey` / `hasCredential` 改用选中 Go 池账号的凭据引用，避免主账号与 Go 路由混用。
- 池账号用量刷新后，Go 档调用 `notifyGoRuntime()` 重新执行 guard 检查与运行态刷新。
- `/manage` 的 `go-compat enable` 在同意成功后 `await resyncAccountPool()` 再 `await activateAccountPool()`；dsh-go 原生 `nativeEnableGo()` 同样先 `await resyncAccountPool()` 等待池同步完成，再激活默认模型与会话，避免异步竞态造成激活早退。
- 多账户关闭、非 Go 档或池中没有启用的 Go 账号时保持主账号逻辑；kill switch、同意版本复审与撤销同意仍由 `GoCompatibilityGuard` 处理。

### 回归

`tests/management-host.test.mjs` 新增「主凭据为 GOAT、池中新增并选中 Go 账号」用例：`go-compat status` 返回 `visible: true` / `needsConsent: true`；`enable` 后 Go 路由与 `commandcode-pool` 复合路由注册成功。定向测试 **52 pass**。

## 2. README 与文档

- 中英文 README 顶部恢复「语言切换 → logo → 7 枚徽章 → 标题 → 三卖点定位 → 安装命令 → 首屏截图」顺序，并恢复文件末尾换行。
- 当前版本、安装命令、GitHub tag / tarball 示例与版本徽章更新到 0.18.1；0.18.0 发行说明保留为历史记录。

## 3. 验证

- 离线测试：**1016 tests / 136 suites / 1016 pass**
- 定向测试：**52 pass**
- `verify:client` 通过：`lib/client.js` 781,882 bytes（gzip 174,142 bytes），客户端源码未改
- CSS：167,088 bytes（gzip 23,813 bytes）
- 本机 DSH 0.4.1-alpha.1 隔离 profile：`verify:host -- --no-ui` **21 项通过**，完整真实 Chrome UI **74 项通过**
- `verify:dollar -- --allow-drift`：通过
- dsh-TUI 0.22.2 的真实终端验收记录保留自 0.18.0（本补丁未改 TUI 注册代码与客户端 bundle）
- CI 矩阵、GitHub Release 与 npm 发布结果以推送 `v0.18.1` 后的实际运行记录为准。

## 4. 安装与升级

```sh
# Web / Desktop 主 profile
dsh plugin --profile web add @plocr/dsh-commandcode@0.18.1

# dsh-TUI 终端 profile（独立插件列表）
dsh plugin --profile dsh-tui add @plocr/dsh-commandcode@0.18.1
```

- 从 0.18.0 升级无需迁移：包名、配置键、`commandcode` 行 id、设置命名空间与凭据引用不变。
- 宿主模块只在 DSH 进程启动时加载；升级后如旧进程仍表现为旧行为，请重启 DSH Desktop / 对应宿主。

### 已知边界

- 双真实账号网关换号（429 / quota / AUTH）仍未做端到端验收；本补丁的回归使用合成凭据与回环/假上游夹具。
- Android 真机与真实读屏设备本机不具备复验条件，本补丁未改变相关声明。
- Go 档仍为非官方实验兼容，需确认 Go 账号并显式同意；kill switch 与撤销同意行为未改变。
