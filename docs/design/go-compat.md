# Command Code Go 档位实验兼容 · 调研与设计（go-compat）

日期：2026-12-28（Asia/Shanghai）  
状态：**官方 Go 模型目录快照、post-0.15 适配器/运行时接线与两项真实 Go `/v1/generate` 最小验收已落地；完整验收矩阵仍缺**。`lib/go-compatibility.js` 已落库（20 项单测通过），基于官方 `command-code@1.100.3` 静态核实 `/v1/generate`、NDJSON 非 SSE、`x-cli-surface`、`individual-go-v1` 识别；默认关闭、显式同意、版本/请求头变化需重确认、撤销与 kill switch 均已实现。Post-0.15 main 另有 `lib/go-provider.js`（适配器）、`lib/go-runtime.js`（仅 Go + 显式同意 + 有凭据时注册，条件变化即注销）、`lib/go-models.js`（从官方 CLI 远程目录 `GET /provider/v1/models?view=client` 核实的 70 个 Go 档模型冻结快照）、`lib/index.js` 的 manage/`ctx.inject(['llm'])` 接线（`models` 提供函数返回真实快照、`modelCatalogReady: true`）与仅设置页的同意 UI（`tests/go-models.test.mjs` 3 项、`tests/go-provider.test.mjs` 9 项、`tests/go-runtime.test.mjs` 8 项）。2026-12-28 用真实 Go 凭据（`planId=individual-go-v1`、`activePlanKnown=true`、`classifyAccount` → `go`、`isGo:true`，credits 10/0/0）经适配器完成 2 次 HTTP 200 最小 `/v1/generate` 请求（`deepseek/deepseek-v4.1-flash` reasoning/max-tokens 与 `moonshotai/Kimi-K2.7-Code` `ping` tool-calls），详细脱敏结果见 [go-provider.md](go-provider.md)。仍缺真实纯文本 text-delta、取消、401/403/429/配额、图片输入与真实宿主重试路径验收；默认保持关闭。0.15.0 不提供可用的 Go 档位兼容。

## 1. 结论摘要

1. **官方明确将 Go 限定在官方客户端**：Go 不属于 Provider API；官方文档写明 GOAT / Pro / Max 才包含 Provider API 访问，Provider API 请求在 Go 上返回 `403 upgrade_required`。因此任何 DSH 内的 Go 兼容都是非官方方向，**用户同意只表示对非官方实验功能的知情，不等于上游授权**。
2. **协议依据是官方 CLI 内部 bundle，不是公开 API 文档**：`command-code@1.100.3` 的 bundle 显示生成接口为 `POST https://api.commandcode.ai/v1/generate`，响应为**逐行 JSON（NDJSON）**（不是带 `data:` 前缀的 SSE），CLI 头含 `x-cli-surface` 等，计划表识别 `individual-go` 与 `individual-go-v1`。
3. **已实现**：`lib/go-compatibility.js` —— 默认关闭的守门与同意状态机（`GoCompatibilityGuard`/`createGoCompatibilityGuard`、显式 `accepted: true`、同意/实现/头三版本严格匹配、重确认、撤销、kill switch、不保存密钥、可序列化），账户分类（`classifyAccount` / `isGoAccount`，识别 `individual-go` / `individual-go-v1`，冲突/未知 fail-closed），以及纯协议转换（`goGenerateUrl`、`buildGoGenerateHeaders`、`toWireMessages`/`toWireTools`/`toWireSystem`、`buildGenerateRequest`、`parseGenerateEventLine` / `createGenerateEventParser` / `parseGenerateEventStream`、`classifyGenerateHttpError`、中英文文案）。
4. **已实现/真实验收进度**：Post-0.15 main 已实现传输/NDJSON→StreamChunk 状态机、运行时注册生命周期、manage/kill switch/`ctx.inject(['llm'])` 接线、仅设置页同意 UI 与真实设置持久化，以及 70 个 Go 模型的可审查快照与 `models`/`modelCatalogReady` 接线；真实 Go 账户已通过 2 次最小 `/v1/generate` 请求（reasoning→`max-tokens`、`tool-call`→`tool-calls`，均 HTTP 200）验证 CLI headers、NDJSON 事件、usage 去重与 StreamChunk 转换。仍缺真实纯文本 `text-*`、取消/超时、401/403/429/quota 错误体、图片/附件（当前显式 `UNSUPPORTED_CONTENT` fail-closed）、多轮工具回传、原生状态条与真实宿主重试路径演练。**不能宣称全路径已在 DSH 可用；默认保持关闭。** 具体事实与 blocker 见 [go-provider.md](go-provider.md)。

