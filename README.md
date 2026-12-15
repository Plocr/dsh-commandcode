# Command Code for DSH｜订阅接入

<img src="assets/logo-native.png" alt="Command Code 插件图标" width="72" align="right">

[![Release](https://img.shields.io/github/v/release/Plocr/dsh-commandcode)](https://github.com/Plocr/dsh-commandcode/releases)
[![dsh-market 收录](https://img.shields.io/badge/dsh--market-已收录-4D6BFE)](https://dshmarket.com/p/Plocr/dsh-commandcode-goat/)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4D6BFE)](https://github.com/deepseek-ai/deepseek-harness)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933)](package.json)
[![MIT](https://img.shields.io/github/license/Plocr/dsh-commandcode)](LICENSE)

**一把订阅密钥，在 DeepSeek Harness 中管理模型、用量和联网搜索。**

Command Code for DSH 将 **Command Code 的 Go / GOAT / Pro / Max 订阅**接入 DeepSeek Harness（dsh），自动同步可用模型，支持收藏筛选、推理预设和额度提醒。

对外名称为 **Command Code for DSH｜订阅接入**。仓库名为 `dsh-commandcode`；为兼容已有安装，包名与配置标识继续使用 `dsh-commandcode-goat`。插件支持全部四个套餐。

插件将模型发布到官方 `llm-pi-ai` 供应商配置中，流式响应、工具调用、图片与历史重放由 dsh 自带的模型适配器处理。0.8.3 按官方 `pi-ai 1.9` 请求默认值、模型目录变化与官方 Command Code pi provider 的适配规则生成路由：Claude 走 Anthropic Messages，GPT 支持 Responses 时走 Responses，其余模型优先 Chat Completions；同时写入供应商所需协议兼容项与安全的能力兜底。

**[市场收录页面](https://dshmarket.com/p/Plocr/dsh-commandcode-goat/) · [最新版下载](https://github.com/Plocr/dsh-commandcode/releases/latest) · [反馈问题](https://github.com/Plocr/dsh-commandcode/issues)**

## 快速开始

### 1. 安装

在 dsh 的「插件 → 添加插件」中粘贴：

```text
github:Plocr/dsh-commandcode
```

也可以安装 Release 包：

```text
https://github.com/Plocr/dsh-commandcode/releases/latest/download/dsh-commandcode-goat.tgz
```

命令行安装到 Web profile：

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode
```

桌面端请优先使用插件面板。命令行安装时，应选用桌面端实际使用的 profile 和 DSH_HOME，避免装进另一份配置。

仓库已由 `dsh-commandcode-goat` 更名为 `dsh-commandcode`。以下市场链接仍使用原收录地址，待市场同步。

本插件已被 [dsh-market](https://dshmarket.com/p/Plocr/dsh-commandcode-goat/) 收录，也可在已安装的市场中搜索 `dsh-commandcode-goat`。dsh 0.2.1 的「插件 → 发现 → 索引源」可添加以下社区索引后搜索安装（[市场说明](https://dshmarket.com/zh/)）：

```text
https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json
```

### 2. 选择套餐并同步

安装后按宿主提示重启（DSH 0.3 的 Web/Desktop profile 支持热组合时会直接生效）。默认开启自动同步，加载后等待约十几秒，供应商会出现在「设置 → 模型」。

配置页有两个入口：**设置 → Command Code for DSH**，或 **插件 → 已安装 → Command Code 订阅接入** 的详情页/行配置（DSH 0.3 使用 `settings.section`、`plugins.bundle.config`、`plugins.row.config` 三个公开席位；旧的 `settings.plugins.tab` 已被宿主删除）。选择与你账户一致的 `Go`、`GOAT`、`Pro` 或 `Max`，点击「创建 / 更新」。默认选择 `GOAT`；读取账户订阅后会提示档位差异，但不会自动替你切换。

手动更新先展示新增、移除和更新预览，点击「确认应用」才写入。模型管理中可收藏、隐藏模型，开启「仅同步收藏」，并逐模型设置推理预设、窗口和输出上限。自动同步仍按已保存的选择定时执行；需要完全手动确认时关闭自动同步。

配置页分为「概览 / 模型 / 用量与提醒 / 设置」：首页只展示套餐与同步；诊断、提醒阈值、配置迁移和上下文参数按需展开。

### 3. 配置密钥并选择模型

在「设置 → 模型」中找到生成的 `Command | <档位>` 供应商，填写 Command Code API Key 并保存，然后在会话中选择模型。

也可以在启动 dsh 前设置环境变量，例如 PowerShell：

```powershell
$env:COMMANDCODE_API_KEY = '你的 Command Code API Key'
dsh web
```

聊天、账户用量和可选搜索默认共用该凭据。需要使用其他凭据引用时，修改 `targetApiKeyEnv`。

## 功能

| 功能 | 行为 |
|---|---|
| 模型同步 | 合并网关实时模型列表与套餐能力目录，按档位筛选并生成供应商；公共源支持 ETag/Last-Modified 条件请求，失败时标注缓存快照时间 |
| 官方协议适配 | Claude → Anthropic Messages（新 Claude 自动启用 `forceAdaptiveThinking`），支持 Responses 的 GPT → OpenAI Responses，其余优先 OpenAI Chat；Chat 路由默认 `system` 角色、`max_tokens` 与 `reasoning_effort`，不再发送上游拒绝的 `developer` / `max_completion_tokens` |
| 能力与容量 | 优先采用 API 新字段 `max_output_tokens`、`modalities`、`reasoning`，其次套餐目录与官方家族兜底；自定义路由默认 `131072` 上下文 / `32768` 输出，避免继承宿主面向大型模型的 `1M / 128K` 默认值 |
| 同步预览 | 确认前展示新增、移除与能力变化；配置或目录变化后拒绝过期预览 |
| 自选模型 | 收藏、隐藏、仅同步收藏；支持逐模型窗口、输出上限和推理预设 |
| 调用诊断 | 显式选择已发布模型，分别测试连接、流式响应或工具调用；支持取消，报告实际发送请求数、HTTP 状态与耗时，解析 OpenAI/Anthropic/Responses 的 token 用量并请求流式 usage 尾帧 |
| 账户用量 | 展示账户、组织、生效订阅、5 小时与每周窗口、余额及请求/成本/Token 汇总；月度进度由单一实时账本推导，缺失字段显示未知而非 0%，已知零余额与耗尽状态正确展示 |
| 额度提醒 | 可选后台每分钟检查用量窗口和余额，跨阈值时记录通知，避免重复提醒 |
| 模型通知 | 同步后记录模型新增、移除、能力及名称优惠标记变化，支持已读与清空 |
| 配置迁移 | JSON 导出、合并或替换导入，先校验和预览；排除凭据、接口与请求头 |
| 联网搜索 | 可选用 Command Code 账户提供 `web_search`，默认关闭 |
| 用量工具 | 默认注册 `commandcode_usage`，让模型读取账户用量 |
| 长会话恢复 | 在高上下文压力时尝试剪枝；对特定网关拒绝尝试减少上下文后重试；读取 DSH `compaction-basic` 的实际阈值/预留策略（含逐模型覆盖） |
| 档位清理 | 手动同步后可清理旧档位的生成路由；保护自定义配置和无法确认生成基线的路由，并提示仍在引用已移除路由的配置 |

每次主动诊断发送 1 次真实模型请求，可能计入账户用量。工具诊断只检查模型返回的工具调用，不执行工具。普通同步和后台同步不自动发起模型诊断；诊断成功也不代表所有模型或长会话已验证。

## 界面预览

以下截图为 **0.8.3** 在隔离的 DSH 0.3.0-rc.2 Web profile、回环 fixture 与无头 Chrome 中实际渲染的真实 PNG（假密钥与模拟账户数据，不代表真实账户余额或模型数量）。样式由 DSH 模块渲染器根据客户端 `meta.stylesheets` 安装，四个页签均无运行时错误。

**概览**（横向页签、档位选择与创建 / 更新）：

![0.8.3 概览](assets/settings-overview-0.8.3.png)

**模型管理**（已发布 / 待同步状态、收藏与隐藏、自定义推理映射、预览同步与调用诊断）：

![0.8.3 模型管理](assets/model-management-0.8.3.png)

**用量与提醒**（单一实时账本月度进度、已知零余额、数据时间与过期提示、通知与提醒阈值）：

![0.8.3 用量与提醒](assets/account-usage-0.8.3.png)

**设置**（开关、目标供应商、YAML 高级项、配置导出与恢复、上下文保护）：

![0.8.3 设置](assets/settings-options-0.8.3.png)

## 模型与同步规则

模型列表来自 `https://api.commandcode.ai/provider/v1/models`；能力与套餐信息来自 Command Code 套餐文档页。模型数量、价格和账户额度会变化，以同步结果、账户用量及官方套餐页为准。

| 通道 | 供应商 key | 显示名 |
|---|---|---|
| OpenAI Chat | `commandcode-<档位>-autosync` | `Command \| <档位>` |
| Anthropic Messages | `commandcode-<档位>-anthropic` | `Command \| <档位> · Claude` |
| OpenAI Responses | `commandcode-<档位>-responses` | `Command \| <档位> · Responses` |

- 一条供应商路由对应一种协议；同一套餐出现多条供应商是正常现象。模型支持多种协议时遵循官方 Command Code pi provider 的意图：`/messages` 专属 Claude → Anthropic Messages；`gpt-*` 且支持 `/responses` → OpenAI Responses；其余优先 `/chat/completions`，仅支持 Responses 或 Messages 时再回退到对应通道。目录未提供端点时，Claude/Anthropic → Anthropic、`gpt-*` → Responses、其他 → Chat。
- 只有分配到模型的通道才会创建。网关目录与 pi-ai 1.9 的内建模型清单互相独立：`commandcode-*` 是自定义供应商，不继承内置目录能力，因此插件显式写入容量、模态、推理映射与协议兼容块。Chat 路由默认 `compat: { thinkingFormat: 'openai', supportsReasoningEffort: true, supportsDeveloperRole: false, maxTokensField: 'max_tokens' }`；需要 adaptive thinking 的 Claude 模型带模型级 `compat: { forceAdaptiveThinking: true }`。升级时旧的插件生成兼容块会原地迁移，自定义值保留。`targetCompat` 可覆盖 Chat 字段（新增支持 `requiresToolsWithToolHistory`，默认不发送，只有验证过网关需要才打开）；`targetResponsesCompat` / `targetAnthropicCompat` 为仅 YAML 的逐协议逃生口，默认不写入，避免启用未经网关确认的 beta 能力。
- 能力优先级：实时 API 字段 `max_output_tokens`、`modalities.input`、`reasoning` > 套餐目录 > 官方家族兜底（Claude/GPT/Google 视为支持视觉，未声明时推理默认开启）。默认上下文 `131072`、最大输出 `32768`，直至 API 或模型覆盖提供更准确数值。DSH 0.3 的图片预处理预算仍采用宿主默认值，插件不伪造未验证的图像限制。
- 能力目录失败时优先使用同源的最后成功快照，并在同步诊断与目录 `fetchedAt` 中标注抓取时间；无快照时仅保留已知或明确添加的模型及既有能力。首次没有可信目录则停止创建，避免误发布高档位模型。实时模型列表失败则停止同步。公共模型列表与目录页支持 `ETag` / `If-None-Match`、`Last-Modified` / `If-Modified-Since`，未变化时复用已解析结果。
- 默认启动后自动同步，并每 6 小时刷新一次。后台同步不删除旧档位路由。
- 关闭或卸载插件后会清理生成的供应商，模型不再继续列出。清理前将路由配置备份到当前 profile 配置文件旁的 `*.commandcode-goat-backup.json`；重新启用时先恢复，因此关闭自动同步也能恢复原配置。账户密钥与其他供应商不受影响。备份可能包含你自定义的请求头，请像配置文件一样妥善保管。
- 手动「创建 / 更新」后默认清理其他档位的生成路由。包含自定义配置、模型手工修改或无法确认生成基线的路由会被保留并报告；可用 `pruneOtherPlans: false` 关闭清理。同套餐的空通道也遵循相同保护。
- 同步将当前模型字段与上次生成基线比较，保留明确的窗口、输入、输出上限、推理和兼容设置修改；模型管理中的明确覆盖优先。隐藏模型才会持续排除，直接删除生成列表中的一项仍可能在下次目录同步中重新发现。
- 若同步读取目录期间供应商配置被修改，插件会拒绝使用过期快照写入；手动操作需重新预览并确认。DSH 0.3 的 `@deepseek-ai/dsh-llm-pi-ai/provider` 行若与生成路由同名会覆盖字典项：插件检测并在同步诊断中提示，不会误报该字典项为实际生效路由；需要修改时请直接编辑对应行。
- 已有的凭据引用、协议和非空兼容设置通常会保留。插件会刷新自己生成的显示名，并修正 Claude 路由末尾多余的 `/v1`，避免请求变成 `/v1/v1/messages`。DSH/Schemastery 给每个已解析模型补上的空 `chatTemplateKwargs` / `chatTemplateArgs` 被识别为框架填充而非用户修改，不再覆盖生成兼容块、阻止旧档位清理或让同步预览每次都显示“全部更新”。

自定义供应商在新宿主中无法自动继承内置目录的推理能力。对目录声明支持推理的模型，默认写入 `off/medium`；`includeReasoningEfforts` 开启后提供 `off/low/medium/high`。这些值是协议惯例，未经逐模型网关验证。逐模型支持默认、关闭、均衡、深入和自定义映射，不再统一写入 `xhigh/max`。目录或 API 明确声明 `reasoning: false`（`reasoningEfforts: false`）的模型不会被均衡/深入预设重新打开推理；模型管理也会禁用对这些模型的推理选项。DSH 的 OpenAI 兼容 `thinkingFormat: 'openai'` 中“关闭”表示不发送 `reasoning_effort`，并不保证上游关闭内部思考；Responses/Anthropic 的关闭映射才发送显式禁用字段。

## 常用配置

在插件配置页修改即可。完整字段及默认值见 [配置定义](lib/index.js)。

| 配置 | 默认值 | 说明 |
|---|---|---|
| `plan` | `goat` | `go` / `goat` / `pro` / `max` |
| `autoSync` | `true` | 启动后自动创建并定时刷新模型 |
| `autoSyncIntervalMs` | `21600000` | 同步间隔，单位毫秒，最小 60 秒 |
| `targetApiKeyEnv` | `COMMANDCODE_API_KEY` | 凭据引用名；配置为空时使用该默认值 |
| `pruneOtherPlans` | `true` | 手动同步后清理旧档位生成路由 |
| `webSearch` | `false` | 使用 Command Code 提供联网搜索 |
| `enableUsageTool` | `true` | 注册 `commandcode_usage` |
| `includeReasoningEfforts` | `false` | 为推理模型生成档位映射 |
| `modelPreferences` | `{}` | 按模型 ID 保存收藏、隐藏、推理预设及能力覆盖 |
| `onlyFavorites` | `false` | 仅发布已收藏且未隐藏的模型 |
| `alertThresholds` | 关闭；80% / 80% / 5 额度点 | 用量窗口及余额提醒阈值；缺失字段按默认合并，导入不会重置其他字段 |
| `modelChangeNotifications` | `true` | 记录后续成功同步的模型变化 |
| `recoverUpstreamOverflow` | `true` | 特定网关拒绝后的上下文恢复与重试 |
| `contextGuardRatio` | `0.7` | 请求前剪枝的压力比例；`0` 关闭该保护 |
| `maxContextWindow` | `0` | 写入模型的窗口上限；`0` 保留上游声明 |

高级配置还包括 `sourceURL`、`catalogURL`、`targetBaseURL`、`targetCompat`、`targetResponsesCompat`、`targetAnthropicCompat`、`extraIds`、`usageBaseURL` 和 `enableBridge`。

开启搜索后，插件通过 DSH 0.3 的公开 `web` 设置命名空间写入 `searchProvider: commandcode`（即官方「网页搜索与获取」页可选的 **Command Code** 供应商），关闭或卸载时只在选择仍由本插件持有时恢复此前的值。用量与搜索请求在宿主侧使用凭据，配置卡片不接收密钥内容。

## 常见问题

**安装后没有出现供应商？**

确认安装到了当前 profile，按提示重启并等待首次同步。打开插件配置页查看错误：`fetch-failed` 通常表示模型源读取失败；`provider-plugin-missing` 表示当前 profile 未加载官方 `llm-pi-ai`；关闭自动同步时需要手动点击「创建 / 更新」。

**Claude 返回 404？**

先更新到 v0.7.9 或更新版本，再同步一次。插件会修正旧配置的 Anthropic 基地址；Claude 客户端自行追加 `/v1/messages`，基地址末尾不应再带 `/v1`。同时检查探测结果与自定义网关地址。

**同步成功，模型调用仍失败？**

配置写入和实际调用是两件事。在「调用诊断」中选择已发布模型和诊断类型，并核对 API key、所选套餐和网络。单个模型成功也不能证明所有模型都可调用。

**切换套餐后旧供应商还在？**

执行一次手动同步，或使用配置页的清理操作。后台同步不清理；包含自定义配置或生成基线未知的路由会受到保护。清理后如有默认模型或子代理仍引用旧路由，请一并调整。

**配置页报认证或请求来源被拒绝（401 / 403）？**

配置页的用量、同步预览、诊断和清理都走宿主桥接接口。DSH 0.3 的 WebServer 会在进入插件处理器之前校验每个 `auth: 'required'` 路由：连接层的 Host/Origin 栅栏接受 loopback、监听地址和启动参数 `--trusted-host` 声明的 authority，然后才验证浏览器会话并把 `PeerScope` 交给处理器。插件不再复制这套规则，也不再依赖 0.3 已移除的 `connection.requestRejection`；未认证、来源不受信任或认证服务不可用时，宿主直接返回纯文本 401 / 403 / 503，配置卡片会把它们翻译成可操作的提示。

通过 nginx 等反向代理、隧道或局域网域名访问时，在启动 dsh 时声明对外 authority：

```sh
dsh web --public-url https://dsh.example.org/ --trusted-host dsh.example.org
```

未声明的域名仍然拒绝（防 DNS rebinding 与跨站请求）。0.8.3 已移除 0.8.2 的 `requestRejection` / loopback 回退；桥接处理器在缺少宿主提供的已认证 `PeerScope` 时 fail closed（401），不会因请求来自本机就自行放行。

**为什么档位卡片写「14 额度点」而不是 `$14`？**

窗口上限与月度余额的单位是 credits，不是美元：账户接口返回 `fiveHour.cap = 14`、`weekly.cap = 35`，`monthlyCredits` 加同一时刻的周窗口已用正好等于 70，而同期 `totalCost` 只有两美元多。旧版把这些数字渲染成 `$14 / $35 / $70`，读者对照官方模型表里自己模型的美元折算额（如 `deepseek-v4.1-flash … $80`）会误以为额度缩水。现在窗口、月度池、购买与赠送余额、低余额提醒以及 `commandcode_usage` 工具输出都标注为 credits（中文「额度点」），只有真正的美元字段（月费、本期成本 `totalCost`）继续带 `$`。

卡片同时按官方套餐页的 `Monthly credits` 模型表给出这些额度的美元折算区间（GOAT 的 70 额度点 ≈ $10–$100，随模型而异），并标注表格的抓取日期；用量面板的月度余额按剩余额度同比折算。表格已刷新为 **2026-12-15** 抓取；`npm run verify:dollar`（或 `node scripts/build-dollar-tables.mjs --check`）会检查表值漂移与抓取日期年龄（默认 14 天），`node scripts/build-dollar-tables.mjs` 重新抓取并更新日期。

**为什么用量有时显示“比例未知”或“数据可能已过期”？**

版本 0.8.3 不再把缺失、为负或格式错误的账户字段当作 0：滚动窗口需要同时有实测 `used` 与 `cap` 才计算百分比，否则显示已知的一半（例如“已用 12 额度点 · 上限未知”）。月度进度只依据实时 `/alpha/billing/credits` 的同一账本与已确认档位的固定上限；旧 `/usage/summary` 的 `totalMonthlyCredits` 与实时余额存在 2–3 分钟聚合延迟，混用会在跨期时显示约 50% 的错误进度，现在只作为诊断汇总。Max 10×/20× 依据额度或宿主限制确认倍率，Ultra/Teams/Provider 等未知档位不再套用配置档位的美元区间。组织订阅读取失败时不会回退成个人或 credits 来源的档位标签，而是显示“账户档位未确认”。账户数据是带 `fetchedAt` 的浅层白名单字段，不向模型或 UI 透传邮箱、Stripe/组织等原始报文。刷新的失败不会被短 TTL 缓存掩盖；宿主侧同账户并发读取合并为一次上游扇出，账户/凭据引用切换会清空旧报告并拒绝迟到响应。

**更新 dsh 后需要改插件吗？**

0.8.3 适配并验收于 **DSH 0.3.0-rc.2 / `@earendil-works/pi-ai 1.9.0`**，清单用 `engines.dsh: "^0.3.0-rc.2"` 声明支持的 0.3 版本线；DSH 0.2.x 及更早版本请继续使用插件 0.8.2（dsh 0.1.6 使用 0.4.8）。0.8.3 已处理该版本线的破坏性变更：Cordis 4 的 `ctx.root` 改为根 symbol、`settings.plugins.tab` 移除、`web.searchProviderId` 改为公开的 `web.searchProvider` 配置、`connection.requestRejection` 移除后由 WebServer 路由准入接管、React 19 客户端与主题 token、客户端模块 `meta.stylesheets` 托管与懒加载。同时跟进官方 pi-ai 1.8/1.9 的请求默认值、模型目录与容量默认值，以及官方 Command Code provider 的路由/compat/adaptive thinking 适配；详见 [0.8.3 发布说明](RELEASE_NOTES_0.8.3.md)。

已在隔离的 DSH 0.3.0-rc.2 Web profile 中，用回环 fixture 与无头 Chrome 验证：`npm run verify:host` 的 20 项检查通过，覆盖 Host 与 Client 加载无运行时错误、`meta.stylesheets` 由宿主安装、概览/模型/用量/设置四个页签渲染、生成路由通过宿主 `llm-pi-ai` 校验写入、启停时备份/清理/恢复、搜索选择写入与恢复、未认证 401 与不受信任 Host 403。离线测试 475 项通过。真实付费/免费模型调用因当前凭据库中的 Command Code key 已过期而**未完成上游实测**；真实反向代理域名部署与真实长会话也仍未在本版实机验收。协议、额度与缓存行为以官方源码、公开目录和离线契约测试为依据。

停用清理仍使用运行时检测的宿主热重载事务退出兼容处理（Cordis 4 下通过根 symbol 找到 `hmr` 服务）；这个处理依赖宿主内部实现，后续 dsh 更新需要复验。正常禁用会备份并移除本实例生成路由；强杀进程或只读配置无法保证清理完成，失败时保留恢复数据。备份恢复成功后会消费，避免再次复活主动删除的路由。

**长会话保护是否保证不超限？**

不保证。插件依赖宿主提供的计量、剪枝和压缩服务，只对自己生成的路由生效。默认保留上游窗口声明；自定义压缩策略、网关限制和模型行为都会影响结果。

## v0.8.3 更新

- **DSH 0.3 / Cordis 4**：改用 `Symbol.for('cordis.root')` 读取根上下文，修复设置生命周期回调中断造成的清理/恢复失效；桥接显式 `auth:'required'` 并 fail closed 校验已认证 `PeerScope`，彻底移除 `requestRejection`/loopback 旧回退；联网搜索迁移到公开 `web.searchProvider` 状态机；设置页迁移到 `settings.section`，不再占用 `plugins.item`；移除内部 primitives 运行时依赖，改用自有可访问主题控件、SVG 图标和 rc.2 当前 token，客户端按需加载。
- **pi-ai 1.9 与官方 Command Code provider**：按模型端点将 Claude 分流到 Anthropic、GPT 分流到 Responses、其他优先 Chat；Chat 默认 `supportsDeveloperRole:false`、`maxTokensField:'max_tokens'`、`thinkingFormat:'openai'`、`supportsReasoningEffort:true`；需要 adaptive thinking 的 Claude 写入模型级 `forceAdaptiveThinking:true`；解析 API 新字段 `max_output_tokens`、`modalities`、`reasoning`，路由默认容量改为 131072 / 32768。修复 Schemastery 空 `compat` 被误当手工修改、导致生成 compat 被覆盖、旧档位路由无法清理、预览误报全部更新与 `reasoningEfforts:false` 被预设重新启用的多个问题；GPT 并行/容量兜底、provider 行同名覆盖给出同步诊断；`targetCompat` 支持 `requiresToolsWithToolHistory`，新增仅 YAML 的 Responses/Anthropic 兼容覆盖。
- **用量与额度准确性**：月度百分比改为单一实时账本；缺失/负数/畸形字段不再当作 0%，区分未知与已知零值、耗尽状态与过期时间；组织订阅失败不回退个人档位；未知/Ultra/Max 倍率/负值不再错配美元区间；美元表刷新到 2026-12-15 并新增漂移/年龄检查。
- **额度提醒、诊断与用量工具**：导入阈值逐字段合并并防原型键；诊断报告真实请求数、HTTP 状态/耗时与跨协议 token 用量，捕获流式末尾 usage；提前取消不丢已消耗用量，未返回 usage 不伪造 0；账户/用量读取 single-flight + 3 秒 TTL、显式刷新绕过缓存、账户切换清旧响应；`report.raw` 仅保留白名单标量。
- **同步与长会话**：公共模型/目录源支持 ETag/Last-Modified 条件请求与缓存时间提示；上下文守卫读取 `compaction-basic` 真实阈值、headroom 与逐模型策略；旧宿主兼容回退清理完毕。
- **客户端重构与可访问性**：拆分 `src/client/*.js` 基础上提供确定性 `scripts/build-client.mjs` 构建（`prepack`/`verify:client` 校验产物未漂移）；样式改为 `meta().stylesheets['client.css']` 交给 DSH 渲染器托管，删除自建引用计数 DOM 生命周期；修复页签横向布局、roving focus/Home/End、aria 进度条/开关描述/live region/唯一 ID；随页面挂载与可见性门控轮询并显示手动刷新失败；模型偏好与导入预览失效、管理 busy 文案与禁用、通知完整显示/清空确认、输入校验与中英文本地化；新增真实 React 19 + JSDOM + Testing Library DOM 测试（不再使用内部 primitives shim）。
- **测试与文档**：全量离线测试 **475 项**通过（串行执行、每个测试进程堆上限 1GB，实测总工作集峰值约 513MB）；新增 `npm run verify:host` 真实 DSH 0.3 隔离冒烟（20 项，含四页签无头浏览器渲染与真实 PNG 截图）及 `npm run verify:dollar`；截图与文档更新至当前界面。

## v0.8.2 更新

- 反代 / 隧道 / 局域网域名部署下配置页接口全部 403 的修复（#2、PR #3）：桥接改用宿主自己的 `/api` 判定，反代只需 `--trusted-host` 声明域名。
- 档位与用量的窗口上限、月度池、余额、低余额提醒和 `commandcode_usage` 输出改为 credits（额度点），只在月费与本期成本保留 `$`（#4）。
- 新增官方模型表的美元折算展示：GOAT 70 额度点 ≈ $10–$100（因模型而异），标注抓取日期，可用 `scripts/build-dollar-tables.mjs` 刷新。

## v0.8.1 更新

- 统一配置页各标签宽度，改善窄窗口布局；补充插件图标及中英文名称、简介。
- 月度额度明确标注已用比例；余额或用量数据不完整时不再推算进度或误发低余额提醒。
- 保护空通道和旧档位路由中的手工配置；同步期间的并发修改会使过期写入被拒绝。
- 修复仅返回输入、输出 Token 的用量响应无法识别的问题。

### v0.8.0

- 新增同步预览、收藏/隐藏/仅同步收藏、逐模型推理与能力覆盖。
- 新增连接/流式/工具诊断、额度提醒、模型变化通知、配置导出与恢复。
- 修复停用残留模型、过期备份复活路由、跨实例误清理及同套餐空通道残留。
- 修复目录失败导致能力降级、协议冲突、窗口验证、用量解析与账户切换、搜索取消及迟到界面写入。
- 多账户管理不在本版新增范围。完整执行与验收记录见 [IMPLEMENTATION_0.8.0.md](IMPLEMENTATION_0.8.0.md)。

### v0.7.9

- 修复 Claude 路由重复 `/v1` 导致的 404，并在同步时修正旧配置。
- 同步后展示通道请求的状态、耗时和错误信息。
- 解释通道缺失原因，区分套餐筛选、端点支持与协议优先级。
- 包含 v0.7.6–v0.7.7 的上下文保护、同步原子性、取消处理和配置卡片改进。

完整版本记录与安装包见 [Releases](https://github.com/Plocr/dsh-commandcode/releases)。

## 开发

插件代码与离线测试可使用 Node.js 20 或更新版本，推荐 Node 24；运行 DSH 0.3.0-rc.2 的宿主自身要求 Node 24.22.3+（24.x）或 26.13.1+。客户端产物已随包提交，普通安装无需构建；修改客户端源码后需重新构建。

```sh
npm install
npm run build:client        # 仅修改 src/client/*.js 后
node scripts/build-client.mjs --check
npm test
npm run verify:host         # 需要 PATH 上的 dsh 0.3 与 Chrome/Edge，可加 --no-ui；-- --packed 安装根目录发布包
npm run verify:dollar       # 需要公网读取官方套餐页
```

客户端源码位于 `src/client/`：`styles.js` 输出顶层 `CSS` 并作为模块 `meta().stylesheets['client.css']` 注册，其余分片按顺序进入同一个 lazy-CJS factory；`scripts/build-client.mjs` 生成 `lib/client.js`，`prepack` 与升级契约测试会检查产物是否与源码一致。请编辑 `src/client/` 而不是直接编辑生成文件。`npm test` 含 475 项审查回归、领域逻辑、宿主契约与真实 React DOM 测试；模拟请求不等同于真实网关调用。运行 DOM 或全量测试时建议设置 `NODE_OPTIONS=--max-old-space-size=1024` 并加 `--test-timeout=30000`。真实服务验证脚本为 `npm run verify:live`，需要有效凭据和网络，可能产生调用费用。仓库不跟踪 `package-lock.json`，安装使用声明的依赖范围。

| 文件 | 职责 |
|---|---|
| `lib/index.js` | 宿主装配、同步与工具注册 |
| `lib/catalog.js` / `lib/plans.js` | 模型目录、档位与通道路由 |
| `lib/pi-ai.js` | 官方供应商配置的写入与清理 |
| `lib/probe.js` | 通道调用诊断 |
| `lib/recovery.js` | 上下文保护与失败恢复 |
| `lib/usage.js` / `lib/search.js` | 账户用量与搜索 |
| `lib/bridge.js` / `lib/client.js` | 宿主接口与设置卡片 |
| `src/client/*.js` | 浏览器端作者源码（`lib/client.js` 由 `scripts/build-client.mjs` 生成） |
| `scripts/verify-host-0.3.0.mjs` | 隔离的真实 DSH profile + 回环 fixture + 无头浏览器冒烟 |

## English

**Command Code for DSH** connects a Command Code **Go / GOAT / Pro / Max** subscription to DeepSeek Harness. Manage models, reasoning presets, quota alerts and web search with one subscription key. The plugin publishes provider profiles to the official `llm-pi-ai` adapter. The installation identifier remains `dsh-commandcode-goat` for compatibility.

```sh
dsh plugin --profile web add github:Plocr/dsh-commandcode
```

Restart the profile when prompted (or let DSH 0.3's hot profile recomposition apply it), select your subscription tier, and configure `COMMANDCODE_API_KEY` under **Settings → Models** or in the environment. The card is available under **Settings → Command Code for DSH** and in the plugin's bundle/row configuration on the Plugins page. Version 0.8.3 adapts to DSH 0.3.0-rc.2 and pi-ai 1.9.0: Cordis 4 root access; WebServer-enforced bridge authentication with the legacy loopback fallback removed; public `web.searchProvider` selection; the `settings.section` slot; React 19; current theme tokens; host-managed `meta.stylesheets`; removal of internal client-package imports; and a deterministic build from `src/client/*.js`. It follows the official Command Code pi provider routing and compat rules (Claude → Anthropic Messages with adaptive thinking where required, GPT → Responses when supported, other models → Chat Completions with `system` role and `max_tokens`), reads the live catalog's added capacity/modality/reasoning fields, emits conservative 131072/32768 route defaults, protects legacy generated compat from empty Schemastery materialization, and detects provider-row shadowing. Quota reporting now uses one live monthly ledger, distinguishes unknown from zero, shows exhausted/known-zero balances, avoids inventing plan tags or dollar ranges for unconfirmed accounts, refreshes its dollar table with drift/age checks, single-flights usage reads, and reports sanitized account fields. Sync uses conditional HTTP validators, recovery follows the effective `compaction-basic` policy, and the client has real React DOM tests and full visible-only polling. Version 0.8.2 added reverse-proxy `--trusted-host` support, credit-unit clarity and official dollar equivalents. Version 0.8.1 improved layout, artwork and sync protection; 0.8.0 introduced previews, preferences, diagnostics, notifications and portable settings. Automatic sync follows saved preferences. Diagnostics are explicit, may consume quota, and never execute returned tools. Real upstream inference could not be verified in 0.8.3 because the available Command Code key was expired. Multi-account management is deferred.

Listed on [dsh-market](https://dshmarket.com/p/Plocr/dsh-commandcode-goat/). Download the latest package and read release notes on [GitHub Releases](https://github.com/Plocr/dsh-commandcode/releases/latest).

## License

[MIT](LICENSE)
