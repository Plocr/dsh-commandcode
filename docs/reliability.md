# 0.15 可靠性矩阵

范围：本仓库 `dsh-commandcode` 0.15.0 中与用户 0.15 清单可靠性条目相关的实现与测试。结论以实际读到的代码和实际跑出的测试为准；由 DSH 宿主（`llm-pi-ai` 适配器 / agent loop）负责、本仓库无法本地验证的行为，不标为“已实现”。

> **Post-0.15 main 更新（不改变下方 0.15 时点矩阵）**：`classifyDiagnostic` 已新增独立 `quota-exhausted` 分类——429 携带 `insufficient_quota`/配额文案、403 配额文案、402 或显式 `QUOTA`/`ACCOUNT_QUOTA` 代码不再被折叠为 `rate-limited`/`permission-denied`；客户端诊断结果映射为“额度耗尽 / quota exhausted”。`tests/diagnostics.test.mjs` 与真实 React DOM 诊断场景已覆盖。`diagnoseModel` 对损坏的完整 SSE 帧返回独立 `stream-corrupt`（`STREAM_CORRUPT`）分类，客户端映射为“流损坏 / corrupt stream”，与截断/无终态导致的 `stream-failed` 区分；损坏帧只请求一次、不自动重发，`tests/diagnostics.test.mjs`、`tests/reliability-matrix.test.mjs` 与 DOM 诊断场景已覆盖。账户用量端点全 402 时报告 `blocked:'quota-exhausted'`；全 429 时 `lib/usage.js` 对每个 429 错误响应至多读取 4 KiB 并立即取消剩余流，只提取“是否配额信号”的布尔值：全部失败端点均命中 `insufficient_quota`/配额文案/配额错误码时才报告 `blocked:'quota-exhausted'`，否则仍为 `blocked:'rate-limited'`（混合失败、仅部分端点命中仍不命名原因，4 KiB 之后的文案不读取；响应正文/错误 `message`/错误码文本不进入 `failures`、报告、日志或 UI）。`describeUsage`、dsh-go 原生面板失败文案、密钥验证的 `key-verify-rate-limited`/`key-verify-quota-exhausted` 错误码与客户端中英文提示均已覆盖这些 `blocked` 原因，TUI 原样显示。通用工具 schema 归一化新增未接线的纯函数模块 `lib/tool-schema.js` 与 `tests/tool-schema.test.mjs`（不构成运行时能力）。REASONING_LIMIT 仍无本仓库执行点：重试只由宿主 `retryPolicy` 引擎执行，宿主是否发出/识别该码无法本地确认；本轮未改重试白名单（`tests/pi-ai.test.mjs` 精确锁定且不在写入范围），不伪造本地重试。

状态口径：

- **已实现且有本地测试**：本仓库有对应行为实现，且本次新增的 `tests/reliability-matrix.test.mjs` 有行为断言。
- **已实现但测试在既有文件**：本仓库有实现，覆盖仅在既有测试文件中；本次矩阵测试未重复覆盖。
- **未实现或未确认**：本仓库无实现，或仅有间接/协议拼装实现，通用行为在宿主侧、无法在本仓库验证。

## 状态总表