## 2. 已确认事实与来源

### 2.1 官方公开文档（访问日期：2026-12-28）

- **Go Plan — Command Code**：<https://commandcode.ai/docs/plans/go>。要点：Go plan 只在 Command Code 官方客户端可用（CLI 1.96.0+、desktop 0.2.4+、VS Code extension 0.2.7+）；不在第三方 harness 或脚本中提供；不含 Provider API 访问；Go 上的 API 请求返回 `403 upgrade_required`。
- **Provider API — Command Code**：<https://commandcode.ai/docs/provider>。要点：GOAT / Pro / Max 包含 Provider API；Go 无 API 访问；错误表列出 `403 upgrade_required`。

### 2.2 官方 CLI 包（静态检查，未联网执行）

- 包：`command-code@1.100.3`（npm：<https://www.npmjs.com/package/command-code/v/1.100.3>；tarball：<https://registry.npmjs.org/command-code/-/command-code-1.100.3.tgz>），检查日期 2026-12-28。
- 静态读取 `dist/cli.mjs` 与 changelog 确认：端点表含 `GENERATE: "/v1/generate"`；请求头可含 `content-type`、`user-agent: cli`、`x-command-code-version`、`x-cli-environment: production`、`x-cli-surface: cli`、`x-taste-learning: false`，以及按情况的 `x-session-id`、`x-project-slug`、`x-cmd-zdr`、`x-cmd-moat-credits`、`Authorization: Bearer …`；未发现 `x-co-flag`、`accept: text/event-stream` 或 `accept-encoding: identity`。流按行 `TextDecoder` + `JSON.parse` 读取裸 JSON，不剥 `data:`。
- 模型目录：CLI 的 `createModelCatalogManager` 以 `GET /provider/v1/models?view=client` 作为远程目录端点和内嵌目录兜底；远程请求仅带 `accept: application/json` 与条件 `if-none-match`（不带 Authorization），响应 `{schemaVersion,catalogVersion,refreshAfterSeconds,roles,data}`。CLI 的计划访问表将 `individual-go`/`individual-go-v1` 排在最前，仅允许非 hidden、`category=opensource` 且 `minimumPlan` 在计划 rank 内的模型；按此过滤 144 条远程目录得到 70 个 Go 模型。2026-12-28 匿名实测该端点 HTTP 200（`catalogVersion 8b7e791c…`），快照见 `lib/go-models.js`。
- 请求体信封含 `config`（工作目录、日期、环境、结构、git 信息等）、`memory` / `taste` / `skills`、`permissionMode`、可选 UUID `threadId`、`params`（`model`、`messages`、`tools`、`system`、`max_tokens` 默认 64000、`stream: true` 等）。静态 bundle 提及的事件含 `text-*`、`reasoning-*`、完整 `tool-call`、`tool-result`、`finish-step`/`finish`（`totalUsage`/`finishReason`/`rawFinishReason`）、`error`、`provider-metadata`、`cache-write-tokens`、`abort`；2026-12-28 真实 Go 流额外确认了 `start`、`start-step`、`reasoning-start/delta/end`、`tool-input-start/delta/end`、`tool-call`、`finish-step`、`finish` 及其字段。
- 计划表将 `individual-go`、`individual-go-v1` 映射为 Go；现有 `lib/usage.js` 的 `/alpha/*` 账户读取与官方 CLI 的 `/v1/*` 存在路径差异（见第 3 节）。
- 第三方旧插件 `@jiesou/dsh-commandcode-go-provider@0.1.17` 使用旧 `/alpha/generate` 与 `x-co-flag`，仅作历史旁证，不作为当前实现依据。

