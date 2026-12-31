# ZDR 策略与请求头设计（P1）

**状态（0.17.0 界面）**：**已由 lead 接入插件主路径**。`lib/zdr.js` 是策略与纯函数模块（[测试](../../tests/zdr.test.mjs) 27 项）；`lib/index.js` 接入 `zdrEnabled` / `zdrModelExceptions` 配置与 `llm-pi-ai/request-headers` 监听器，在 `lib/managementState()` / `lib/bridge.js` 的 `/describe` 暴露策略，`src/client/controller.js` 的「设置 → 访问与隐私」提供开关与模型例外编辑，模型选择器显示 `ZDR` 徽标，`lib/configuration-transfer.js` 纳入便携导出/导入。ZDR 是默认关闭的正式功能，不是实验开关。

## 1. 结论与用户要求

- **默认关闭**：`zdrEnabled: false`；不发 `x-cmd-zdr` 请求头，除非有显式 `on` 例外。
- **按请求发送头**：`x-cmd-zdr: 1` 通过 DSH 0.4 的 `llm-pi-ai/request-headers` waterfall 仅加到本插件生成 Command Code route 的每次推理请求上；不发给无关 provider，不发给模型发现请求。
- **全局开关 + 按模型例外**：`zdrModelExceptions` 键可为模型 id 或 `provider/model`，值为 `on` / `off`；`off` 强制关闭，`on` 强制开启。
- **能力未知不假称支持**：capability 保持 `unknown`，不按模型名、provider 名或系列猜测；界面只显示 ZDR 是否开启，不显示“该模型支持 ZDR”。
- **全局开启时未知能力也按用户选择发头**：这是当前插件的接线行为（见第 3 节）；不要描述为“仅 supported 才发送”。
- **422 不去头重试**：上游拒绝（包括 HTTP 422）不会自动去掉 `x-cmd-zdr` 重试，错误直接呈报。
- **价格提示**：`ZDR_PRICE_NOTICE` 中英文为“ZDR 可能更贵，真实单价以 Studio 为准。 / ZDR may cost more; actual unit prices are shown in Studio.”，与 ZDR 状态一起展示。
- **导出**：`zdrEnabled` 与 `zdrModelExceptions` 属于非密钥偏好，纳入便携配置导出/导入；密钥、凭据引用、端点地址、请求头仍不导出。

## 2. 宿主契约与接入路径

核实依据为本机 DSH 0.4.0-rc.1 的 `@deepseek-ai/dsh-llm-pi-ai` 源码与文档：

- `llm-pi-ai/request-headers` 是同步 waterfall：`(request, headers, next) => Headers`，每次推理调用一份从 profile headers 复制的独立 `Headers`；上下文含 `provider`、`model`、`sessionId`、`purpose`、`baseURL`；**不覆盖 model discovery**。监听器异常或非法 header 会让本次推理在发送前失败。
- `lib/index.js` 在 `apply()` 中注册 `ctx.on?.('llm-pi-ai/request-headers', ...)`，仅当 `parseGeneratedKey(request.provider)` 识别为本插件生成 route 时计算 ZDR 策略；命中时 `headers.set('x-cmd-zdr', '1')`，然后 `return next()`。整个计算包在 try/catch 中，避免可选的 ZDR 逻辑打断推理。
- 另一条 route 级静态 `providers[key].headers` 路径未采用：它无法按模型表达例外，且会被带到模型发现请求。当前 profile 中没有写入该 header。
- DSH 0.4.0-rc.1 是该扩展点唯一核实的宿主契约；**DSH 0.3 未验证支持**，0.3 上不应假定 ZDR 生效。0.15.0 的本地最终 tarball 隔离宿主验证已通过（DSH 0.4.0-rc.1 完整 58 项；0.3.0-rc.2 与 0.4.0-rc.1 `--no-ui` 各 21 项）；0.15.0 已于 2026-12-28 发布，GitHub Actions main CI 与 tag Release workflow 均已全绿（npm job 实际跳过发布，npm 未发布）；真实 Desktop 会话 0.15 复验仍待验证；Android 真机 0.15 复验已发布后补做（见 [Android 真机复验](android-verification.md) 与 [compatibility](../compatibility.md)）。

