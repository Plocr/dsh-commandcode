# 0.8.3

本版本是一次面向 **DSH 0.3.0-rc.2 / Cordis 4** 与 **`@earendil-works/pi-ai 1.9.0`** 的完整升级和审计修复：既处理宿主破坏性变更，也跟进官方 pi-ai 1.8/1.9 的请求默认值、模型目录与容量变化，并按官方 Command Code pi provider 的规则重写路由兼容；同时修正额度/用量准确性、同步与轮询开销、长会话契约、客户端视觉/可访问性/真实 DOM 测试与发布流程。安装标识继续保留为 `dsh-commandcode-goat`。

## 官方适配：DSH 0.3.0-rc.2

- **Cordis 4 根上下文**：`ctx.root` 在 Cordis 4 中读取即抛错，旧版因此中断 `settings` 注入回调，导致生成路由的停用清理与备份恢复静默失效。现改用 `Symbol.for('cordis.root')` 获取根上下文与 `hmr` 服务；在隔离 DSH 0.3.0-rc.2 实例中实测停用会移除生成路由并写备份，重新启用会自动恢复并消费备份。
- **桥接接口鉴权**：`connection.requestRejection` 已移除。桥接路由显式声明 `auth: 'required'`，由 DSH 0.3 的 WebServer/Connection 在进入处理器前校验 Host/Origin 与浏览器会话，并把已认证的 `PeerScope` 传入处理器。0.8.3 彻底删除 `requestRejection` / `hostAdmission` / loopback 旧回退；缺少已认证 Peer 时处理器 fail closed 返回 401。实测无 Cookie 返回宿主 401，伪造非受信任 Host 返回 403，带有效会话返回 200；不重复自建准入规则。
- **联网搜索选择**：私有字段 `web.searchProviderId` 已不存在。改为通过公开的 `web` 设置命名空间写 `searchProvider: commandcode`，并在关闭/卸载时只在当前值仍由本插件写入时恢复先前覆盖或 `unset`；HMR 热替换时多个实例共享同一持有状态；环境变量 `DSH_WEB_SEARCH_PROVIDER=commandcode` 已选择时不再写冗余覆盖。供应商注册带本地化标题与说明。
- **客户端槽位与主题**：`settings.plugins.tab` 已删除，迁移到 `settings.section`；`plugins.item` 在 0.3 中保留给官方内置插件，本插件不再注册，继续使用 `plugins.bundle.config` 与 `plugins.row.config`。移除对内部 `@deepseek-ai/dsh-client-ui-primitives` 的运行时 `require`，改用自有可访问控件与 SVG 图标；CSS 使用 rc.2 当前主题 token（焦点色、错误色、次级背景、等宽字体 `--ds-font-family-code`、switch thumb 等）。
- **样式由宿主托管**：删除 `installStyles()` / 引用计数 DOM 生命周期；客户端模块注册提供 `meta: () => ({ stylesheets: { 'client.css': { text: () => CSS } } })`，由 DSH 模块渲染器负责样式插入、排序、HMR 替换与卸载。`dsh.client` 不再声明 `immediately`，按需加载。
- **清单与依赖**：新增 `engines.dsh: "^0.3.0-rc.2"`、导出 `./icon`，Schemastery 依赖升至 `^3.20.0`。

## 官方适配：pi-ai 1.9 与官方 Command Code provider

