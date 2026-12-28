# 0.15 可靠性矩阵

范围：本仓库 `dsh-commandcode` 0.15.0 中与用户 0.15 清单可靠性条目相关的实现与测试。结论以实际读到的代码和实际跑出的测试为准；由 DSH 宿主（`llm-pi-ai` 适配器 / agent loop）负责、本仓库无法本地验证的行为，不标为“已实现”。

> **Post-0.15 main 更新（不改变下方 0.15 时点矩阵）**：`classifyDiagnostic` 已新增独立 `quota-exhausted` 分类——429 携带 `insufficient_quota`/配额文案、403 配额文案、402 或显式 `QUOTA`/`ACCOUNT_QUOTA` 代码不再被折叠为 `rate-limited`/`permission-denied`；客户端诊断结果映射为“额度耗尽 / quota exhausted”。`tests/diagnostics.test.mjs` 与真实 React DOM 诊断场景已覆盖。`diagnoseModel` 对损坏的完整 SSE 帧返回独立 `stream-corrupt`（`STREAM_CORRUPT`）分类，客户端映射为“流损坏 / corrupt stream”，与截断/无终态导致的 `stream-failed` 区分；损坏帧只请求一次、不自动重发，`tests/diagnostics.test.mjs`、`tests/reliability-matrix.test.mjs` 与 DOM 诊断场景已覆盖。账户用量端点全 429 失败时现在报告 `blocked:'rate-limited'`、全 402 时报告 `blocked:'quota-exhausted'`（混合失败仍不命名原因；失败响应体不读取，因此不按其中配额文案细分）；`describeUsage`、dsh-go 原生面板失败文案、密钥验证的 `key-verify-rate-limited`/`key-verify-quota-exhausted` 错误码与客户端中英文提示均有覆盖，TUI 原样显示该 `blocked` 原因。剩余：REASONING_LIMIT 与通用工具 schema 归一化缺口仍在。

状态口径：

- **已实现且有本地测试**：本仓库有对应行为实现，且本次新增的 `tests/reliability-matrix.test.mjs` 有行为断言。
- **已实现但测试在既有文件**：本仓库有实现，覆盖仅在既有测试文件中；本次矩阵测试未重复覆盖。
- **未实现或未确认**：本仓库无实现，或仅有间接/协议拼装实现，通用行为在宿主侧、无法在本仓库验证。

## 状态总表

