# Command Code Go 档位实验兼容 · 调研与设计（go-compat）

日期：2026-12-28（Asia/Shanghai）  
状态：**基础协议/守门与 post-0.15 适配器原型已落地；Go 目录与真实 Go 验收仍缺失**。`lib/go-compatibility.js` 已落库（20 项单测通过），基于官方 `command-code@1.100.3` 静态核实 `/v1/generate`、NDJSON 非 SSE、`x-cli-surface`、`individual-go-v1` 识别；默认关闭、显式同意、版本/请求头变化需重确认、撤销与 kill switch 均已实现。Post-0.15 main 另有 `lib/go-provider.js`（适配器）、`lib/go-runtime.js`（仅 Go + 显式同意 + 有凭据时以 `llm.registerAdapter(['commandcode-go'])` 注册，条件变化即注销）、`lib/index.js` 的 manage/`ctx.inject(['llm'])` 接线与仅设置页的同意 UI（`tests/go-provider.test.mjs` 8 项、`tests/go-runtime.test.mjs` 8 项）。**Go 模型目录故意保持为空（`models: () => []`，`modelCatalogReady: false`）；未发起真实 `/v1/generate` 请求，未用真实 Go 账户验收。** 2026-12-28 只读实测当前凭据为 `individual-goat`（`classifyAccount` → `non-go`、`isGo:false`），只验证了门禁隐藏。0.15.0 不提供可用的 Go 档位兼容。

## 1. 结论摘要

1. **官方明确将 Go 限定在官方客户端**：Go 不属于 Provider API；官方文档写明 GOAT / Pro / Max 才包含 Provider API 访问，Provider API 请求在 Go 上返回 `403 upgrade_required`。因此任何 DSH 内的 Go 兼容都是非官方方向，**用户同意只表示对非官方实验功能的知情，不等于上游授权**。
2. **协议依据是官方 CLI 内部 bundle，不是公开 API 文档**：`command-code@1.100.3` 的 bundle 显示生成接口为 `POST https://api.commandcode.ai/v1/generate`，响应为**逐行 JSON（NDJSON）**（不是带 `data:` 前缀的 SSE），CLI 头含 `x-cli-surface` 等，计划表识别 `individual-go` 与 `individual-go-v1`。
3. **已实现**：`lib/go-compatibility.js` —— 默认关闭的守门与同意状态机（`GoCompatibilityGuard`/`createGoCompatibilityGuard`、显式 `accepted: true`、同意/实现/头三版本严格匹配、重确认、撤销、kill switch、不保存密钥、可序列化），账户分类（`classifyAccount` / `isGoAccount`，识别 `individual-go` / `individual-go-v1`，冲突/未知 fail-closed），以及纯协议转换（`goGenerateUrl`、`buildGoGenerateHeaders`、`toWireMessages`/`toWireTools`/`toWireSystem`、`buildGenerateRequest`、`parseGenerateEventLine` / `createGenerateEventParser` / `parseGenerateEventStream`、`classifyGenerateHttpError`、中英文文案）。
4. **已实现但未验收/仍缺失**：Post-0.15 main 已实现 `lib/go-provider.js` 的传输/NDJSON→StreamChunk 状态机（8 项 fake-fetch 测试）、`lib/go-runtime.js` 的注册生命周期与 `lib/index.js` 的 manage/kill switch/`ctx.inject(['llm'])` 接线、仅设置页的同意 UI 与真实设置持久化；仍缺**经验证的 Go 模型目录**、图片路径（当前显式 `UNSUPPORTED_CONTENT` fail-closed）、真实 Go 账户的 `/v1/generate`/工具/取消/配额验收、原生状态条标记与真实宿主重试路径演练。**目前不能宣称「Go 在 DSH 可用」。** 具体 blocker 与当前账户只读结果见 [go-provider.md](go-provider.md)。

## 2. 已确认事实与来源

### 2.1 官方公开文档（访问日期：2026-12-28）

- **Go Plan — Command Code**：<https://commandcode.ai/docs/plans/go>。要点：Go plan 只在 Command Code 官方客户端可用（CLI 1.96.0+、desktop 0.2.4+、VS Code extension 0.2.7+）；不在第三方 harness 或脚本中提供；不含 Provider API 访问；Go 上的 API 请求返回 `403 upgrade_required`。
- **Provider API — Command Code**：<https://commandcode.ai/docs/provider>。要点：GOAT / Pro / Max 包含 Provider API；Go 无 API 访问；错误表列出 `403 upgrade_required`。

### 2.2 官方 CLI 包（静态检查，未联网执行）