## 3. 未确认与缺口（必须诚实标注）

1. **服务端放行条件部分确认**：2026-12-28 的真实 Go 账户用 `POST /v1/generate` + `buildGoGenerateHeaders` 默认 CLI 头（`x-cli-surface: cli` 等，无 `x-co-flag`、无 Authorization 外泄）获得 HTTP 200；仍不能据此推断长期放行条件或所有账号/地区均可用，设备指纹/会话行为等未知。
2. **真实 Go 账户验收部分完成**：2026-12-28 实测 2 次最小请求（reasoning/max-tokens 与 tool-calls）均 HTTP 200；2026-12-29 又用同一真实 Go 账户实测 7 项边界：纯文本 `text-delta`（15 in / 2 out）、长输出（104 个 text-delta / 396 out tokens）、多轮 tool-result 回传（输入 331 tokens 被接受）、调用方中途取消（ABORTED，1.3s 内收敛）、错误 key 的 401（`failure.code='AUTH'`，密钥不回显）、图片输入 fail-closed（0 fetch / 0 key）、1ms 超时（`TIMEOUT`，单次 fetch 被中止）；详见 [go-provider.md](go-provider.md)。尚未实测 402/403 `upgrade_required`/429/quota 错误体（需消耗配额或付费档模型）、真实宿主 retry-coordinator 演练，以及 pause-turn 续跑。
3. **版本漂移**：`1.100.3` 是 2026-12-28 的静态快照；CLI 版本、头、端点、消息/事件结构变化都需更新版本指纹并重新确认。
4. **账户读取**：真实 Go 账户经仓库现有 `lib/usage.js` 的 `/alpha/whoami` + `/alpha/billing/*` 路径只读返回 `planId=individual-go-v1`、`activePlanKnown=true`、`source=personal`、`tier` 映射，`classifyAccount` 得 `kind:'go'`、`isGo:true`，credits 月度 10/已购 0/免费 0；`/v1/whoami` 差异不是当前门禁阻塞。仍需账户层持续保证 report 的 `plan.activePlanKnown` 不缺失。
5. **流适配层已实现并有真实样本**：`lib/go-provider.js` 已将真实 NDJSON（reasoning-start/delta/end、tool-input-*、完整 tool-call、finish-step/finish）转成 DSH chunks（块 index、tool-call arguments JSON 字符串、usage 去重/互斥计数字段、`rawFinishReason`/finishReason 映射、截断 `length`→`max-tokens`、空响应→`EMPTY_RESPONSE`、取消/超时/提前 EOF 失败）；尚未真实验证 `text-*`、`pause_turn` 自动续跑、server tool-result 回传/多轮与错误体原样展示。
6. **Go 模型目录已核实**：`lib/go-models.js` 冻结保存 2026-12-28 从 `GET /provider/v1/models?view=client` 获取并依 CLI 1.100.3 Go 计划规则过滤的 70 个模型；`lib/index.js` 已接入 `models` 与 `modelCatalogReady: true`。图片/附件路径仍未验证（显式 `UNSUPPORTED_CONTENT` fail-closed，快照仅宣传 text）；配额/429 分类与错误体细节未做真实 Go 验收；快照需随 `catalogVersion` 变化人工复核更新。
7. **UI/存储/宿主集成**：独立 `commandcode-go` provider、默认关闭的 runtime/kill switch、设置页同意弹窗（首次不预勾选、版本变化重确认）、状态持久化与 `llm.registerAdapter` 均已接入并有测试；仍缺原生状态条/面板实验标记、真实宿主 retry coordinator 路径演练与客户端对 401/403 的专门结构化展示验证。

