# Command Code for DSH 0.14.0

补齐两端的新手引导，并让配置留在 dsh-go 原生界面里完成：**dsh-go「新手引导」面板直接提供 API Key 输入与保存**，**网页版新手引导第 1 步也可直接粘贴 Key 或使用浏览器授权**。离线测试 **687 tests / 95 suites / 687 pass**；`lib/client.js` 567881 bytes。

## dsh-go 原生直接配置

插件详情、全部功能和用量面板的「新手指南」都可以打开新的 `cc-guide` 面板。面板使用 dsh-go v2 原生表单，直接包含：

- **API 密钥** 单行输入框（`bind: data.apiKey`，必填，最多 2000 个字符，显示 `实际字数/2000` 计数器）。
- **保存密钥** 提交按钮：宿主调用既有 `saveApiKey()`，按与设置页完全相同的校验规则写入 DSH 凭据库（默认引用名 `COMMANDCODE_API_KEY`）。成功后返回 `patch` 清空输入框，并立即刷新引导/状态条/用量面板数据；引导会从「尚未配置 API Key」切换为「已连接：账户 · 档位」。
- **刷新用量** 按钮和四步说明：连接账户、选择档位、发布模型、开始对话。全部内容留在 dsh-go 内，**不再跳转网页版**。
- 输入内容只存在于 App 的表单草稿与单次提交的 `event.value` 中；面板数据模型只返回空字符串 `apiKey: ''` 和连接状态，不把 Key 回写到数据、状态或日志。保存失败按空值、非法字符、凭据库不可用分别显示本地化错误。
- 凭据写入后，插件监听 DSH 的 `credentials/reference-updated` 事件自动刷新；旧宿主没有该事件时也可点「刷新用量」。
- 普通 DSH 没有 `dshGo` 时回调保持休眠，不注册面板、不启动计时，也不发网络请求。

插件同时在 `Config` 中按 dsh-go 作者文档声明了标准的 `apiKey`（`role('secret')`）与 `targetApiKeyEnv`（`role('credential-ref')`，默认 `COMMANDCODE_API_KEY`）字段，且 `apiKey` 放在首位、描述提供中英文。它们用于 DSH 原生设置页在支持后自动渲染 write-only 密钥表单。

**为什么仍不依赖「设置」页**：Android 版 dsh-go 2.3.3 对所有第三方插件的原生设置页有上游问题（[dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)：Android 裁剪的几个 CUA core 包在 `config-source.js` 中被判为 `unknown`，导致 `complete=false`、外部插件 `entry-unavailable`）。表现正是标题可打开但正文显示「暂不支持在这里设置」。该问题不在本插件代码中；本版把配置入口做进了自己的原生新手引导面板，所以不需要等上游修复。上游修复后，标准 Config 字段也会自动可用。

## 网页版新手引导内直接配置

原来的第 1 步只提示「打开设置」，新用户还得关闭引导、切到设置页、保存后再回来。现在第 1 步直接内嵌账户连接区：

- 可直接粘贴 API Key，支持显示／隐藏、保存与 Enter 提交；已有 Key 时保持紧凑显示，只提供「更换密钥」与「验证」，不会把已保存的 Key 回显到输入框。
- 内嵌与设置页共用的浏览器授权控件：使用同一个宿主回环授权协议、15 分钟窗口、一次性 state、POST 回调与取消；授权成功后自动刷新连接状态与用量。
- 保存成功的 API Key 仍只写入 DSH 凭据库，草稿在成功后清空；教程 DOM、状态和日志不保留完整密钥。保存后立刻刷新状态并请求用量，背后的概览可以马上更新。
- 输入框里的方向键不再触发教程的左右翻页，Enter 只提交密钥；Esc、上一步、下一步、跳过和再次打开保持原有交互。
- 中英文文案改为「在下方配置」，浏览器授权提示改为「离开此页面不会中断授权」，适用于引导和设置两种入口。

新增一项真实 React DOM 测试覆盖新手引导内保存 API Key、表单折叠、成功提示、状态更新和密钥不回显；DOM 测试 **66 项通过**。

## 原生界面诊断问题

截图中的两项诊断分别处理：

- **「提示太频繁，已略过 /runtime/cc-guide/effects」**：这是引导面板的「刷新用量」在短时间内多次返回 toast 触发 App 节流后记录的告警。本版移除了用量面板和引导面板刷新动作返回的 toast；刷新改由数据更新直接体现，不再人为制造 effect 告警。
- **「插件已停用或找不到 /runtime/cc-usage」**：这来自 App 在当前进程内保留了旧插件卸载时的 `not-found` 诊断。同一轮 App 运行里“卸载再导入”时旧诊断不会自动清除；完全关闭再重新打开 dsh-go 后会清零。实机复验：重新打开 App 并进入新版本详情，状态为 **「原生界面 · 视图 1.4 KB 正常」**，无问题条目。

## 验证

- 离线全量：**687 tests / 95 suites / 687 pass**；`npm run verify:client` 通过；`lib/client.js` **567881 bytes**。
- 配置 schema 新测试确认 `apiKey` 是 `role: secret`、`targetApiKeyEnv` 是 `role: credential-ref` 且默认 `COMMANDCODE_API_KEY`，两者都保持 volatile；完整图通过 dsh-go bridge 的类型/循环检查。
- dsh-go 官方 `@dsh-go/plugin-kit check --load`：清单 `state: ok`、0 告警；注册 **3** 个原生贡献（1 个状态条、2 个面板）；`cc-usage-panel` 的 `session.tab`、`features` 与 `cc-guide` 的 `plugin`、`features` 中英文共 **8** 份视图全部通过、0 fatal（新 v2 表单的 accent 由 kit 自动作对比度校正提示）。
- 官方测试宿主验证引导 v2 表单：`view.type=form`、7 nodes；提交 `save` 后返回 `patch {apiKey:''}`、`saveApiKey` 收到合成密钥、无 issue/violation；订阅数据中不含该密钥。
- `tests/dsh-go-native.test.mjs` **11 项通过**；新增的表单保存、错误映射、Credential 事件自动刷新、无 toast 告警路径均有覆盖。
- **真机验证**：USB ADB 连接 Android 真机（M098FE，dsh-go 2.3.3），通过系统文件选择器的「下载」目录导入本版包；插件详情可打开新「新手引导」面板，真实显示「API 密钥」输入框、占位符、`0/2000` 计数器和「刷新用量」，不再出现「进入网页版配置」按钮。重新启动 App 后，原生界面诊断显示「正常」。保存动作使用合成凭据在官方测试宿主验证，没有在真机上写入伪造 Key。

## 升级

- 使用 Release 的 `dsh-commandcode-0.14.0.tgz`，或 `github:Plocr/dsh-commandcode#v0.14.0`。手机端「从本地导入」需要先卸载旧的同名插件，再选择新 `.tgz`；若刚在 App 运行期间卸载重装，完全关闭并重开一次 App 以清除旧诊断。
- 已有密钥、设置、模型路由和样式不会清除或迁移；普通 DSH 与 dsh-go 的原有功能保持不变。
- 本地 `0.13.0` 的 notes 与 tarball 按惯例移除，GitHub 历史 Release 保留。