| # | 清单条目 | 状态 | 本仓库实现（代码引用） | 本地测试引用 | 结论 / 缺口 |
|---|---|---|---|---|---|
| 1 | REASONING_LIMIT 有界重试 | 未实现或未确认（仍为宿主侧） | 本轮未改。`lib/`、`tests/`、`docs/`、`src/`、`scripts/` 均无该错误码的本地处理；`lib/pi-ai.js` 的 `COMMAND_CODE_RETRY_POLICY`（63-68）仍只向宿主声明 `retryableCodes`，不含 `REASONING_LIMIT`，插件没有执行模型请求重试的本地路径 | 既有 `tests/pi-ai.test.mjs` / `tests/reliability-matrix.test.mjs` 只断言策略形状，不能证明 `REASONING_LIMIT` 重试 | 进一步评估：本插件只向宿主写入 `retryPolicy`，是否发出/识别 `REASONING_LIMIT`、重试几次、重试是否有效均属宿主行为，本地无法验证；把该码写入白名单也仅是宿主策略声明。`tests/pi-ai.test.mjs` 精确锁定当前白名单且不在本次写入范围，故本轮不改为导出的重试承诺，也不造本地重试。 |
| 2 | 上下文溢出触发压缩 / pruner | 已实现且有本地测试 | `lib/recovery.js`：`guardTokens`（162-171）、`installContextGuard`（359-406；380-388 在达到 guard 预算时调 `pruneToolResults`）、`installOverflowRecovery`（421-579；`compactIfNeeded` 454-468、首次仅 prune / 二次升级压缩 525-539、`attempts` 预算 519-523、成功不重试 556-567、`assistant/message` 与 idle 重置 571-578）、`pruneToolResults`（325-343） | 新增 `tests/reliability-matrix.test.mjs`：`context overflow triggers the pruner before the request`（1 项）、`overflow recovery prunes, compacts once, and respects its budget`（3 项）；既有 `tests/recovery.test.mjs`（331 / 340 / 414 / 511 / 557 / 670 / 747 行附近）与 `tests/plugin.test.mjs`（1728 行起挂载态） | 溢出恢复只作用于本插件生成的路由，且仅认领 gateway 溢出文案或“会话已进 guard 预算”的 size-related 失败；pruner 与 compaction 本身是宿主服务 |
| 3 | 工具 schema 归一化 | 已实现但未接线（仅纯函数模块与单测；运行时仍由宿主承担） | 新增 `lib/tool-schema.js`：`normalizeToolDefinition`、`normalizeToolForProtocol`、`normalizeToolsForProtocol`（接受 OpenAI Chat / Responses / Anthropic 及中性形状并互转；拒绝非法名、非对象根、非 JSON/循环 schema、冲突声明与重复工具名；仅在 OpenAI 形状输出并应用 `strict` 递归归一化）。`lib/diagnostics.js` 的 `toolRequest`（235-248）仍按协议独立拼装最小 `diagnostic_ping` schema | 新增 `tests/tool-schema.test.mjs`（6 项）；既有 `tests/reliability-matrix.test.mjs`：`diagnostic tool schema per protocol`（1 项） | **未接入任何正式路由/请求路径**（模块只被自身测试引用），不能计为已交付运行时能力；真实请求的工具 schema 归一化/校验仍由宿主 `llm-pi-ai` 适配器承担，本仓库无法验证宿主行为 |
| 4 | 流损坏即失败 | 已实现且有本地测试（诊断路径；失败分类有失真） | `lib/diagnostics.js`：`streamOutcome`（240-268；完整帧 JSON 无效即 throw，251 行；带内 `error` / `response.failed` / `response.incomplete` 记 `failed`，260 行）；`diagnoseModel` 流模式（346-354）与 catch（355-377）返回 `ok:false`；`limitedText`（153-211）拒绝超 1 MiB。`lib/recovery.js` 的 `SIZE_RELATED_FAILURE_CODES`（77 行）含 `STREAM_CLOSED`，仅在 guard 预算内认领 | 新增 `tests/reliability-matrix.test.mjs`：`corrupt or incomplete streams fail instead of passing`（2 项）；既有 `tests/diagnostics.test.mjs`（7 / 21 / 28 行）与 `tests/recovery.test.mjs`（264 / 557 / 569 行） | 真实缺口：损坏帧返回 `code:'diagnostic-failed'`，但 `classifyDiagnostic`（15-31 行，19 行）把 `diagnostic-failed` 映射为 `network`，UI 无法把流损坏与网络故障区分；新增测试只断言失败 / 非 accepted，不把该误分类锁成预期。真实对话流的中断处理在宿主适配器侧 |
| 5 | 缓存读取回落检测 | 已实现且有本地测试 | `lib/probe.js`：`usageOfPayload`（120-147；`cacheReadTokens` 依次取 `cache_read_input_tokens` → `prompt_tokens_details.cached_tokens` → `input_tokens_details.cached_tokens`，137-141 行；非法高优先级值回落下一拼写、显式 0 保留、无字段不造 0）；`mergeUsage`（155-168）保留前片段缓存计数。`lib/model-economics.js`：`rates`（26-35；未声明缓存读/写费率回落到 input 费率，31-32 行；显式 0 保留、负值拒绝） | 新增 `tests/reliability-matrix.test.mjs`：`cache-read fallback detection`（3 项）；既有 `tests/probe.test.mjs`（44 / 62 / 72 / 230 / 239 行） | 无已知缺口（就“令牌字段回落”与“缓存费率回落”这两个含义而言） |
| 6 | 401 / 403 / 429 / 额度耗尽分类 | 已实现且有本地测试（all-429 配额信号已补；其余边界如下） | 诊断：`lib/diagnostics.js` 的 `isQuotaCode`（18）、`isQuotaWording`（24）、`classifyDiagnostic`（33-52，429 配额文案/`insufficient_quota`/`ACCOUNT_QUOTA`/`QUOTA`/`billing_hard_limit_reached` → `quota-exhausted`）。账户端点：`lib/usage.js` 的 `quotaSignalInPayload`（239）、`quotaSignalFromResponse`（280，429 有界 4 KiB、读取后取消）、`getJson`（338）与 `fetchUsageReport`（608/640/744）——全 401/403 `blocked:'invalid-key'`、全 5xx `'service-unavailable'`、全网络失败 `'network'`、全 402 `'quota-exhausted'`、全 429 且所有失败端点均有配额信号 `'quota-exhausted'`，否则全 429 `'rate-limited'`。额度窗口：`readWindow` 保留 `exceeded`，`creditLines` 输出 `exceeded`，`lib/dsh-go-native.js` 显示“额度已用尽”/bad 态 | 本次新增：`tests/usage.test.mjs` 3 项（全 429 配额信号/正文不外泄、部分命中不命名、4 KiB 有界读取并取消）、`tests/reliability-matrix.test.mjs` 全 429 配额信号断言、`tests/diagnostics.test.mjs` 配额 helper/错误码断言；既有 `tests/dsh-go-native.test.mjs`（340 行）等 | 已补：诊断 429 配额分类；账户全 429 当且仅当每个失败端点响应均给出配额信号时命名 `quota-exhausted`，响应正文不落盘/不输出。剩余边界：混合状态失败（如 429+402）、仅部分端点命中仍不命名原因；4 KiB 之后的配额文案不读取；额度已耗尽仍不直接改变聊天错误分类；403 订阅/权限仍按密钥拒绝处理 |
| 7 | 重试预算与重复计费保护 | 已实现且有本地测试（插件侧保护；真实计费幂等未确认） | `lib/pi-ai.js`：有界策略 `COMMAND_CODE_RETRY_POLICY`（63-68；`maxRetries: 8`、750→15000ms 上限、jitter 0.2、仅瞬态码，排除 `INVALID_TOOL_ARGUMENTS`）；`LEGACY_COMMAND_CODE_RETRY_POLICY`（76-81）→ `GENERATED_ROUTE_DEFAULTS.retryPolicy`（307 行）→ `refreshOps`（400-409）把旧生成策略升级为当前策略并保留手写策略；`buildRouteProfile`（223-225）按宿主 schema 支持与开关决定是否写。`lib/recovery.js`：attempt 预算（519-523）、无进展不重试（525-539）、成功不重试（556-567）。`lib/usage.js`：`createUsageReportReader`（877-962）合并并发同名读，避免重复扇出 | 新增 `tests/reliability-matrix.test.mjs`：`bounded retry budget and duplicate-billing guards`（2 项）；既有 `tests/pi-ai.test.mjs`（159 / 705 / 724 行）、`tests/recovery.test.mjs`（331 / 340 / 505 / 511 / 519 / 525 / 534 行）、`tests/usage-reader.test.mjs` | 缺口/边界：实际重试执行在宿主 `llm-pi-ai` 的 `retryPolicy` 引擎，本仓库只生成/迁移策略并做本地溢出重试守卫；provider 侧是否对重试请求去重计费不在本仓库可验证范围，不能宣称“保证不重复计费”。插件侧可证的保护是：瞬态码白名单、确定性工具参数错误不重试、成功/无进展不重试、attempt 次数有界、并发用量读取合并 |