## 4. 已实现模块：`lib/go-compatibility.js`

`lib/go-compatibility.js` 是当前仓库的实现（不是临时原型），依赖极少、纯逻辑、不联网、不读凭据库。

### 4.1 守门与同意

- 常量：`GO_COMPAT_DEFAULT_ENABLED = false`、`GO_COMPAT_CONSENT_DEFAULT_CHECKED = false`、`GO_COMPAT_HEADER_VERSION = '1.100.3'`、`GO_COMPAT_IMPLEMENTATION_VERSION = '1'`、`GO_COMPAT_CONSENT_VERSION = '1'`、`GO_COMPAT_GENERATE_PATH = '/v1/generate'`、`GO_COMPAT_FALLBACK_POLICY`、`GO_COMPAT_UI_DEFAULTS`、`GO_COMPAT_MESSAGE_KEYS`、`GO_COMPAT_COPY`。
- `classifyAccount(accountInfo)` / `isGoAccount(accountInfo)`：确认 `individual-go`、`individual-go-v1` 及 Go 前缀/明确 Go 显示名；非 Go 付费档位判为 `non-go`；缺失/未确认/冲突/`activePlanKnown === false`/组织订阅不可用/`blocked` 一律 `unknown` 或 `conflict`，fail-closed。支持 `planId`、`plan.planId`、`subscription.planId` 等真实账户字段。
- `GoCompatibilityGuard` / `createGoCompatibilityGuard(options)`：`canUse(accountInfo)` 返回 `{ allowed, visible, reason, needsConsent, needsReconsent, ... }`；`enable(request, accountInfo)` 要求非 kill switch、明确 Go 账户、`accepted === true`（严格布尔）且三版本逐项匹配，否则拒绝且不改变状态；`disable()` 撤销并清空；`setKillSwitch(enabled)` 独立急停，grant 不能覆盖；状态只白名单保存（`accepted`、时间、三版本），不接受密钥/Authorization 字段，损坏或带密钥状态 fail-closed；`serialize()`/`restore()` 往返。
- 文案：`userMessageKey` / `userMessage` / `copyFor` 的中英文案说明非官方、未获上游认可、模拟 CLI 头访问内部接口、可能失效、账号可能被限制/暂停/封禁，并建议升级 GOAT 使用官方 Provider API；401/403 原样保留、禁止回退。

### 4.2 纯协议转换（基于官方 CLI 1.100.3）

- `goGenerateUrl(baseURL)`：只接受 API 根，拒绝 `/provider/v1`、`/alpha`、`/v1` 路径、凭据、query、fragment，返回 `<origin>/v1/generate`。
- `buildGoGenerateHeaders(options)`：默认与官方 CLI 交互面头一致（`content-type: application/json`、`user-agent: cli`、`x-command-code-version: 1.100.3`、`x-cli-environment: production`、`x-cli-surface: cli`、`x-taste-learning: false`），可选 `sessionId` → `x-session-id`、`projectSlug` → `x-project-slug`、`cliSurfaceVersion`、`traceparent`、`zdr` → `x-cmd-zdr: 1`、`moatCreditsFirst`、`ossPrimaryProvider`、`apiKey` → `Authorization`；不含 `x-co-flag` 与 SSE accept 头；拒绝 CR/LF 注入。
- `toWireMessages` / `toWireToolName` / `toWireTools` / `toWireSystem`：工具名 `tool_search` → `search_tools`、`providerExecuted` 跳过、`tool_result` 拆为独立 `tool` turn、图片 data URL、工具输出文本块、system sections 与 ephemeral cache 等转换；输入不被修改。
- `buildGenerateRequest(input)`：生成 `{ config, memory, taste, skills, permissionMode, threadId?, mode?, promptCache?, subagent?, params }` 信封；默认 `max_tokens=64000`、`stream:true`；只保留合法 UUID threadId 与合法 reasoning effort。
- `parseGenerateEventLine` / `createGenerateEventParser` / `parseGenerateEventStream`：裸 NDJSON 行/增量 UTF-8 解析（跨 chunk、CRLF、无换行末行）；**不按标准 SSE 处理**。
- `classifyGenerateHttpError(status, bodyText)`：返回保留原始 status/body 的结果，`preserveStatus: true`、`preserveBody: true`、`fallbackAllowed: false`；`GO_COMPAT_FALLBACK_POLICY` 明确：付费账号不回退 CLI 伪装、Go 不回退 Provider API、鉴权错误不回退、保留鉴权状态与 body（调用方展示时需自行脱敏）。错误分类已细化：401 → `unauthorized`；402 → `quota-exhausted`；403 携配额文案且非 `upgrade_required` → `quota-exhausted`，否则 `forbidden`；429 携配额文案（`insufficient_quota` / `quota exhausted|exceeded|limit` / `credit balance` / `out of credits` / `billing limit` 等）→ `quota-exhausted`，否则 `rate-limit`；5xx → `server`；400 → `invalid-request`。

