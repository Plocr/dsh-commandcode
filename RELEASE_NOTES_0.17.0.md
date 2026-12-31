# Command Code for DSH 0.17.0 · 发行说明

发布时间：2026-12-31

包名：`@plocr/dsh-commandcode`（GitHub Release：`v0.17.0`）

本版把界面统一到「个性化」页的方正低圆角语言，把「开始使用」从弹窗教程改成能直接完成真实操作的概览清单，重组通知与隐私设置，并把 DSH 官方统一的辅助模型接进插件设置；此前多账户按套餐分组、三种协议和模型倍率映射的改动一并收口。

## 1. 「开始使用」改为概览内联清单

- 移除原来的三步弹窗轮播；首次运行在概览页直接显示内联「开始使用」卡片，三步都是真实操作：
  1. **连接账户**：未连接时内嵌 API Key 输入与浏览器授权；已连接时显示账号、套餐、凭据来源和「更换账户」。
  2. **发布模型**：点击后直接执行现有的同步发布，不再只讲解去哪里点。
  3. **选择模型**：点击后把推荐的 Command Code 模型写入 DSH 的默认模型设置。
- 宿主新增 `default-model` 管理动作（`status` / `set`），复用官方 `agentDefaultModel` 服务。预选优先 `deepseek/deepseek-v4.1-flash`，否则取第一个可用模型；只接受当前已发布且实际可服务的 Command Code 路由模型。旧宿主没有该服务时返回 `default-model-unavailable`，界面说明原因而不是静默失败。
- 清单完成时收为「Command Code 已就绪」；点「稍后继续」只关闭卡片，不写入完成状态，页眉「开始使用」可随时重开完整清单；点「完成」才持久化完成状态。

## 2. 通知与隐私重组

- 「通知与提醒」合并为一张卡片：左侧是提醒规则（额度提醒开关、带 `%` / `积分` 单位的 5 小时 / 每周 / 余额阈值、模型变化开关），右侧是最近通知；工具栏只保留 40×40 的刷新、全部已读、清空图标按钮，清空危险操作需二次确认，空状态只显示方形铃铛图标与「暂无通知」。
- ZDR 从「用量与提醒」移到「设置 → 访问与隐私」，默认关闭（`zdrEnabled: false`），不折叠，不再显示重复的「ZDR 已关闭」标签。「模型例外」在卡片内展开按模型覆盖的编辑区（`模型=on` 或 `provider/模型=off`），不再嵌套折叠面板。
- 客户端正常显示图片不受影响；本版不引入任何默认隐藏图片或额外隐私开关。

## 3. 全站方正设计语言与小字清理

- 淘汰圆角胶囊开关：开关统一 44×24、3px 外框、18×18 方形拨片（2px 圆角）；按钮默认 40px / 小号 36px / 大号 44px，统一 6px 小圆角；图标按钮 40×40。
- 同步间隔与默认思考强度改为 2px 小圆角的横向分段栏（`radiogroup`）：1px 分隔、选中项 1px 反色内描边、当前值高亮，保留方向键 / Home / End 切换；自定义同步间隔仍作为额外选项。
- 新增 Bell / Trash / CheckAll / Key / Upload / Sparkles / Shield / Sliders / Layers 等 SVG 图标并放入 1px 边框方形图标盒。
- 清理全局非必要小字：按钮与开关旁的功能解释、模型经济与收藏隐藏说明、诊断/转移/上下文保护说明、Go 设置段的重复风险正文、峰值时段正文、美元换算脚注、辅助模型与搜索默认帮助、外观预览注释、自动识别后的「无需手动切换」说明、侧栏/底栏开关描述以及管理页悬浮的「更新于」时间戳。必要信息移入 `title` 悬停提示；错误、风险与加载状态保留。首次 Go 同意弹窗仍保留完整风险告知。
- 新增 [`docs/design/ui-standard.md`](docs/design/ui-standard.md)，以「个性化」页为基准记录方正控件、信息层级、内联清单与无障碍评审清单。

## 4. 设置页接入官方统一辅助模型

- 「设置」新增「辅助模型」卡，通过宿主 `settings` 服务读写 DSH 官方的 `auxiliary-model` 行（会话标题、时间线报告等共用），不是插件私有配置。
- 可选「自动（官方顺序）」或本插件当前已发布路由的模型；只修改 `model`，保留原有 `reasoningEffort`。若官方当前值来自其他 provider，会保留为当前选项，避免切换时丢失；官方行缺失或只读时明确提示，写入遇到设置冲突时有界重试。
- 修复多账户激活后 DSH「设置 → 模型」误隐藏官方 pi-ai 供应商行的问题：模型选择器仍只显示 `commandcode-pool` 分组并始终隐藏内部 `commandcode-pool-acct-*` 账号路由，DSH 设置页则重新显示 `Command | goat`、`Command | goat · Claude`、`Command | goat · Responses` 便于核对实际路由。

## 5. 多账户、三协议与模型体验收口