## 3. 规则与当前实际行为

### 3.1 配置与模块

- `lib/index.js` 的 `Config` 新增 `zdrEnabled`（boolean，默认 `false`）与 `zdrModelExceptions`（dict，值 `on` / `off`，默认 `{}`）；归一化时经 `validateZdrConfig({ enabled, exceptions })` 校验，坏值 fail-closed。
- `lib/zdr.js` 导出：`resolveZdrState()`、`headersForRequest()`、`validateZdrConfig()`、`normalizeZdrConfig()`、`serializeZdrConfig()` / `deserializeZdrConfig()`、`classifyZdrError()`、`isUnsupported422()`、`normalizeCapability()`、`zdrStatusText/Detail/View()`，以及 `ZDR_*` 常量、中英文标签与价格提示。模块是纯函数，不做网络、不写 settings、不接触凭据、不保存密钥。

### 3.2 模块级规则与插件包装

模块单独调用时：

| 有效开关（全局/例外） | capability | 模块 `resolveZdrState` 结果 | 发头 |
| --- | --- | --- | --- |
| 关闭（无 `on` 例外） | 任意 | `off` | 否 |
| 关闭 + 例外 `on` | `unknown` / `unsupported` / `supported` | `on` | 是 |
| 开启（无 `off` 例外） | `supported` | `on` | 是 |
| 开启（无 `off` 例外） | `unsupported` | `unsupported` | 否 |
| 开启（无 `off` 例外） | `unknown` / 缺省 | `unknown` | 否 |
| 任意 + 例外 `off` | 任意 | `off` | 否 |

**插件实际发头与 UI 状态使用 `lib/index.js` 的 `zdrStateFor()` 包装**：先按配置调用 `resolveZdrState({ provider, model, config })`；如果 `zdrEnabled === true` 且结果 `status === 'unknown'`、`exception === null`，再调用 `resolveZdrState({ provider, model, enabled: true, exception: 'on' })` 并返回 `{ ...optedIn, capability: 'unknown', source: 'global' }`。因此接入后的真实规则是：

| 配置与模型 | 实际结果 | 实际发头 |
| --- | --- | --- |
| 默认关闭、无 `on` 例外 | `off` | 否 |
| 关闭 + 例外 `on` | `on`，capability 可仍为 `unknown` | 是 |
| 全局开启、无 `off` 例外、能力 `unknown`（当前所有模型，见下） | `on`，`capability: 'unknown'`，`source: 'global'` | **是（按用户全局选择）** |
| 全局开启、能力明确为 `unsupported` | `unsupported` | 否 |
| 全局开启（或关闭）+ 例外 `off` | `off` | 否 |

- **当前没有明确的 ZDR 能力来源**：目录没有声明 ZDR 能力字段，所有模型的 capability 都保持 `unknown`；因此普通路径实际只出现“关闭 / 全局开启（含未知能力）/ 例外 on / 例外 off”，不会从目录得出 `unsupported`。模型名与 provider 名从不用于推断。
- 模型键可为 `<provider>/<modelId>` 或裸 `<modelId>`；限定键优先。例外值非 `on`/`off` 会在保存/校验时被拒绝。
- 状态来源字段 `source`：`default` / `global` / `runtime` / `exception-on` / `exception-off`。

### 3.3 422 与错误

- `isUnsupported422(status, error)` 识别 HTTP 422（数字、`statusCode`、`error.status`、`error.response.status` 等）以及明确提到 ZDR/`x-cmd-zdr` 与不支持的文本。
- `classifyZdrError()` 返回 `kind: 'zdr-unsupported' | 'zdr-failed'`、`retryWithoutHeader: false`、`keepHeader: true`；`resolveZdrState()` 的 `retryWithoutHeader` 也恒为 `false`。
- 插件没有“去掉 `x-cmd-zdr` 再重试”的分支；现有重试策略的 `retryableCodes` 不含 422。上游拒绝会保留策略状态并呈报错误，不自动重试。
- 真实线上 422 响应与宿主外层重试链的端到端验证未在本次离线测试中执行（不发起真实请求）；相关纯函数与接线行为由单测/主机集成测试覆盖。