| # | 清单条目 | 状态 | 本仓库实现（代码引用） | 本地测试引用 | 结论 / 缺口 |
|---|---|---|---|---|---|
| 1 | REASONING_LIMIT 有界重试 | 未实现或未确认 | 无。`lib/`、`tests/`、`docs/`、`src/`、`scripts/` 均无该错误码处理；唯一重试策略是 `lib/pi-ai.js` 的 `COMMAND_CODE_RETRY_POLICY`（63-68），其 `retryableCodes` 不含 `REASONING_LIMIT` | 无 | 本插件只向宿主写入 `retryPolicy`，不执行重试；宿主是否识别并重试 `REASONING_LIMIT` 未在本仓库确认，不能宣称已覆盖 |
| 2 | 上下文溢出触发压缩 / pruner | 已实现且有本地测试 | `lib/recovery.js`：`guardTokens`（162-171）、`installContextGuard`（359-406；380-388 在达到 guard 预算时调 `pruneToolResults`）、`installOverflowRecovery`（421-579；`compactIfNeeded` 454-468、首次仅 prune / 二次升级压缩 525-539、`attempts` 预算 519-523、成功不重试 556-567、`assistant/message` 与 idle 重置 571-578）、`pruneToolResults`（325-343） | 新增 `tests/reliability-matrix.test.mjs`：`context overflow triggers the pruner before the request`（1 项）、`overflow recovery prunes, compacts once, and respects its budget`（3 项）；既有 `tests/recovery.test.mjs`（331 / 340 / 414 / 511 / 557 / 670 / 747 行附近）与 `tests/plugin.test.mjs`（1728 行起挂载态） | 溢出恢复只作用于本插件生成的路由，且仅认领 gateway 溢出文案或“会话已进 guard 预算”的 size-related 失败；pruner 与 compaction 本身是宿主服务 |
| 3 | 工具 schema 归一化 | 未实现或未确认（仅诊断探测按协议拼装最小 schema） | 本仓库无通用工具 schema 归一化。仅有 `lib/diagnostics.js` 的 `toolRequest`（213-226）按 openai / responses / anthropic 构造最小 `diagnostic_ping` schema；`receivedTool`（228-238）只接受空对象调用 | 新增 `tests/reliability-matrix.test.mjs`：`diagnostic tool schema per protocol`（1 项）；既有 `tests/diagnostics.test.mjs`（40 行） | 真正的工具 schema 归一化/校验由宿主 `llm-pi-ai` 适配器承担，本仓库未实现也无法本地验证；现有测试只覆盖诊断请求的协议兼容形状，不等于通用归一化 |
| 4 | 流损坏即失败 | 已实现且有本地测试（诊断路径；失败分类有失真） | `lib/diagnostics.js`：`streamOutcome`（240-268；完整帧 JSON 无效即 throw，251 行；带内 `error` / `response.failed` / `response.incomplete` 记 `failed`，260 行）；`diagnoseModel` 流模式（346-354）与 catch（355-377）返回 `ok:false`；`limitedText`（153-211）拒绝超 1 MiB。`lib/recovery.js` 的 `SIZE_RELATED_FAILURE_CODES`（77 行）含 `STREAM_CLOSED`，仅在 guard 预算内认领 | 新增 `tests/reliability-matrix.test.mjs`：`corrupt or incomplete streams fail instead of passing`（2 项）；既有 `tests/diagnostics.test.mjs`（7 / 21 / 28 行）与 `tests/recovery.test.mjs`（264 / 557 / 569 行） | 真实缺口：损坏帧返回 `code:'diagnostic-failed'`，但 `classifyDiagnostic`（15-31 行，19 行）把 `diagnostic-failed` 映射为 `network`，UI 无法把流损坏与网络故障区分；新增测试只断言失败 / 非 accepted，不把该误分类锁成预期。真实对话流的中断处理在宿主适配器侧 |
| 5 | 缓存读取回落检测 | 已实现且有本地测试 | `lib/probe.js`：`usageOfPayload`（120-147；`cacheReadTokens` 依次取 `cache_read_input_tokens` → `prompt_tokens_details.cached_tokens` → `input_tokens_details.cached_tokens`，137-141 行；非法高优先级值回落下一拼写、显式 0 保留、无字段不造 0）；`mergeUsage`（155-168）保留前片段缓存计数。`lib/model-economics.js`：`rates`（26-35；未声明缓存读/写费率回落到 input 费率，31-32 行；显式 0 保留、负值拒绝） | 新增 `tests/reliability-matrix.test.mjs`：`cache-read fallback detection`（3 项）；既有 `tests/probe.test.mjs`（44 / 62 / 72 / 230 / 239 行） | 无已知缺口（就“令牌字段回落”与“缓存费率回落”这两个含义而言） |
| 6 | 401 / 403 / 429 / 额度耗尽分类 | 已实现且有本地测试（存在分类缺口） | 401/403/429：`lib/diagnostics.js` 的 `classifyDiagnostic`（15-31 行，21-23）。账户端点全 401/403：`lib/usage.js` 的 `fetchUsageReport`（485-627 行，616-625）记 `blocked:'invalid-key'`、全 5xx `'service-unavailable'`、全网络失败 `'network'`。额度耗尽：`readWindow`（265-282）保留 `exceeded`；`creditLines`（735-776，768 行）输出 `exceeded`；`lib/dsh-go-native.js`（297-313 行，307 行；500-504 行）显示“额度已用尽”/bad 态 | 新增 `tests/reliability-matrix.test.mjs`：`HTTP auth, rate, and quota-exhaustion classification`（3 项）；既有 `tests/diagnostics.test.mjs`（392-407，仅覆盖 401/429）、`tests/usage.test.mjs`（201-202 / 320-346 / 868-871 行）、`tests/dsh-go-native.test.mjs`（340 行） | 缺口：额度耗尽没有独立传输错误分类——带 “monthly quota exhausted” 文案的 429 仍判为 `rate-limited`（新增测试按现状刻画）；账户端点 429 不会被命名为 `blocked` 原因，只进入失败串；额度耗尽只在账户窗口数据/UI 中表达，不用于聊天错误分类。403 仅新增测试覆盖 |
| 7 | 重试预算与重复计费保护 | 已实现且有本地测试（插件侧保护；真实计费幂等未确认） | `lib/pi-ai.js`：有界策略 `COMMAND_CODE_RETRY_POLICY`（63-68；`maxRetries: 8`、750→15000ms 上限、jitter 0.2、仅瞬态码，排除 `INVALID_TOOL_ARGUMENTS`）；`LEGACY_COMMAND_CODE_RETRY_POLICY`（76-81）→ `GENERATED_ROUTE_DEFAULTS.retryPolicy`（307 行）→ `refreshOps`（400-409）把旧生成策略升级为当前策略并保留手写策略；`buildRouteProfile`（223-225）按宿主 schema 支持与开关决定是否写。`lib/recovery.js`：attempt 预算（519-523）、无进展不重试（525-539）、成功不重试（556-567）。`lib/usage.js`：`createUsageReportReader`（877-962）合并并发同名读，避免重复扇出 | 新增 `tests/reliability-matrix.test.mjs`：`bounded retry budget and duplicate-billing guards`（2 项）；既有 `tests/pi-ai.test.mjs`（159 / 705 / 724 行）、`tests/recovery.test.mjs`（331 / 340 / 505 / 511 / 519 / 525 / 534 行）、`tests/usage-reader.test.mjs` | 缺口/边界：实际重试执行在宿主 `llm-pi-ai` 的 `retryPolicy` 引擎，本仓库只生成/迁移策略并做本地溢出重试守卫；provider 侧是否对重试请求去重计费不在本仓库可验证范围，不能宣称“保证不重复计费”。插件侧可证的保护是：瞬态码白名单、确定性工具参数错误不重试、成功/无进展不重试、attempt 次数有界、并发用量读取合并 |

