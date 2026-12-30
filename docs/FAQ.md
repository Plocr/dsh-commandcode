# 常见问题 · FAQ

## 身份与订阅

### 1. 这是 Command Code 或 DeepSeek 的官方插件吗？

不是。Command Code for DSH 是第三方开源插件（MIT），与 Command Code、DeepSeek 均无隶属或背书关系。模型服务仍由 Command Code 提供，插件按官方 CLI 使用过的 Provider API 与账户端点接入；这些端点可能随上游调整，插件只做防御式读取。

### 2. 支持哪些订阅档位？

当前支持 `GOAT`、`Pro`、`Max`。档位逐级累加（Pro 包含 GOAT，Max 包含二者），切换档位会写入各自独立的供应商路由，默认清理旧档位由本插件生成的路由（`pruneOtherPlans`）。

### 3. 「Go 档位」和 dsh-go 是一回事吗？

不是。**dsh-go** 是社区维护的 Android 客户端，本插件为它的本机引擎提供原生状态条与面板；**Go 档位** 是 Command Code 的订阅档位，0.15.0 发布包不支持；0.16.1 起在概览/设置中可选为实验兼容档位（仅确认 Go 账户可用，默认关闭，须在设置页阅读风险并显式同意，受 kill switch 控制，非官方）。相关实现包括 `lib/go-compatibility.js` + `lib/go-provider.js` + `lib/go-runtime.js` + `lib/go-models.js` 与 `lib/index.js` 的默认关闭实验接线（显式同意、撤销与 kill switch、基于官方 `command-code@1.100.3` 的 `/v1/generate`、NDJSON 非 SSE、`x-cli-surface`、`individual-go-v1` 识别）；官方匿名目录端点筛出 70 个 Go 模型快照，`modelCatalogReady:true`；真实 Go 账户（`individual-go-v1`）经适配器 2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call）均 HTTP 200。仍默认关闭/显式同意，未测纯文本 text-delta、取消/超时、401/403/429/quota 错误体、图片（fail-closed）、长输出续跑、多轮 tool-result；该方向非官方，可能违反上游条款（见 [experimental](experimental.md) 与 [设计说明](design/go-compat.md)）。

### 4. 我的对话内容会被插件作者看到吗？

不会。插件作者没有遥测或分析后端。对话与工具请求按正常模型调用发往 Command Code，受其条款约束；插件只读取账户与用量元数据、保存路由，不把对话正文写入插件状态或日志。详见 [privacy](privacy.md)。

### 5. 为什么不同模型都能选 Max，但有些实际是 High？

自适应 Claude 与 GPT‑5.6/6 Responses 模型会收到原生 `max`。其他扩展推理模型在请求发出前把 `Max` 映射为 `high`，避免向不支持的上游发送非法参数；非推理模型或关闭扩展档位的旧模式不显示 Max。

## 凭据与授权

### 6. API Key 从哪里来？

在 Command Code 的账户页面创建 API Key，或点击插件里的「使用浏览器授权」：它通过 Command Code Studio 页面取得一把新的 API Key。浏览器授权不是登录 DSH；已有可用 Key 或环境变量时不需要再授权。

### 7. Key 保存在哪里？会被导出吗？

保存在 DSH 凭据库，引用名默认 `COMMANDCODE_API_KEY`（可配置 `targetApiKeyEnv`），也可用同名环境变量提供。插件配置只记录引用名；设置页保存后输入框清空、不回显；偏好导出不包含 API Key、凭据引用、端点地址和请求头。导出文件可以安全分享，但仍请自行检查。

### 8. 浏览器授权怎么保证安全？

回调只监听 `127.0.0.1`、使用随机 state 与一次性尝试、15 分钟有效、禁止缓存；Studio 返回的 Key 先通过只读账户端点校验，通过后才替换旧凭据；被拒绝或不可达时旧凭据保持不变。Key 不进入状态响应或日志。

### 9. 为什么远程主机上浏览器授权失败？

因为回调固定绑定运行插件那台主机的 `127.0.0.1`，手机或本机浏览器的回环地址到不了远程主机。请直接在远程主机的 DSH 中保存 Key，或在那台主机启动前设置环境变量；不要把回调端口暴露到局域网或公网。

### 10. dsh-go 原生新手引导没有密码框，保存后也不回显，怎么理解？