## 发现到的真实缺口

1. **REASONING_LIMIT 仍无本地落点（宿主侧不可验证）**：全仓库未出现其处理逻辑；`COMMAND_CODE_RETRY_POLICY` 也未把它列入可重试码。本轮评估结论是：写入白名单也仅是宿主策略声明，宿主是否发出/识别该码、是否执行重试无法本地确认，且 `tests/pi-ai.test.mjs` 锁定当前白名单不在本次写入范围，因此不改策略、不造本地重试；若 0.15 要求由插件保证，需宿主契约明确后再做。
2. **通用工具 schema 归一化仅为未接线纯函数模块**：`lib/tool-schema.js` 与 `tests/tool-schema.test.mjs` 已实现并测试协议互转、非法输入拒绝和 OpenAI strict 归一化，但没有任何生产模块导入它；真实请求的工具 schema 仍由宿主承担，不能把模块测试当作运行时能力交付。
3. **流损坏失败被折叠为 network**：损坏 SSE 帧正确使诊断 `ok:false` 且 `code:'diagnostic-failed'`，但 `classifyDiagnostic` 将 `diagnostic-failed` 归为 `network`，丢失了“流损坏”语义。（post-0.15 main 已修：独立 `stream-corrupt` 分类与 `STREAM_CORRUPT` 错误码，客户端显示“流损坏”；截断/无终态流保持 `stream-failed`，两者均 `ok:false` 且不重发；真实对话流的中断处理仍在宿主适配器侧。）
4. **额度耗尽分类**：诊断 `classifyDiagnostic` 的 `quota-exhausted` 区分已在 post-0.15 main 补齐；账户端点全 402 → `blocked:'quota-exhausted'`、全 429 时由本次补上的有界错误响应体信号判定（仅全部失败端点都给出配额信号才命名 `quota-exhausted`，否则 `rate-limited`），响应正文/错误文本不保留、不输出；`describeUsage`、dsh-go 原生面板、密钥验证错误码/客户端文案与测试均已覆盖。剩余：混合失败或仅部分端点命中仍不命名原因、超出 4 KiB 的文案不读取；`exceeded` 仍只体现在额度窗口与展示层，不直接改变聊天错误分类。
5. **重复计费只做到插件侧策略与守卫**：重试是否实际执行、provider 是否对重试去重计费均属于宿主/服务端行为，本地测试无法证明。