## 5. 测试与验证

- 命令：`node --test --test-timeout=60000 tests/go-compatibility.test.mjs`。
- 结果（2026-12-28）：**20 passed / 0 failed**。
- 覆盖：默认关闭、未预勾选、非 Go 隐藏、`individual-go-v1` 与 `planId` 识别/冲突/未确认/blocked 的 fail-closed、显式同意参数校验、三版本匹配与任一版本变化重确认、密钥不落盘、已同意后付费账户隔离、disable 撤销、kill switch 抑制/释放、序列化往返与损坏状态拒绝、中英文风险文案、URL/头 profile、消息/工具/系统转换、请求信封、NDJSON 行/增量/UTF-8 拆分流解析、401/403 原样保留与禁止回退。
- 相关测试（2026-12-29 增补）：`tests/go-compatibility.test.mjs` 20 项、`tests/go-provider.test.mjs` **21 项**（新增纯文本流、usage 缺失/不完整、`pause_turn`/空 stop fail-closed、工具输入增量、长输出 max-tokens、401/402/403/429/quota 分类与密钥脱敏、超时/取消清理、断连 TRANSPORT、abort 收敛待处理查询、多轮 tool-result 信封、unsupported content 预检等边界）、`tests/go-runtime.test.mjs` 8 项、`tests/go-models.test.mjs` 3 项、`tests/management-host.test.mjs` 的 Go host wiring 场景全部通过。真实 Go 账户已完成 2 次最小 `/v1/generate` 验收（见 [go-provider.md](go-provider.md)）；未执行真实纯文本/取消/401/403/429/quota/图片/多轮工具回传与真实宿主 retry 演练。全仓库测试以最近一次运行结果为准；0.15.0 隔离宿主与发布验证记录保留在前一版本文档。

## 6. 接入独立 `commandcode-go` Provider 仍需的工作

> **Post-0.15 状态更新**：下列第 1 条注册/隔离、第 2 条传输层、第 4 条流适配、第 5 条模型目录（70 模型快照 + `modelCatalogReady: true`）与第 6 条设置/同意/撤销/kill switch/UI 均已由 `go-provider.js`、`go-runtime.js`、`go-models.js`、`index.js` 与 client 设置页实现（保持默认关闭）；真实 Go 账户已通过 reasoning 与 tool-calls 两次最小请求验收。仍缺：纯文本真实流、取消/配额/错误体验收、多轮工具回传、原生状态条与真实宿主重试演练、图片/附件路径。以下列表保留为原始需求清单。