dsh-go 的原生自定义视图只支持普通文本输入框，没有密码类型字段。输入内容只在本次提交中传给宿主，保存成功后通过 `patch` 清空输入，不回写到面板数据、插件配置或导出文件。请在私人屏幕环境输入；如果介意可见输入，可改用桌面/网页版的「设置 → Command Code」保存，或在主机侧设置环境变量。原生表单只把 Key 交给 DSH 凭据库，不展示已保存值。

### 11. 为什么 dsh-go 的插件「设置」页显示「暂不支持在这里设置」？

这是 dsh-go 2.3.3 Android 版的上游问题（[dsh-go issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)）：裁剪后的核心包使第三方插件设置来源被判定为不完整。不是本插件的缺陷。请在「全部功能 → 新手引导」面板里保存 Key；上游修复后，插件声明的标准 `apiKey` / `targetApiKeyEnv` 字段也会在原生设置页呈现。

## 安装与分发

### 12. 能从 npm 安装吗？包名是什么？

可以。0.16.0 起 npm 包名是 **`@plocr/dsh-commandcode`**，当前发布版本为 **0.16.1**（已适配 DSH 0.4.0-rc.2 / 0.4.1-alpha.1），安装方式：

```sh
dsh plugin --profile web add @plocr/dsh-commandcode@0.16.1
```

旧的无 scope 名称 `dsh-commandcode` 仍属于另一位维护者 `code_tin` 的另一个项目（0.3.0），**不要**把它当作本插件。0.15.0 及更早版本只发布过 GitHub Release，没有发布到 npm；从旧 GitHub/tgz 安装迁移到 scoped 包时，先卸载旧的 `dsh-commandcode` bundle，再安装 `@plocr/dsh-commandcode`，不要在同一个 profile 同时启用两者。

### 13. 「检查更新」会自动升级吗？

设置页的**「插件更新」**只有一个官方路径：点击「检查更新」向 DSH 宿主的 `pluginManager.listVersions` 查询最新版本；发现可更新版本后点击「更新到 vX」，由宿主 `updateBundle` 从 npm 安装并替换，失败时自动恢复旧版本并给出摘要。GitHub/tgz 等非 npm Registry 安装会明确提示不能在此自动更新，请到 DSH 插件管理更新或重新安装 npm 包。0.16.2 起已移除旧的 GitHub Release 只读检查与版本下拉。

### 14. 需要什么 Node 与 DSH 版本？

本包声明 Node `>=20`、DSH `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`。正式运行时请按所装 DSH 的要求准备 Node（DSH 0.4.0-rc.1 要求 `^24.22.3 || >=26.13.1`；0.14.0 的验证在 Node 24.15.0 上执行）。验证矩阵见 [compatibility](compatibility.md)。

## 功能与数据口径

### 15. 额度里的「积分」和美元是什么关系？

订阅额度用「积分」（credits）表示；美元只出现在上游实际费用字段，或按官方模型价格表折算的估算（带抓取日期），不是账单金额。缺失的数字显示为不可用，不会用 0 冒充。

### 16. 诊断会消耗额度吗？

会。所有诊断模式都会发送一次真实的最小模型请求（合成 `ping` 提示），**可能消耗额度**：`connection` 为非流式最小请求，`stream` 请求流式响应，`tools` 请求一个诊断工具调用并只检查返回内容、不执行工具。都需要你手动运行；错误详情会截断并脱敏。

### 17. 联网搜索默认开启吗？

不默认开启（`webSearch: false`）。开启后 `web_search` 使用当前 Command Code 账户与 Key，按上游规则计入该账户用量/限额；该设置在各档位行为一致，是否可用以实际调用结果为准。当 `webSearch` 关闭时，profile 中残留的 `web.searchProvider: commandcode` 会在启动/释放时自动清除，避免报 configured provider unavailable；可在新手引导第 4 步或 DSH 搜索设置中替换为其他可用提供方（例如 DeepSeek 服务端搜索或 DeepSeek Search API）或自动选择。若设置了 `DSH_WEB_SEARCH_PROVIDER=commandcode` 环境变量，需要自行移除并重启 DSH。`commandcode_usage` 工具默认注册（`enableUsageTool: true`），模型调用它只会读取账户汇总，不发送模型请求，但仍以同一凭据访问账户端点。

### 18. 为什么模型数量比官网少？

插件以实时模型端点与各模型声明的 `supported_endpoints` 为准；官网可能提前展示尚未在该端点提供、或高于当前档位的模型。同步前预览与模型诊断能帮助确认差异。档位逐级累加，但并非官网列出的每个模型都会在每档可用。

### 19. 支持多账号、ZDR、成本分析或 TUI 吗？

逐项说明：