## 运行命令与结果

新增测试前基线（10 个相关既有文件）：

```text
node --test --test-timeout=60000 tests/recovery.test.mjs tests/pi-ai.test.mjs tests/provider-lifecycle.test.mjs tests/usage.test.mjs tests/usage-index.test.mjs tests/usage-reader.test.mjs tests/usage-audit-transfer.test.mjs tests/catalog.test.mjs tests/plans.test.mjs tests/diagnostics.test.mjs
# tests 298 / suites 43 / pass 298 / fail 0
```

本次新增矩阵测试：

```text
node --test --test-timeout=60000 tests/reliability-matrix.test.mjs
# tests 15 / suites 7 / pass 15 / fail 0
```

附加核对的既有缓存/额度测试：

```text
node --test --test-timeout=60000 tests/probe.test.mjs tests/dsh-go-native.test.mjs tests/session-usage.test.mjs
# tests 38 / suites 6 / pass 38 / fail 0
```

说明：运行期间工作区存在其他并行改动（例如 `lib/dollar-equivalents.js`）。当时 `tests/model-economics.test.mjs` 在导入阶段失败（`lib/dollar-equivalents.js` 未导出 `modelPlanValue`）；lead 随后刷新官方积分换算快照并修复生成器删除 `modelPlanValue` 导出的回归，**现在该测试 5/5 通过**（`node --test --test-timeout=60000 tests/model-economics.test.mjs`），全仓库离线测试为 **796 tests / 114 suites / 796 pass**。缓存费率回落行为由 `tests/reliability-matrix.test.mjs` 的 `cache-read fallback detection` 直接覆盖。

### Post-0.15 本轮补充结果

本轮只改 `lib/diagnostics.js`、`lib/usage.js`、新增 `lib/tool-schema.js` 及对应测试/文档；`lib/pi-ai.js` 的 `REASONING_LIMIT` 策略改动经评估后回退（见上表第 1 行），`tests/pi-ai.test.mjs` 未改。工作树同时存在其他成员的并行改动（如 `lib/model-economics.js`、`lib/session-usage.js`、`src/client/*`、`lib/client.js` 产物等），下列全量结果是快照。

语法检查（逐文件执行 `node --check`，全部通过）：

```text
node --check lib/diagnostics.js
node --check lib/usage.js
node --check lib/tool-schema.js
node --check tests/diagnostics.test.mjs
node --check tests/usage.test.mjs
node --check tests/reliability-matrix.test.mjs
node --check tests/tool-schema.test.mjs
```

定向测试：

```text
node --test --test-timeout=60000 tests/diagnostics.test.mjs tests/usage.test.mjs tests/reliability-matrix.test.mjs tests/tool-schema.test.mjs
# tests 99 / suites 14 / pass 99 / fail 0

node --test --test-timeout=60000 tests/redaction.test.mjs tests/usage-reader.test.mjs tests/usage-index.test.mjs tests/usage-audit-transfer.test.mjs tests/pi-ai.test.mjs
# tests 79 / suites 13 / pass 79 / fail 0
```

全量（含并行改动快照；中途曾观测到 3 个与并行会话用量改动相关的 `tests/client.test.mjs` 失败，最后一次运行已被并行改动修复）：

```text
node tests/run.mjs
# tests 876 / suites 124 / pass 876 / fail 0
```

本轮定向测试与脱敏测试全绿；全量最后快照 876/876 通过。