## 4. 已接入的 UI、管理态与桥接

- **设置 → 访问与隐私**：一整行 ZDR 方形开关与一句风险说明，不再显示重复的状态标签，也不折叠；同卡片「模型例外」行点击后在卡片内展开编辑区。全局开关写入 `zdrEnabled`；按模型例外文本域（每行 `模型=on` 或 `provider/模型=off`）经解析校验后写入 `zdrModelExceptions`，支持放弃未保存修改与保存提示；说明包含价格与 422 不去头重试。客户端正常显示图片不需要开启 ZDR 或任何隐私模式。
- **模型选择器徽标**：`ModelPickerLabel` 使用 `state.status.zdr` 的 enabled + 例外计算当前模型是否实际启用 ZDR，启用时显示 `ZDR` 徽标与价格提示 title；该显示不声称模型能力为 supported。管理态中的每个模型也附带 `zdrStatus`（由 `zdrStateFor` 计算）。
- **Host 管理态**：`managementState()` 返回 `zdr: { enabled, exceptions, priceNotice, status: 'on' | 'off', capability: 'unknown' }`；桥接 `/describe` 返回 `zdr: { enabled, exceptions }`。
- **便携配置**：`configuration-transfer.js` 的 `PORTABLE_FIELDS` 已包含 `zdrEnabled`、`zdrModelExceptions`，导入时用 `validateZdrConfig` 校验 `exceptions`。
- **dsh-go 原生面板**：0.15.0 未增加 ZDR 的状态/开关/徽标（原生面板聚焦额度、模型与档位、新手引导）；Web/Desktop 设置页与模型选择器已接入。

## 5. 测试、未做与边界

- 已验证：`tests/zdr.test.mjs` **27 项通过**（默认关闭、显式能力三态、全局与例外优先级、provider 限定键、配置校验/序列化、422 识别与 `retryWithoutHeader: false`、五种中英文状态与价格提示）；插件与客户端测试中另覆盖 `zdrEnabled`/`zdrModelExceptions`/`x-cmd-zdr`/`request-headers`/徽标、客户端格式/重复/宿主拒绝与导出（`tests/plugin.test.mjs`、`tests/client.dom-ui.test.mjs`）。0.18.0 全量离线回归以根目录 `npm test` 为准（**1015 tests / 136 suites / 1015 pass**）。
- 仍未做/未验证：
  1. 目录尚无明确的 ZDR 能力声明来源，`supported`/`unsupported` 只能用显式输入或测试覆盖；
  2. 真实 Command Code 请求带 `x-cmd-zdr` 的线上验证与真实 422 拒绝重试验证未执行；
  3. DSH 0.3 上的 `llm-pi-ai/request-headers` 扩展点未验证；
  4. 0.15.0 本地最终 tarball 隔离宿主验证已通过（DSH 0.4.0-rc.1 完整 58 项；0.3.0-rc.2 与 0.4.0-rc.1 `--no-ui` 各 21 项）；0.15.0 已于 2026-12-28 发布，GitHub Actions main CI 与 tag Release workflow 均已全绿（npm job 实际跳过发布，npm 未发布）；真实 Desktop 会话 0.15 复验仍待验证；Android 真机 0.15 复验已发布后补做（见 [Android 真机复验](android-verification.md)）；
  5. dsh-go 原生面板未提供 ZDR 编辑/徽标。
- 合规边界：ZDR 的实际能力、数据保留与计费由 Command Code 决定；插件只附加请求头并根据响应错误呈现，不自行承诺上游已接受或按 ZDR 处理。

相关文档：[DETAIL](../DETAIL.md) · [隐私与数据流](../privacy.md) · [兼容性](../compatibility.md) · [路线图](../roadmap.md)