- **只填 API Key 添加账号**：调用只读账户接口校验并自动识别 Go / GOAT / Pro / Max，生成账号名、ID 与凭据引用；无效 Key 回滚，不留在账号池；自动导入当前主账号。
- **按套餐分组**：Go 只和 Go 账号自动换号，GOAT / Pro / Max 各自成组；跨套餐只允许主动切换，并保留仍可用的当前模型或切到目标套餐可用模型。侧栏额度卡、底栏 mini 与总览只显示当前账号自己的额度，不再汇总跨账号百分比。
- **顶部多账户入口**：原「刷新用量」改为 `多账户 · 当前账号 ▾`，按套餐分组列出账号及其 5 小时 / 每周 / 月度额度；打开不自动请求，点「刷新额度」才刷新，外部点击或 Esc 关闭并把焦点归还入口。
- **组合路由补齐 OpenAI / Anthropic / Responses 三套协议目录**：GPT、Claude 等模型可在同一个 `Command Code Multi-Account (Experimental)` 分组中选择调用；每个账号仍按协议注册内部路由，失败切换在同套餐组内按优先级进行。
- **模型倍率与 mini 估算**：模型选择器在模型名旁显示与模型管理页一致的 `quotaRate` 徽标；免费模型只显示 `FREE`。mini 估算块压缩为倍率、预计次数和完整模型名三行，依据移入悬停 `title`；Go 档使用官方 Go 页面 Monthly credits 与 `$6` 兜底映射倍率。
- **修复模型编辑区错位**：窗口 / 输出上限与显示名 / 推理预设统一为纵向标签 + 输入布局，四列顶部对齐。

## 6. 发布前修复

- `default-model` 与 `auxiliary-model` 的候选模型只来自当前已发布且实际可服务的 Command Code 路由；模型全部隐藏、仅收藏但未发布、默认推荐模型被隐藏、Go 未同意或未注册时，不再推荐或允许写入不可用路由。
- Go 多账户内部路由与 `getAccountSource` 使用与主 Go provider 相同的真实同意门禁（包含 consent / implementation / header 版本复审和账户 Go 身份确认）；撤销 Go 兼容或触发 kill switch 时立即同步多账户宿主，避免组合路由保留假可用模型。
- 修正官方辅助模型校验与错误码；`default-model` 写入保留可兼容的推理强度；设置服务只读 / 缺失时给出准确失败原因。
- 收尾修复：向导关闭后焦点回到页眉「开始使用」，清空确认出现时聚焦「确认清空」、取消回到「清空通知」、成功清空后回到「刷新通知」；移除 43 对已无引用的旧文案 key 与 `registerSubmit` 死分支；多账户异步 source 刷新期间保留旧路由映射，直到新内部路由注册完成后再一次性切换。

## 7. 兼容性与升级

- 最低 Node 要求不变：`>=20`。`engines.dsh` 仍为 `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`。
- 包名、设置命名空间、内部桥接路由和 provider 行 key 均不变；从 0.16.x 升级不需要迁移配置，API Key 继续留在 DSH 凭据库。不要同时启用旧的未 scoped `dsh-commandcode` 包。
- Go 档仍是**非官方实验兼容**：需要确认账户为 Go，并显式同意；升级导致同意版本变化时会重新要求同意。GOAT / Pro / Max 继续使用官方 Provider API。
- 旧 DSH 宿主若没有 `agentDefaultModel` 服务，清单第 3 步会显示宿主不支持并禁用按钮，其余步骤与同步不受影响。

## 8. 安装或升级

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@0.17.0
```

或从 GitHub 安装 / 下载 Release 资产：

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode#v0.17.0
dsh plugin --profile web add ./plocr-dsh-commandcode-0.17.0.tgz
```

npm 安装的拷贝也可以在插件「设置 → 插件更新」中通过 DSH 官方插件管理更新；GitHub 或 tarball 安装会提示到 DSH 插件管理或重新安装。

## 9. 验证

- 离线测试：**987 tests / 133 suites / 987 pass**，0 fail。
- 构建：`verify:client` 通过（774,320 bytes，gzip 172,296 bytes），CSS 167,088 bytes（gzip 23,813 bytes），`verify:dollar -- --allow-drift` 通过。
- 真实宿主：DSH `0.4.1-alpha.1` 隔离 profile 上 `verify:host -- --no-ui` **21 项**通过；完整 `verify:host`（真实 Chrome UI）**74 项**通过，覆盖内联清单、「稍后继续」/完成、通知与提醒、ZDR、设置、模型页与响应式布局。
- 打包：`plocr-dsh-commandcode-0.17.0.tgz` 与校验文件由 `pack-dist` 生成，隔离安装冒烟与 `check-release` 预演通过。本地打包预演通过后，由维护者提交并推送 `v0.17.0` tag 触发 GitHub Release 与 npm 工作流。
- 更细的逐条记录见 [`CHANGELOG.md`](CHANGELOG.md)、[`docs/compatibility.md`](docs/compatibility.md) 与 [`docs/design/performance.md`](docs/design/performance.md)。