- 包：`command-code@1.100.3`（npm：<https://www.npmjs.com/package/command-code/v/1.100.3>；tarball：<https://registry.npmjs.org/command-code/-/command-code-1.100.3.tgz>），检查日期 2026-12-28。
- 静态读取 `dist/cli.mjs` 与 changelog 确认：端点表含 `GENERATE: "/v1/generate"`；请求头可含 `content-type`、`user-agent: cli`、`x-command-code-version`、`x-cli-environment: production`、`x-cli-surface: cli`、`x-taste-learning: false`，以及按情况的 `x-session-id`、`x-project-slug`、`x-cmd-zdr`、`x-cmd-moat-credits`、`Authorization: Bearer …`；未发现 `x-co-flag`、`accept: text/event-stream` 或 `accept-encoding: identity`。流按行 `TextDecoder` + `JSON.parse` 读取裸 JSON，不剥 `data:`。
- 请求体信封含 `config`（工作目录、日期、环境、结构、git 信息等）、`memory` / `taste` / `skills`、`permissionMode`、可选 UUID `threadId`、`params`（`model`、`messages`、`tools`、`system`、`max_tokens` 默认 64000、`stream: true` 等）；事件类型含 `text-*`、`reasoning-*`、完整 `tool-call`、`tool-result`、`finish-step`、`finish`（含 `totalUsage`/`finishReason`/`rawFinishReason`）、`error`、`provider-metadata`、`cache-write-tokens`、`abort` 等。
- 计划表将 `individual-go`、`individual-go-v1` 映射为 Go；现有 `lib/usage.js` 的 `/alpha/*` 账户读取与官方 CLI 的 `/v1/*` 存在路径差异（见第 3 节）。
- 第三方旧插件 `@jiesou/dsh-commandcode-go-provider@0.1.17` 使用旧 `/alpha/generate` 与 `x-co-flag`，仅作历史旁证，不作为当前实现依据。

## 3. 未确认与缺口（必须诚实标注）

1. **服务端放行条件未知**：目前无法确认服务端只检查 CLI 版本头，还是同时检查 `x-cli-surface`、`x-session-id`、`x-project-slug`、`x-taste-learning`、`x-cmd-zdr`、设备/会话指纹或账号行为；不能声称只换几个头就一定能用，也不能声称一定被放行。
2. **真实 Go 账户验收未做**：没有真实请求、真实流式样本、工具调用回包或错误体验收。
3. **版本漂移**：`1.100.3` 是 2026-12-28 的静态快照；CLI 版本、头、端点、消息/事件结构变化都需更新版本指纹并重新确认。
4. **账户读取差异**：官方 CLI 1.100.3 使用 `/v1/*`，仓库 `lib/usage.js` 仍调用 `/alpha/whoami`、`/alpha/billing/*`；`/v1/whoami` 形状与 Go 档订阅限制未实测。守门需要的可信 `accountInfo`（含真实 `planId`）仍需由账户层保证。
5. **流适配层未完成**：模块只解析裸 NDJSON 为原始事件对象，尚未把它转换成 DSH `LlmAdapter` 的 chunk（块开闭/索引、完整工具调用闭合、usage 去重、`rawFinishReason ?? finishReason`、`finish-step` 与 `finish` 区分、`pause_turn` 续跑、截断检测、取消/空闲超时、server tool-result）。
6. **Go 模型目录/能力**、图片/附件、配额/429 分类、错误体细节未验证或未实现。
7. **UI/存储/宿主集成**：独立 `commandcode-go` provider、默认禁用的设置项、首次不预勾选的同意弹窗、设置持久化、kill switch 运营入口、i18n 均已设计但未接入运行时。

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
- `classifyGenerateHttpError(status, bodyText)`：返回保留原始 status/body 的结果，`preserveStatus: true`、`preserveBody: true`、`fallbackAllowed: false`；`GO_COMPAT_FALLBACK_POLICY` 明确：付费账号不回退 CLI 伪装、Go 不回退 Provider API、鉴权错误不回退、保留鉴权状态与 body（调用方展示时需自行脱敏）。

## 5. 测试与验证

- 命令：`node --test --test-timeout=60000 tests/go-compatibility.test.mjs`。
- 结果（2026-12-28）：**20 passed / 0 failed**。
- 覆盖：默认关闭、未预勾选、非 Go 隐藏、`individual-go-v1` 与 `planId` 识别/冲突/未确认/blocked 的 fail-closed、显式同意参数校验、三版本匹配与任一版本变化重确认、密钥不落盘、已同意后付费账户隔离、disable 撤销、kill switch 抑制/释放、序列化往返与损坏状态拒绝、中英文风险文案、URL/头 profile、消息/工具/系统转换、请求信封、NDJSON 行/增量/UTF-8 拆分流解析、401/403 原样保留与禁止回退。
- 未执行：真实 Go 账户请求、真实流式/工具/取消/额度验收、provider 集成测试。全仓库离线测试当前为 **796 tests / 114 suites / 796 pass**，其中本模块 20 项。0.15.0 本地最终 tarball 隔离宿主验证已通过（DSH 0.4.0-rc.1 完整 58 项；0.3.0-rc.2 与 0.4.0-rc.1 `--no-ui` 各 21 项）；0.15.0 已于 2026-12-28 发布，GitHub Actions main CI 与 tag Release workflow 均已全绿（npm job 实际跳过发布，npm 未发布）；真实 Desktop 会话 0.15 复验仍待验证；Android 真机 0.15 复验已在发布后补做（含用户真实 GOAT Key 保存/刷新/账户用量/重启持久化，见 [Android 真机复验](android-verification.md)；当前账户为 GOAT，不含 Go 订阅验收）。这些均不构成 Go provider 集成或真实 Go 账户验收。

## 6. 接入独立 `commandcode-go` Provider 仍需的工作

> **Post-0.15 状态更新**：下列第 1 条注册/隔离、第 2 条传输层、第 4 条流适配与第 6 条设置/同意/撤销/kill switch/UI 均已由 `go-provider.js`、`go-runtime.js`、`index.js` 与 client 设置页实现（保持默认关闭；模型目录仍为空）。仍缺：经验证的 Go 模型目录（当前凭据为 GOAT，无法验证）、真实 Go 账户验收（含工具/取消/配额）、原生状态条与真实宿主重试演练、图片/附件路径。以下列表保留为原始需求清单。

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