1. **Provider 注册与隔离**：新增独立 `commandcode-go` provider/route（当前**没有**注册）；只在 Go 账户且用户默认禁用->显式启用后可选，绝不改付费 GOAT/Pro/Max 的现有 Provider API 路径；关闭/401/403/kill switch 时不得自动回退到伪装头或另一通道。`GO_COMPAT_FALLBACK_POLICY` 需由宿主代码真正执行。
2. **传输层**：`goGenerateUrl` + `buildGoGenerateHeaders` 发 `POST`；API key 只从宿主 credentials seam 按请求取得；处理 AbortSignal、超时、空闲看门狗、HTTP/1.1 与 HTTP/2 兼容。
3. **账户身份**：账户读取层提供可信 `accountInfo`（含真实 `planId`）；当前 `/alpha/*` 与官方 CLI 的 `/v1/*` 差异需先确认；不得由用户手选配置或模型名推断 Go。
4. **流适配**：把 NDJSON 事件转换为宿主 `LlmAdapter` chunk 状态机（text/reasoning 开闭、完整 tool-call、`finish-step`/`finish` usage 去重、`rawFinishReason ?? finishReason`、截断即错误、`pause_turn` 续跑、error 透传、abort/取消）。
5. **模型目录与能力**：实现 Go 模型同步、上下文/输出上限、reasoning effort、图片支持与 `MODEL_NOT_IN_PLAN` 处理；目录来源与字段需按官方 CLI/服务端核实，未核实前不发布。
6. **UI/UX 与存储**：默认关闭的设置项；仅在确认 Go 账户且非 kill switch 时显示；首次同意复选框不预勾选并展示完整风险；显式提交 `accepted:true` + 三版本；版本变化重弹窗；用户可撤销；同意状态只保存白名单字段；不保存密钥或完整请求头。
7. **真实 Go 账户验收计划**：先在测试账户上用官方 CLI 1.100.3 抓取脱敏基线（URL/头/请求体/NDJSON 原始行），做字段级 diff；逐项验证短文本、reasoning、工具调用与回传、多轮、`pause_turn`、取消、截断、模型不在计划、401/403（含 Provider API 的 `403 upgrade_required` 原样显示且不触发伪装头回退）、429/配额；全部通过后才可把 Go 兼容升级为可选 provider，且始终默认关闭。任何版本/头变化都要重新确认与重测。

## 7. 安全、隐私与合规风险

- **条款/账号风险**：官方把 Go 限定在官方客户端；模拟 CLI 头属于未获上游认可的做法，可能导致账号限制、暂停、封禁或计费争议。产品文案必须直说，不能包装成“官方授权”。
- **检测风险**：服务端可能检查行为、指纹、会话或环境，未来可能加严。
- **密钥与请求体**：Authorization 只由调用方按请求注入；`/v1/generate` 的 `config` 会带本地工作目录/仓库信息（官方 CLI 行为），接入时须在隐私说明披露并可控制；401/403 原始 body 展示前需脱敏，但不得改状态码或转通道重试。
- **隐私边界**：本模块纯函数不联网；Provider 集成前必须在 [privacy](../privacy.md) 补充 Go 路径的出站数据说明。
- **不把未接线写成已交付**：lib 与 20 项测试只证明守门/转换逻辑；没有 provider、没有真实请求验收，不能声称 Go 在 DSH 可用。

## 8. 参考链接与核查日期

访问/核对日期均为 **2026-12-28（Asia/Shanghai）**：

- Go Plan 文档：<https://commandcode.ai/docs/plans/go>
- Provider API 文档：<https://commandcode.ai/docs/provider>
- 官方 CLI npm：<https://www.npmjs.com/package/command-code/v/1.100.3>；tarball：<https://registry.npmjs.org/command-code/-/command-code-1.100.3.tgz>
- 第三方旧插件（历史旁证）：<https://www.npmjs.com/package/@jiesou/dsh-commandcode-go-provider/v/0.1.17>

相关文档：[DETAIL](../DETAIL.md) · [实验特性](../experimental.md) · [路线图](../roadmap.md) · [兼容性](../compatibility.md)