- **按官方意图路由**：Claude / 仅支持 Messages 的模型 → Anthropic Messages；`gpt-*` 且支持 Responses → OpenAI Responses；其余支持 Chat 的模型优先 OpenAI Chat，否则回退 Responses/Messages。目录未给端点时 Claude → Anthropic、`gpt-*` → Responses、其他 → Chat。
- **Chat Completions compat**：默认写入 `thinkingFormat:'openai'`、`supportsReasoningEffort:true`、`supportsDeveloperRole:false`、`maxTokensField:'max_tokens'`，避免 Qwen/GLM/Kimi 等上游拒绝 `developer` 角色与 `max_completion_tokens`；`targetCompat` 可逐字段覆盖并新增 `requiresToolsWithToolHistory`（默认不发送）。旧版插件生成的二字段 compat 按插件所有权迁移，不覆盖用户真实自定义。
- **Adaptive thinking**：官方 provider 要求 Opus/Sonnet 4.6+/Sonnet 5+/Fable 5+ 等使用 adaptive thinking，旧 budget 形式会被网关拒绝。插件按泛化规则为相应 Claude 模型写入模型级 `compat:{forceAdaptiveThinking:true}`（Haiku 等不写入）。
- **容量、模态与推理元数据**：解析实时 API 新增的 `max_output_tokens`、`modalities.input`/`input_modalities`、`reasoning` 字段；优先级为 API > 套餐目录 > 官方家族兜底（Claude/GPT/Google 默认视觉，未声明推理默认开启）。生成路由显式写入 `defaultContextWindow:131072`、`defaultMaxTokens:32768`、`defaultInput:['text']`，避免继承宿主面向大模型的 `1M/128K` 默认容量。
- **空 compat 所有权修复**：DSH/Schemastery 给每个已解析模型与路由（OpenAI/Responses/Anthropic）补上的空 `chatTemplateKwargs` / `chatTemplateArgs` 被规范化，不再被当成手工修改。由此修复升级后生成 compat 被覆盖、旧档位幽灵路由无法清理、同步预览每次都报告全部模型 `compat` 更新等缺陷。
- **偏好校验与语义**：`modelPreferences.*.reasoningEfforts:false` 与 schema 对齐；目录/API 声明非推理的模型不会被 Balanced/Deep/Custom 正映射重新启用，客户端同时禁用其推理预设并显示“不支持推理参数”。
- **协议逃生口与行遮挡**：新增仅 YAML 的 `targetResponsesCompat`、`targetAnthropicCompat`，空值不写入，保留 pi-ai 默认；检测会覆盖生成字典路由的 `@deepseek-ai/dsh-llm-pi-ai/provider` 行并在同步诊断中提示。未启用未经 Command Code 网关确认的 beta 功能。
- **说明**：OpenAI 兼容 `thinkingFormat:'openai'` 下“关闭”代表不发送 `reasoning_effort`，不保证上游关闭内部思考。官方 provider 的 Go 套餐说明提示 API 访问主要面向 GOAT 及以上；本插件仍保留 Go 路由生成，Go 的订阅额度是否可用于 API 以厂商实时账户为准。

## 额度、用量与诊断准确性

- **月度进度单一账本**：旧版把 `/usage/summary.totalMonthlyCredits`（2–3 分钟聚合）与实时 `monthlyCredits` 相加，跨期时可能显示约 50% 的错误进度；`totalCredits` 还混入 purchased/free。现在 `report.monthly` 只从同一实时账本与已确认档位固定上限推导，带 `capSource`/`usedSource`/`known`/`suspect` 标记；旧汇总仅供诊断，不再驱动进度。
- **未知不是零**：缺失、为负或畸形窗口/余额/汇总字段保持缺失并附 `usedKnown`/`capKnown`；无正的上限或 used 不计算百分比。已知零余额（购买/赠送/月池）正确显示 0，耗尽月度池显示“已用尽”而非 0% 健康。
- **档位与订阅**：组织订阅查询失败时不回退到个人或 credits 来源的档位标签、不套用配置档位估算额度；返回 `activePlanKnown:false`、`tierKnown:false`、`organizationSubscriptionUnavailable:true` 与警告列表；UI 显示“账户档位未确认”。
- **美元折算**：没有订阅证据时才用配置档位回退；有证据但未映射（Ultra/Teams/Provider）→ `null`；Max 10×/20× 必须按上限/额度确认倍率，不确定或负值不再乱配区间。官方表刷新至 **2026-12-15**；`build-dollar-tables.mjs --check` 检查漂移与默认 14 天抓取年龄，`npm run verify:dollar` 可接入发布流程。
- **提醒、导入与诊断**：导入的 `alertThresholds` 逐字段合并并拒绝原型污染键；诊断报告真实 `requests`、HTTP 状态、耗时与 OpenAI/Anthropic/Responses 的 input/output/cache token 用量，对 OpenAI 流式请求 `include_usage` 并等待末尾 usage 帧；提前取消仍保留已测量用量，未返回 usage 则不输出伪造的 0；错误响应只保留受限文本。
- **用量读取与隐私**：`createUsageReportReader` 对同账户读取 single-flight + 3 秒 TTL，显式手动刷新 `fresh:true` 绕过缓存且失败不会伪装成旧成功；账户/凭据引用切换清空缓存、拒绝迟到响应；`report.raw` 改为标量白名单，不含 email、Stripe、组织或未知字段；`commandcode_usage`/诊断工具默认不泄露原始账户报文。

## 同步、轮询、恢复与清理

- 模型列表与目录页使用 `ETag` / `Last-Modified` 条件请求，304 复用已解析结果；目录失败回退时记录并提示原始抓取时间（`catalog.fetchedAt`）。
- 上下文守卫读取组合后 `compaction-basic` 的实际 `thresholdRatio`、`headroomTokens` 与精确 provider/model 策略，而非假设永远默认 0.8/65536；保留网关超限剪枝与二级压缩重试的取消/预算语义。
- 删除旧宿主 `requestRejection`/loopback 与 hostAdmission 回退代码和相关测试，保留 DSH 0.3 真实 PeerScope 契约。

## 客户端重构、视觉与可访问性