- **ZDR**：**已接入**，默认关闭，详见下方第 22 问。
- **多账号**：`lib/account-pool.js` 纯池、`lib/multi-account-router.js` 隔离组合流与 `lib/multi-account-host.js` 默认关闭的 opt-in 宿主集成已实现；通过 `piAiProviders` 内部账号路由和 `commandcode-pool` 组合 adapter 在首包前 429/quota/AUTH 换号（失败 usage 丢弃、已输出不重放、SERVER 不重试、凭据缺失零上游），有 `/manage` `account-pool` actions，新增 9 项集成测试。**设置页账号池 UI 已接入（Go 档每账号独立 commandcode-go adapter，支持只写 API Key）；仍仅支持首选协议 profile、未做双真实账号网关换号验收**；默认运行时仍单账号（见 [multi-account](design/multi-account.md)）。
- **Go 档位实验兼容**：守门/同意/kill switch、`commandcode-go` runtime/adapter、设置页同意 UI 已接线；官方匿名目录端点筛出 70 个 Go 模型并冻结为快照，`modelCatalogReady:true`；真实 Go 账户（`individual-go-v1`）只读分类与 2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call）均通过 HTTP 200，NDJSON→StreamChunk/usage/finish 映射已验证。仍默认关闭且需显式同意；未测纯文本 text-delta、取消/超时、错误体、图片、长输出续跑、多轮 tool-result 回传与真实宿主 retry-coordinator；旧 GOAT 账户仍判非 Go（见第 3 问与 [go-provider](design/go-provider.md)）。
- **成本/模型分析**：0.16.0 已包含 byDay/byTurn/byHour 汇总、显式 opt-in 的 byMinute（post-0.16 工作树已接线 `lib/index.js`/bridge/客户端请求并加 1440 行上限）、UTC 日期范围、范围 CSV 与面板明细、失败/重试/未上报调用事件、价格证据/新鲜度/14 天提示和条件性 `deal.expiresAt`；post-0.16 工作树补上可选后台价格快照刷新（`pricingRefreshEnabled`，默认关）；仍缺账户维度、真实延迟/TTFB、实际账单与节假日/特殊价格规则。
- **TUI**：0.16.0 包含只读 `commandcode-tui`（env Key、`--once`/交互/`--snapshot`，模拟 raw-TTY 测试通过）；真实 OS PTY/ConPTY resize、DSH session/模型/go runtime 集成未做。
- **跨协议 Vision / 无障碍**：0.16.0 包含三协议图片预算/Go 图片拒绝审计（真实图片端到端未做）、Android 真机截图/录屏、真实宿主 reflow/文本间距与 axe-core 4.14.1 五视图 dark/light 扫描（每个主题 65 项；WCAG A/AA 违规 0，仍有 6 条 best-practice/8 节点建议与 color-contrast incomplete）；post-0.16 工作树已归档 Web 宿主走查视频（`assets/workspace-0.16-web-video/`）并修掉两类 best-practice 建议；真实读屏/onboarding 完成率/人工 WCAG 等仍缺。详见 [roadmap](roadmap.md) 与 [docs/README](README.md)。

详见 [roadmap](roadmap.md)、[experimental](experimental.md)。

### 20. 插件有内置代理设置吗？

没有独立的代理开关。网络请求复用宿主/运行时的网络能力，请配置操作系统、DSH 或运行环境的代理；确保能访问 `api.commandcode.ai`、`commandcode.ai` 与（手动检查更新时的）`api.github.com`。宿主插件管理更新由 DSH 宿主访问 npm Registry，需要宿主侧能到达所配置的 Registry。高级端点字段（`sourceURL`、`catalogURL`、`targetBaseURL`、`usageBaseURL`）用于受信任的替代地址，修改前请自行验证。

### 21. 为什么 dsh-go 上有些界面不显示或显示旧数据？

原生状态条、面板与「模型与档位」只针对 dsh-go **本机引擎**，远程/SSH/中转主机按其宿主能力降级，不保证显示。数据读取失败时会保留上次结果并标记过期；清除 Key 后不再显示旧账户数据。若刚在 App 运行中卸载重装仍看到旧诊断，完全关闭并重开一次 App。0.15.0 的 dsh-go 原生改动已通过官方检查器与测试宿主验证（中英文各 10 views、0 fatal、4 原生贡献，测试宿主动作通过）；**Android 真机复验已在发布后补做**（vivo V2324A / Android 17 / dsh-go 2.3.3：导入、重启后底栏、三块原生面板、空表单校验、档位切换/发布与恢复；随后用用户提供的真实 GOAT Key 实测保存、保存后刷新、真实账户用量与重启持久化；保存当次输入框未即时清空、重开为空白；浏览器授权/真实账单/Go 订阅/Key 撤销清除仍未真机验证），见 [Android 真机复验](design/android-verification.md) 与 [compatibility](compatibility.md)。

