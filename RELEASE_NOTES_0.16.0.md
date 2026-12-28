# Command Code for DSH 0.16.0

本版把发布渠道切到 **`@plocr/dsh-commandcode`**，补齐 npm 包元数据与发布校验，并带入 post-0.15 的 Go provider、多账号、成本分析、隐私可靠性与无障碍验证成果。**多账号与 Go provider 仍默认关闭、需要显式选择；未完成的真实账号/读屏/人工验收边界见本说明末尾。**

## 包名与 npm 分发

- 包名从 `dsh-commandcode` 改为 **`@plocr/dsh-commandcode`**，版本升到 **0.16.0**，`publishConfig.access` 为 `public`。
- `cordis.patch.yml` 的 bundle 行名同步改为 `@plocr/dsh-commandcode`（行 id 仍为 `commandcode`）；内部桥接路由 `/api/dsh-commandcode`、设置命名空间 `commandcode`、偏好导出格式和 profile 状态文件不变。
- npm 打包文件名随 scoped 名变为 `plocr-dsh-commandcode-0.16.0.tgz`；`scripts/ci/pack-dist.mjs` 与 `scripts/ci/check-release.mjs` 都按 `package.json` 的包名/版本计算并校验 tarball 与 SHA-256。
- Release workflow 在 tag 推送后复用 CI、创建 GitHub Release 附件，并在 `NPM_TOKEN` 存在时用 GitHub Actions provenance 发布到 npm。
- **升级注意**：旧安装使用的是未 scoped 的 `dsh-commandcode` 包。若从旧 GitHub/tarball 安装迁移，先卸载旧 bundle，再安装 `@plocr/dsh-commandcode`；不要在同一 profile 同时启用新旧两个包，因为它们会声明同一个 `commandcode` 行和设置命名空间。DSH 凭据库中已有的 API Key 不需要重填。

安装方式：

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@0.16.0
```

也可使用 GitHub Release 的 `.tgz` 或 `github:Plocr/dsh-commandcode#v0.16.0`。npm Registry 安装后可走 DSH 宿主插件管理更新。

## Go provider（默认关闭）

- 官方匿名目录端点 `GET https://api.commandcode.ai/provider/v1/models?view=client` 实测返回 144 个模型；按官方 CLI 1.100.3 的 Go 计划规则筛出 **70 个 Go 可用模型**，冻结在 `lib/go-models.js` 并绑定 `catalogVersion`，接入 `models` 与 `modelCatalogReady: true`。
- 适配器、运行时生命周期、设置页显式同意、kill switch 与模型目录接线均已存在；仍默认关闭，必须由真实 Go 账户、显式同意和当前门禁共同允许。
- 用真实 Go 账户（`planId=individual-go-v1`）经 `lib/go-provider.js` 完成 2 次最小真实 `POST /v1/generate`，均 **HTTP 200**：
  - `deepseek/deepseek-v4.1-flash`、`max_tokens=32`：reasoning 事件、usage（输入/缓存命中/输出）与 `finish(max-tokens)`；
  - `moonshotai/Kimi-K2.7-Code` + tool `ping`：`tool-input-*`、完整 tool-call、`finish(tool-calls)`，适配器只发出一个 tool block。
- 真实请求同时核对了 `x-cli-surface: cli`、`x-command-code-version: 1.100.3`、NDJSON 非 SSE 和 CLI headers。

## 多账号（默认关闭、opt-in 接入）

- 新增 `lib/multi-account-host.js`：内部账号路由、`llm.registerAdapter('commandcode-pool')` 组合 adapter、`/manage` 的 `account-pool` actions 与状态持久化。
- 首个有效输出前可按 `RATE_LIMIT / QUOTA / AUTH` 换号；失败 attempt 的 usage 丢弃；已有输出不重放；`SERVER` 错误不重试；缺失选中凭据时零上游请求；源 profile 不被修改。
- 现有证据来自假上游与宿主接线测试；仍没有账号池 UI、未验证双真实账号 failover、组合适配器只复制首选协议 profile，usage/probe 仍是单 key。

## 成本、模型与可靠性

- 成本分析支持 `byDay`、`byTurn`、`byHour` 与 opt-in `byMinute` 汇总、UTC 日期范围、明细与范围 CSV（含 `hour/minute/windowFrom/windowTo`）、失败/重试与未上报调用事件；固定范围锚定与样本 `costKind` 判定更稳健。`byMinute` 尚未在 `lib/index.js` 显式接入 `includeMinuteBuckets`。
- 模型目录可携带并展示价格证据、新鲜度、过期快照警告和条件性 `deal.expiresAt`；`dealStateAt` 与 `pricingRefreshDecision`（14 天、in-flight、6 小时冷却）有纯函数测试，但后台自动重抓 timer 尚未接线；当前目录没有 `deal.expiresAt`，未知/节假日 schedule 不再误判 off-peak。
- 账户端点全 429 时最多安全读取 **4 KiB** 正文识别配额信号，只有所有失败端点都命中才报告 `blocked: 'quota-exhausted'`；响应正文和错误消息不进入报告、日志或 UI。新增未接线的纯函数 `lib/tool-schema.js` 用于 OpenAI Chat / Responses / Anthropic schema 归一化，不代表运行时已采用。
- TUI、Vision fail-closed（未验证图片显式 `UNSUPPORTED_CONTENT`）、诊断脱敏与宿主更新适配均有测试；真实上游错误体隐私、`REASONING_LIMIT` 宿主重试和真实重复计费幂等仍无法在本地完全验证。

## 无障碍与验证

- 真实 DSH 0.4.0-rc.1 + 无头 Chrome 接入 axe-core 4.14.1，对 overview / models / account / settings / appearance 五视图执行 dark/light 扫描：**WCAG A/AA 违规 0、serious/critical 0**，共 **65 项检查/主题**。
- 仍有 6 条 best-practice 建议（8 节点，涉及 `<article role="group">` 与标题层级）及 270 个 `color-contrast` incomplete/主题；自动扫描不等于人工 WCAG 或真实读屏（TalkBack / VoiceOver / NVDA）通过。
- 离线：**900 tests / 127 suites / 900 pass**；`npm run verify:client` 通过（`lib/client.js` 655,289 bytes）；`verify:host --no-ui` **21 项通过**。
- 归档证据包括 Android 真机 0.15 复验、真实宿主视觉/对比度/axe 扫描与 Go 真实请求记录（不含真实凭据或原始账户截图）。

## 明确未完成

- 完整 Go 验收仍缺：纯文本 `text-delta`、取消/超时、真实 401/403/429/quota 错误体、图片输入、长输出/续跑、多轮回传 tool-result、真实宿主 retry-coordinator；70 模型为绑定 `catalogVersion` 的冻结快照，上游更新后需人工复核。
- 多账号仍无 UI、未做双真实账号验收；成本分析仍缺账户维度、真实延迟/TTFB、实际账单与后台价格快照自动刷新。
- 真实读屏、人工 WCAG、Web 宿主录屏、onboarding 完成率、dsh-market 更新、真实 DSH Desktop 0.15 会话复验与 Android 真机剩余项未完成。