## 发现到的真实缺口

1. **REASONING_LIMIT 无本地落点**：全仓库未出现其处理逻辑；`COMMAND_CODE_RETRY_POLICY` 也未把它列入可重试码。是否由宿主重试、重试几次，本仓库无法验证。若 0.15 要求由本插件保证，需要新增实现（当前没有可测行为，本次未造测试）。
2. **通用工具 schema 归一化不在本仓库**：只有诊断探测的三种协议形状可以本地测试；不能把 `diagnostic_ping` 的最小 schema 测试当作生产工具 schema 归一化已实现。
3. **流损坏失败被折叠为 network**：损坏 SSE 帧正确使诊断 `ok:false` 且 `code:'diagnostic-failed'`，但 `classifyDiagnostic` 将 `diagnostic-failed` 归为 `network`，丢失了“流损坏”语义。（post-0.15 main 已修：独立 `stream-corrupt` 分类与 `STREAM_CORRUPT` 错误码，客户端显示“流损坏”；截断/无终态流保持 `stream-failed`，两者均 `ok:false` 且不重发；真实对话流的中断处理仍在宿主适配器侧。）
4. **额度耗尽没有独立错误分类**：429 + 配额文案仍是 `rate-limited`；账户端点 429 不产生 `blocked` 原因；`exceeded` 只体现在额度窗口与展示层。（诊断 `classifyDiagnostic` 的 `quota-exhausted` 区分已在 post-0.15 main 补齐；账户端点全 429 → `blocked:'rate-limited'`、全 402 → `blocked:'quota-exhausted'` 也已补齐，并在 `describeUsage`、dsh-go 原生面板、密钥验证错误码/客户端文案与测试中覆盖；账户失败响应体被丢弃，所以不会读取 429 体中的配额文案；混合失败仍不命名原因；`exceeded` 仍只体现在额度窗口与展示层。）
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