### 22. ZDR 默认开启吗？全局开启后为什么未知能力的模型也会发送请求头？

ZDR 默认关闭（`zdrEnabled: false`）。在「用量与提醒 → ZDR（零数据保留）」中开启全局开关，或按模型设置 `zdrModelExceptions`（每行 `模型=on` 或 `provider/模型=off`）。请求头 `x-cmd-zdr: 1` 只加到本插件生成 route 的每次推理请求上（DSH 0.4 的 `llm-pi-ai/request-headers` waterfall），不发给无关 provider，也不发给模型发现请求。

全局开启后，模型能力未由目录明确声明时仍按你的选择发送请求头，但界面只显示「ZDR 已开启」，能力标记仍是 `unknown`，**不声称该模型支持 ZDR**；按模型 `off` 例外会阻止发送，`on` 例外强制发送。模型选择器在 ZDR 实际启用时显示 `ZDR` 徽标。上游拒绝（包括 422）不会自动去掉请求头重试。**ZDR 可能更贵，真实单价以 Studio 为准。** DSH 0.3 未验证支持该扩展点，0.3 上不应假定 ZDR 生效。

### 23. 0.15.0 的发布、Actions 与验证状态是什么？

- **发布**：0.15.0 已于 **2026-12-28** 发布为 GitHub Release [`v0.15.0`](https://github.com/Plocr/dsh-commandcode/releases/tag/v0.15.0)（`publishedAt` 2026-12-28T00:58:16Z，非 draft / prerelease；tag `v0.15.0` 指向 commit `75e33851479cf056d1c9594aecfeffdc7d33445c`，与 main 相同）。资产：`dsh-commandcode-0.15.0.tgz`（1,344,325 bytes；SHA-256 `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`）、`dsh-commandcode-0.15.0.tgz.sha256`、`SHA256SUMS`。
- **Actions**：main CI [run `52197020355`](https://github.com/Plocr/dsh-commandcode/actions/runs/52197020355) **8/8 job success**（ubuntu/windows × DSH 0.3.0-rc.2 / 0.4.0-rc.1 / latest 0.4.x，Node 20、package）；tag Release workflow [run `52198160587`](https://github.com/Plocr/dsh-commandcode/actions/runs/52198160587) **10/10 job success**（CI gate、GitHub Release、npm job）。npm job 为 success 但实际跳过发布，日志为 “NPM_TOKEN repository secret is not configured; no fake publish was performed.”；**npm 仍未发布**，NPM_TOKEN、包名归属和 `@plocr` scope 权属仍阻塞。
- **离线测试**：**796 tests / 114 suites / 796 pass**（DOM 69、plugin 83、dsh-go native 13、account-pool 29、go-compatibility 20、zdr 27、host-updates 9、reliability 15、dollar 14）。
- **本地最终 tarball 隔离宿主**：DSH **0.4.0-rc.1** 上 `node scripts/verify-host.mjs --packed --keep` **58 项全部通过**；DSH **0.3.0-rc.2** 与 **0.4.0-rc.1** 的 `--packed --no-ui` 各 **21 项通过**（0.4.0-rc.1 同时有 21 项与完整 58 项通过）。
- **dsh-go 官方检查器**：中英文各 **10 views / 0 fatal / 4 原生贡献**；试验宿主动作通过。
- **仍未验证**：真实 Desktop 会话 0.15 复验仍未做；Android 真机 0.15 复验已覆盖真实 GOAT Key 保存/刷新/账户用量/重启持久化，浏览器授权、真实账单、Go 订阅与 Key 撤销/清除仍未真机验证（见 [Android 真机复验](design/android-verification.md)）；macOS 未验证。Actions 与本地隔离宿主验证不等于真实 Desktop、真机或真实账户。详见 [compatibility](compatibility.md)。

### 24. CI 的 dollar 校验如何处理快照漂移？

CI 的 dollar 步骤使用 `npm run verify:dollar -- --allow-drift`：实时目录出现漂移时只输出 **warning、不阻断发布**；价格快照超过 **14 天**仍会 **失败**。本地 strict `npm run verify:dollar` 通过。这是 CI 的容错口径，不代表价格快照没有过期。