- **源码拆分与构建**：浏览器端作者源码拆为 `src/client/` 的 `styles.js`、`bootstrap.js`、`copy.js`、`helpers.js`、`store.js`、`bridge.js`、`format.js`、`describe.js`、`fields.js`、`components.js`、`controller.js`、`registration.js`；`scripts/build-client.mjs` 生成 lazy-CJS 包并校验产物，`npm run build:client` / `npm run verify:client` / `prepack` 接入。
- **布局与控件**：修复供应商页签竖排（`grid-auto-flow:column` 与指示条）、移除死的 SegmentedControl/Tabs 分支；焦点环使用主题 focus ring、hover 仅在 `hover:hover`、粗指针输入 16px、textarea 主题化、窄容器卡片/表单单列规则。
- **可访问性**：页签与档位 radiogroup roving tabindex、方向键/Home/End 且焦点跟随；进度条 `role=progressbar` 与 aria value；switch `aria-describedby`；未读徽章包含读屏语境；唯一 React `useId` 派生 DOM id；状态/错误/live region；模型控件与诊断选项带唯一可访问名称。
- **交互正确性**：模型/额度轮询受组件挂载和 `document.hidden` 门控，接口请求失败显示错误与更新时间且可恢复；管理 `busy` 禁用/重标主创建更新按钮并保留预览、先保存草稿再同步；导入模式或任何变更使旧导入预览失效、使用 host 返回的发现预览；数值输入校验与 `aria-invalid`；只读部署禁用编辑与同步但保留重新读取；诊断/通知/提醒/导入/模型管理文案中英本地化。
- **可用性**：模型管理显示已发布/下次同步/总数/筛选数、空发布警告；通知不截断 30 条且清空需二次确认；诊断结果本地化并显示模型、HTTP 状态与耗时；已确认/未确认订阅标签区分；数据时间与过期警告。

## 验证

- **离线全量**：475 项测试全部通过（75 suites，约 10.4 秒）。使用 `NODE_OPTIONS=--max-old-space-size=1024`、`--test-timeout=30000`、串行进程并实时监控内存，父/子进程总工作集峰值约 **509–513MB**。
- **真实 React DOM**：React 19 + JSDOM + Testing Library 19 项，覆盖页签键盘/焦点/布局、只读、唯一 ID、月度账本/未知/耗尽/旧宿主兼容、偏好保存与校验、非推理模型预设禁用、导入预览失效、管理 busy、诊断与通知确认、轮询可见性门控。DOM 进程单次实测峰值约 252–256MB，所有节点断言改为布尔身份检查，避免失败时 Node 深度 inspect JSDOM 节点导致内存失控；最终全量串行运行中该套件同样全部通过。
- **真实宿主冒烟**：`npm run verify:host` 在隔离的 DSH 0.3.0-rc.2 Web profile + 回环 fixture + 假密钥下 20 项通过：真实 WebServer 会话 Cookie、无凭据 401、恶意 Host 403、公开 `web.searchProvider` 写入、同步经真实 `llm-pi-ai` 校验写入、usage 账本、额度提醒、导出不含密钥、停用清理/备份、桥接注销、重新启用恢复并消费备份、重新持有搜索选择；无头 Chrome 用真实指针事件打开设置，确认 `style[data-path="client.css"]` 由宿主渲染器安装，概览/模型/用量/设置四页签均渲染且无未捕获异常，并输出 0.8.3 真实 PNG 截图。`--packed` 模式会安装最终发布 tarball 而非链接工作树，同样 20 项通过。
- **未实机验收**：真实付费/免费模型推理、真实网关长会话效果、真实反向代理/隧道域名与其他 profile/跨平台环境。当前本机凭据库中的 Command Code key 实测返回 HTTP 401 “expired”，因此本版不声称已完成真实上游调用验证；协议与容量行为依据官方源码/文档、公开目录及离线契约测试。

## 升级说明

- 从 0.8.2 升级：需宿主为 `0.3.0-rc.2` 或同一 0.3 版本线；0.2.x 及更早宿主请继续使用 0.8.2。升级后旧的插件生成 Chat compat 会自动迁移到官方四字段默认值；真实自定义保留。
- 已有生成路由可能因官方路由规则变化拆分为 OpenAI Chat / Anthropic / Responses 多条；手动同步先预览再确认。自定义或无法确认生成基线的路由仍受保护；同名动态 provider 行会在诊断中提示。
- 已修复 `reasoningEfforts:false` 的模型不会再被默认或预设写入正向推理映射；如曾手工给非推理模型写过正映射，请改回关闭/默认。
- 通过反代/域名访问时仍需在启动 `dsh web` 时声明 `--trusted-host`；插件继续遵循宿主同一规则。若异常退出留下悬空 `web.searchProvider: commandcode`，可在官方「网页搜索与获取」设置中改回「自动选择」。
