# Changelog · Command Code for DSH

所有面向用户的版本变化、修复和兼容说明在此归档；README 只保留当前效果、能力和上手方式。

## 0.16.1 · DSH 0.4.0-rc.2 / 0.4.1-alpha.1 适配、Go 档选择与客户端注册修复（2026-12-30）

- **DSH 0.4.0-rc.2 与 0.4.1-alpha.1 适配**：`engines.dsh` 继续覆盖 `^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0`；CI 矩阵新增 `0.4.0-rc.2` 与 `0.4.1-alpha.1`（Node 24.22.3）。两版在隔离 profile 中用 Node 24.22.3 分别通过 `--no-ui` 宿主 smoke（各 21 项）与真实 Chrome UI 完整 `verify-host`（各 58 项，0 未捕获错误）；`0.4.1-alpha.1` 的 Cordis 生命周期/设置导航变更下插件加载、桥接、同步、凭据、额度、禁用/重启用均正常。
- **设置/概览可选 Go 档（实验兼容）**：`SELECTABLE_PLANS` 与客户端档位选择器加入 `Go`（顺序 Go、GOAT、Pro、Max）；`individual-go` / `individual-go-v1` 账户映射到 `go` 档。`plan: 'go'` 的同步不再请求官方 Provider API 或写入 `commandcode-go-*` 路由，而是刷新并报告 `commandcode-go` 实验适配器的 70 个已验证 Go 模型；`describe` 以实验通道 target 呈现该 provider。仍需确认的 Go 账户 + 设置页显式同意 + 非 kill switch；不编造 Go 价格/额度。
- **客户端模块激活修复（0.16.0 scoped 包名回归）**：`scripts/build-client.mjs` 从 `package.json` 的 `name` 生成 `window.__ModuleLoader__.load({ id })`（`@plocr/dsh-commandcode`），修复与 DSH 启动入口 id 不一致导致的 `duplicate factory registration`、侧栏入口/设置面板不激活；`src/client/bootstrap.js` 的 `PACKAGE_NAME` 同步为 `@plocr/dsh-commandcode`（`ROW_CONFIG_KEY` 随之使用 scoped 包名），且 `scripts/build-client.mjs` 校验该常量必须等于 `package.json` 的 `name`；profile `cordis.patch.yml` 的 `commandcode` 行 name 同步 scoped 名；`scripts/ci/smoke-install.mjs` 从已安装包名推导期望的客户端模块 id；`tests/client.test.mjs` 同步断言模块 id、`PACKAGE_NAME` 与 `ROW_CONFIG_KEY`。
- **成本/模型分析接线**：`lib/index.js` `readSessionUsage` 接请求级 `includeMinuteBuckets` opt-in，bridge `/session-usage` 仅转发显式 `true`，客户端任务用量面板主动请求；`byMinute` 上限 `MAX_MINUTE_BUCKETS`（1440）并返回 `minuteBuckets{limit,total,omitted}`。新增 opt-in `pricingRefreshEnabled`（默认 `false`）后台价格快照刷新循环（`createPricingRefreshLoop`，14 天新鲜度/6 小时冷却，仅读公共目录、不改写生成路由；`refreshPricingSnapshot`）。
- **Go 边界测试与分类**：`lib/go-provider.js` 边界加固（纯文本流、usage 缺失/不完整、`pause_turn`/空 stop fail-closed、长输出 max-tokens、tool-call 校验、401/402/403/429/quota 分类与密钥脱敏、超时/取消清理、断连 TRANSPORT、abort 收敛、多轮 tool-result、unsupported content 预检）；`lib/go-compatibility.js` 错误分类细化（402/403/429 配额识别）；`tests/go-provider.test.mjs` 21 项。
- **多账号宿主模块**：`lib/multi-account-host.js`/`lib/multi-account-router.js` 支持可选多协议 `getSourceProfiles()` 与 `skipMissingCredentials` opt-in（均在模块内默认关闭、尚未由 `lib/index.js` 传入）、源 profile 字面凭据 fail-closed、dispose 期间 sync 不注册路由；router/host 测试 14+14 项。
- **无障碍 best-practice 修复**：工作区卡片/分区标题按宿主层级使用 h3/h4；配额瓦片改为 `div[role="group"]`；真实宿主 axe-core 4.14.1 五视图 dark/light 重扫 **0 违规**（通过节点 1643/主题），归档 JSON 已更新。
- **Web 宿主走查视频**：新增 `scripts/record-web-video.mjs`（隔离 DSH_HOME + loopback fixture + headless Chrome + ffmpeg），归档 `assets/workspace-0.16-web-video/web-host-management-walkthrough.mp4`（37.333s，2,007,201 bytes，1440×900 H.264）与 `observations.json`。
- **真实 Go 网关边界验收（2026-12-29）**：用真实 Go 账户（`individual-go-v1`，密钥仅经环境变量传入 scratch 运行器）实测 7 项全部通过：纯文本流（15 in / 2 out）、长输出（104 个 text-delta / 630 字符 / 396 out tokens）、多轮 tool-result 回传（输入 331 tokens 被接受）、调用方取消（1.3s 内 ABORTED）、坏 key 401（AUTH，密钥不回显）、图片 fail-closed（0 fetch / 0 key resolution）、1ms 超时（TIMEOUT，单次 fetch 中止）。未实测 402/403 `upgrade_required`/429/quota 实网错误体与真实宿主 retry 演练。
- **验证**：离线 934 tests / 129 suites / 934 pass；`verify:client` 656,546 bytes；DSH 0.4.0-rc.2 与 0.4.1-alpha.1 完整宿主 `verify-host`（含真实 Chrome UI）各 58 项通过；此前真实宿主 dark/light 各 65 项（含 axe-core 0 违规）与 Web 宿主视频脚本 0 runtime exception/0 console error 记录保留。

## 0.16.0 · scoped npm 分发；Go 真实目录与请求、多账号、分析/可靠性与无障碍

- **npm 与包名**：`name` 改为 `@plocr/dsh-commandcode`，版本 `0.16.0`，新增 `publishConfig.access: "public"`；`cordis.patch.yml` 行名改为 scoped specifier（行 id 仍为 `commandcode`）；CI/Release 按包名计算 `plocr-dsh-commandcode-0.16.0.tgz` 并校验 checksum；Release workflow 在 `NPM_TOKEN` 存在时带 provenance 发布到 npm。
- **Go provider**：官方匿名目录端点 144 个模型中按 CLI 1.100.3 筛出 70 个 Go 模型并冻结为 `lib/go-models.js`；`models` / `modelCatalogReady:true` 接线；真实 `individual-go-v1` 账户经适配器完成 2 次最小 `/v1/generate`（reasoning/max-tokens、tool-call/ping）HTTP 200，核对 usage/finish/CLI headers；仍默认关闭/显式同意/kill switch，完整错误/取消/图片/长输出/多轮验收待后续。
- **多账号**：`lib/multi-account-host.js` 默认关闭的宿主集成原型、`commandcode-pool` 组合 adapter、首包前 429/quota/AUTH 换号、usage 丢弃、输出后不重放、缺失凭据零上游与 `/manage` account-pool actions；无 UI、未做双真实账号验收、仅首选协议 profile。
- **成本/模型分析**：byHour 默认、byMinute opt-in、日期范围与 CSV 新列、失败/重试/未上报调用事件、账户成本 kind 与非法时间戳容错；价格证据/新鲜度/过期警告、条件性 `deal.expiresAt`、`dealStateAt`/`pricingRefreshDecision` 纯函数与未知 schedule 修正；byMinute 主入口接线与后台自动重抓仍待完成。
- **可靠性与隐私**：全 429 端点最多读取 4 KiB 正文识别配额、正文不进日志/报告/UI；新增未接线 `lib/tool-schema.js` 纯函数与 6 项测试；诊断脱敏和失败分类补强；真实上游错误体与 `REASONING_LIMIT` 宿主行为未完全验证。
- **TUI / Vision / 无障碍**：只读 TUI、raw-TTY 测试与 `--once`/快照；跨协议图片预算/严格 base64、Go 图片 fail-closed；axe-core 4.14.1 真实 DSH + Chrome 五视图 dark/light 扫描 WCAG A/AA 违规 0、65 项/主题，仍有 6 条 best-practice 与 270 个 contrast incomplete/主题。
- **验证**：900 tests / 127 suites / 900 pass；`verify:client` 655,289 bytes；`verify:host --no-ui` 21 项；详细实测与未完成边界见 [RELEASE_NOTES_0.16.0.md](RELEASE_NOTES_0.16.0.md)。

## 0.15.0 · 精简 dsh-go 用量面板；宿主更新、ZDR 与信任底座（P1 基础模块，未接线）

- **dsh-go 原生用量与档位**：`cc-usage-panel` 精简为三额度指标、三行额度明细、三个本期指标、单行页脚和「模型与档位 / 刷新用量」两个按钮，并加入插件详情；`cc-guide` 只保留在全部功能；新增 `cc-models`（GOAT/Pro/Max、同步/发布模型、打开 models 页）。宿主用 `mutateOwn`/`syncOnce`/`managementState`，官方检查器 4 贡献、10 视图 0 fatal，测试宿主验证动作与无密钥泄漏。
- **宿主插件管理更新**：设置页新增 npm 版本查询/版本列表/宿主 `updateBundle` 一键更新，显示失败回滚摘要；非 registry 安装明确不提供自动更新；GitHub Releases 只读检查保留为后备。当前 npm 名被占用，真实 npm 发布与一键更新仍需认证/包名解决。
- **ZDR（默认关闭）**：`zdrEnabled`/`zdrModelExceptions` 配置、`llm-pi-ai/request-headers` 仅对生成路由按请求添加 `x-cmd-zdr`、能力未确认时不宣称支持、模型例外开关、422 不去头重试、用量页状态与例外编辑、模型选择器 `ZDR` 徽标、价格提示；ZDR 字段纳入便携配置导出。
- **CI 与发布**：新增 GitHub Actions（Ubuntu/Windows × DSH 0.3.0-rc.2/0.4.0-rc.1/latest-0.4.x、Node 20 单元、build/dollar/host/dsh-go kit/pack/smoke；tag 校验与 Release 资产；只有 NPM_TOKEN 才真发 npm，否则 skip）。新增 `scripts/ci/*` 与发布流水线。
- **信任文档**：新增英文 DETAIL、兼容矩阵、隐私、FAQ、故障排查、实验特性、版本策略、路线图、贡献指南、安全政策、issue/PR 模板与 `docs/design/*`；更新 README 中英文与本地徽章。
- **验证**：离线 **796 tests / 114 suites / 796 pass**；`verify:client`、`verify:dollar` 通过；官方 dsh-go `check --load` 中英文 10 视图 0 fatal；最终 tarball 在 DSH 0.4.0-rc.1 通过 58 项宿主检查，在 DSH 0.3.0-rc.2 / 0.4.0-rc.1 的 `--no-ui` 模式各通过 21 项；`RELEASE_NOTES_0.15.0.md` 记录最终包与真机验证状态。修复 `build-dollar-tables.mjs` 会丢弃 `modelPlanValue` 导出的回归并刷新官方积分换算快照。
- **P1 基础模块（明确未完成接线）**：新增 `lib/account-pool.js`（29 项测试）与 `lib/go-compatibility.js`（20 项测试，基于官方 CLI 1.100.3 静态信息）；多账号未接入 `llm-pi-ai`，Go 没有注册独立 provider 且默认关闭/显式同意/版本变更重确认/kill switch 仅在模块层验证。成本分析新维度/CSV、TUI、跨协议 Vision 审计、P2 截图/无障碍未完成。

## 0.14.0 · 两端引导内直接配置 Key；修复原生诊断来源

- **dsh-go 原生直接配置**：`cc-guide` 新手引导改为 v2 原生表单，在面板内直接输入「API 密钥」并保存（`bind: data.apiKey`、`submit: save`、`0/2000` 计数）；宿主调用 `saveApiKey` 写入 DSH 凭据库，成功后 patch 清空输入并刷新账户/额度，保存失败按空值、非法字符、凭据库不可用显示本地化提示。输入不进入面板数据、配置或导出；保留 `credentials/reference-updated` 自动刷新及手动刷新。**不再跳转网页版**。
- **按 dsh-go 插件规范声明凭据 schema**：`Config` 增加首位 `apiKey`（`role('secret')`、中英描述）并把 `targetApiKeyEnv` 标为 `role('credential-ref')`、默认 `COMMANDCODE_API_KEY`。Android dsh-go 2.3.3 的第三方设置页显示「暂不支持在这里设置」是上游 [issue #4015](https://github.com/ccch1mneyyy/dsh-Go/issues/4015)（core 包缺失导致来源证明 `complete=false`），本插件不依赖该页；上游修复后设置页会自动出现原生表单。
- **原生诊断**：移除 `cc-guide` 与 `cc-usage-panel` 刷新动作的 toast 返回，消除「提示太频繁 /runtime/cc-guide/effects」告警；「插件已停用或找不到 /runtime/cc-usage」是同一 App 进程里实测卸载重装留下的旧诊断，完全重启 dsh-go 即清零。实机重启后详情显示「原生界面 · 视图 1.4 KB 正常」。
- **网页版新手引导内嵌账户连接**：第 1 步直接放 API Key 输入／显示隐藏／保存（含 Enter）与浏览器授权，保存后立即刷新状态和用量；沿用 Write-only、DSH 凭据库、回环一次性授权；输入框内方向键不翻页。中英文文案改为「就在下方配置」。
- **验证**：离线 **687 tests / 95 suites / 687 pass**（DOM **66**、dsh-go 原生 **11**、Config schema 1）；官方 dsh-go 检查器清单 0 告警、3 贡献、8 份视图 0 fatal；官方测试宿主验证 v2 表单提交、`saveApiKey` 合成密钥、patch、订阅数据不含密钥、无 issue/violation。`lib/client.js` **567881 bytes**；`verify:client` 通过。
- **真机**：ADB 向 M098FE（dsh-go 2.3.3）重新导入本版；详情显示新「新手引导」面板的真实 API 密钥输入框、占位符和 `0/2000` 计数，不再显示网页跳转按钮；重启 App 后诊断「正常」。保存动作在官方测试宿主用合成凭据验证，未向真机写入伪造 Key。
- README 中英文与 package 描述更新、版本与安装引用为 `0.14.0`，详见 [RELEASE_NOTES_0.14.0.md](RELEASE_NOTES_0.14.0.md)。

## 0.13.0 · dsh-go 原生用量状态条与面板；README 本地徽章

- **dsh-go 手机端适配**：在同一个包中增加 `dshGo` v1 清单和 `lib/dsh-go-native.js`。原生状态条显示 5 小时/每周/月度百分比，点开原生面板看各周期积分明细与重置倒计时、本期调用次数/失败数、Token、估算成本、本期积分、账户/档位和状态；支持手动刷新与中英文。Hub 只在原生界面打开时读取共用 `readUsage`，每 60 秒最多刷新一次、合并订阅；失败保留旧值并标过期，清除 Key 清空旧账户数据；无 `dshGo` 的普通 DSH 不启动计时或网络。DSH Desktop/Web 界面和宿主行为不变。
- **验证**：官方 `@dsh-go/plugin-kit check --load` 清单无告警、注册 2 个贡献、2 个位置中英文共 4 份视图通过；新增 `tests/dsh-go-native.test.mjs` 9 项。离线总计 **683 tests / 95 suites / 683 pass**；`lib/client.js` **559021 bytes** 未变。普通 DSH rc.1 隔离宿主 **58 项通过**，最终包实装结果见交付消息。**未做实体手机真机验证**；原生位置仅 dsh-go 本机引擎，远程/SSH/中转按上游降级，远程主机的本机回环授权不可由手机浏览器直接送达，应使用已保存 Key 或环境变量。
- **README 徽章改本地 SVG**：新增 `assets/badges` 7 枚（版本、Release 附件下载、stars、DSH 0.3/0.4、dsh-go 原生界面、dsh-market 收录、MIT）与 `scripts/build-badges.mjs` 刷新脚本，解决依赖第三方图片服务的破图。
- **商店下载量口径**：dsh-market 实时目录仍是 `downloads: null`、`npm: null`，没有 `githubReleaseDownloads`，所以商店目前没有可显示的下载量，不能算成 0；目录条目页仍是旧文案，需要向上游目录提更新。README 的 Release assets 徽章取 GitHub Release 附件真实下载：截至 2026-12-28 共 **8,746**（发行包 8,725 + 校验文件 21），stars 9；不是商店安装量。
- README 中英文加入手机端说明、降级与授权边界、徽章脚本；版本和安装引用升级到 `0.13.0`，详见 `RELEASE_NOTES_0.13.0.md`（该文件已随旧发行物移除，GitHub 历史 Release 保留）。

## 0.12.2 · 浏览器授权自动打开并保留按钮；取消不留旧错误

- **修复授权按钮被轮询清空**：0.12.1 的 `status` 轮询只返回状态和尝试 id，不带授权 URL，却被当成最新完整状态覆盖 `auth.url`，导致「打开 Command Code 授权页面」只闪一下。现在同一尝试的轮询保留已有 URL，来自 `start` / `current` 的新 URL 才替换。
- **点击即尝试打开默认浏览器**：点「使用浏览器授权」创建本机回环监听后，自动打开 Command Code Studio 授权页；若被环境拦截，设置页里的手动授权按钮会持续存在。真实 Desktop 0.4.0-rc.1 点击后实际打开 Chrome「授权 CLI - Command Code」，等待数秒后按钮仍在。
- **补齐 Studio 当前 POST 回调协议**：真实网页「授权」会把表单 POST 到本机 `/callback`；旧实现只收 GET 返回405。现在接受 `application/x-www-form-urlencoded` 表单并303到完成页，兼容 JSON POST 与旧 GET，处理 CORS／OPTIONS、私有网络预检、大小与类型限制。宿主集成用表单 POST 完成合成凭据验证；真实 rc.1 隔离宿主确认 POST 进入 state 校验且无效 state 返回403。
- **清理旧取消状态**：宿主 `current()` 不再把明确取消的旧尝试重放成红字错误，新挂载回到正常空闲状态；`status` 仍保留本次 `cancelled / auth-cancelled`。README 中英文补充浏览器授权用途：通过 Studio 获取 API Key，不是 DSH 登录；已有密钥或环境变量则不必使用。
- 回归：**674 tests / 94 suites / 674 pass**，旧取消恢复、不带 URL 的等待轮询保留按钮、表单／JSON POST、跨域预检及宿主真实集成均已覆盖；`lib/client.js` **559021 bytes**。真实 rc.1 隔离宿主 **58 项通过**，最终包实装结果见交付消息。
- README 和 package.json 描述统一更新为当前功能口径；发行包 `dsh-commandcode-0.12.2.tgz`，详见 `RELEASE_NOTES_0.12.2.md`（该文件已随旧发行物移除，GitHub 历史 Release 保留）。

## 0.12.1 · 修复浏览器授权被卸载取消；README 中英文重写

- **浏览器授权不再随设置页卸载而中断**：旧实现组件卸载时自动发 `cancel`，DSH 从插件工作区切回会话就会关闭回环监听，Studio 返回时浏览器报 `ERR_CONNECTION_REFUSED`。现在尝试由宿主 `BrowserAuthManager` 持有，移除了卸载取消；新增 `browser-auth/current` 让重新挂载的设置页恢复同一 `attemptId`、链接和状态，只有用户明确「取消登录」、超时、完成或宿主卸载才关闭端口。手动授权期限从 5 分钟延长到 15 分钟，提示文案同步说明离开不中断；凭据仍不进入状态响应。
- **README 改为自然口吻并推出完整英文版**：[README.md](README.md) 去掉口号式排版和重复卖点，按用途、实际功能、截图、安装、使用和开发组织；新增内容对应的 [README.en.md](README.en.md)，顶部可互切，均已加入发行白名单。
- **验证**：离线 **673 tests / 94 suites / 673 pass**；`lib/client.js` **557624 bytes**。真实 DSH 0.4.0-rc.1 隔离宿主的 authorize 临时回环端口在线探测、`current` 恢复同一尝试、无效 state 得到 403、显式取消后端口关闭，宿主 smoke 由55增至 **58 项通过**。测试使用合成凭据，没有代替用户进行真实账户授权。
- 发行包升级为 `dsh-commandcode-0.12.1.tgz`；旧 `0.12.0` 本地 tar／notes 移除，GitHub 历史 Release 保留。当时详细说明 `RELEASE_NOTES_0.12.1.md` 已随旧发行物移除。

## 0.12.0 · GitHub issue #5 复核、DSH alpha.3 兼容与只读更新检测

- **复核 issue #5**：公开仓库 main 仍停在0.8.3且 issue OPEN，但本地目录匹配已修复重复 API id 的回退：`byId → slug → name` 且只确认同 API id 的条目，避免绑错模型；无解仍拒绝。真实 Desktop 快照重建确认 `deepseek/deepseek-v4.1-flash` 正常发布（OpenAI 生成路由80条、无 ambiguous 诊断）；完整离线回归通过，仓库同步后在 issue #5 回信。
- **新版 DSH 兼容**：核对 `0.4.0-alpha.1→alpha.2→alpha.3` 升级项与插件清单，使用纯公开槽位与鉴权 `webServer` 路由，继续声明 `dsh.bundle`、`dsh.client`、显式 exports 与 `engines.dsh`。从 npm 临时安装完整 `0.4.0-alpha.3`，真实隔离宿主基础 **55 项通过**；当前 Desktop alpha.1 深／浅各 **58 项**、各 **144 行**对比度通过。**更新的正式候选版 `0.4.0-rc.1` 已用最终 tarball 实装实测**：基础 **55 项**、深／浅各 **58 项**、各 **144 行**对比度通过；属于兼容验证，不需要0.12.0改码，已覆盖此前“只沿用0.11.0旧验证”的说明。
- **设置新增「插件更新」**：只读手动检查 `Plocr/dsh-commandcode` 最新正式 GitHub Release，严格 SemVer（含 prerelease）比较并显示当前安装版本；区分有新版本／已最新／本地领先／暂无发布及限流、网络、无效响应错误。只返回经过同仓库 HTTPS 校验的发布页与 `.tgz` 下载链接，不使用 npm 上同名的另一项目，也不携带 GitHub/Command Code 凭据；不自动下载、安装、覆盖、重写配置或重启。
- 回归：**672 tests / 94 suites / 672 pass**；新增更新检测单测5项、宿主 manage 集成1项、真实 DOM 更新卡状态1项；`lib/client.js` **555693 bytes**；README、CHANGELOG、发行说明与截图更新到0.12.0。
- 发行包升级到 `dsh-commandcode-0.12.0.tgz`；旧 `0.11.2` tar／notes 移除，GitHub 历史 Release 保留。当时详细说明 `RELEASE_NOTES_0.12.0.md` 已随旧发行物移除。

## 0.11.2 · 底栏 mini 二级浮层改为只读用量详情

- **纠正 0.11.1 对交互的理解**：底栏 mini 后面应该是「查看更详细的信息」，不是第二个样式选择入口。0.11.2 点击 mini 打开 **用量详情** 对话框；旧的三行 `menuitemradio` 样式菜单、其选择逻辑和专用 CSS 已全部移除，不再从底栏改样式。
- **详情来自真实报告**：展示 5 小时窗口、每周窗口、月度额度的已用比例与水平用量条，以及「已用 x 积分 / 上限 y 积分」「可用 x 积分 · 本期已用 y 积分 · 上限 z 积分」；有 `resetAt` 的周期显示剩余时间，底部显示数据时间，过期时明确提示。缺失／无法计算的周期显示 `—` 和原因，不画虚构进度，不用零冒充未知。
- **只读详情中的有用操作**：保留「刷新用量」按钮调用同一共享读取，加载时标记 `aria-busy` 并禁用重复点击，保留上次报告时显示失败 `role=alert` 与过期状态。打开详情不写任何样式偏好。
- **交互与定位**：触发按钮 `aria-haspopup=dialog`，`role=dialog` 由标题标记；原生 Popover API 提升至顶层并固定在底栏触发按钮上方，空间不足时改放下方或限制最大高度，左右留 12px 防越界，窗口缩放／滚动重算位置。Escape 关闭并归还焦点给 mini；外部点击关闭；方向键打开并聚焦详情。设置页预览在真实浅／深宿主渲染核对；真实 Desktop 暗色实际点开并确认了详情的位置、数据与关闭行为。
- **设置仍保留样式预览**：三款样式（简洁文字／分段刻度／色点胶囊）仅在「个性化 → 底栏 mini 用量」以 radio 预览卡选择，继续使用真实 dock `ComposerQuotaReading` 和示意读数 `62% / 34% / 51%`；切换即时持久化 `composerQuotaStyle`，拒绝写入时回滚并告警。用户当前选择（本次实际为 `inline`）在升级中保持。
- 回归：**665 tests / 93 suites / 665 pass**；`lib/client.js` **546004 bytes**；真实 DSH 0.4.0-alpha.1 隔离宿主深／浅各 **57 项**通过，各主题对比度 **139 行**。详情弹层由真实 React DOM slot 回归与运行中的真实 Desktop 点击验证并截图；临时隔离 profile 没有活跃会话的 composer，不声称在该处执行过弹层检查。
- 发行包升级为 `dsh-commandcode-0.11.2.tgz`，不含旧版 tarball；详细说明 `RELEASE_NOTES_0.11.2.md` 已随旧发行物移除。

## 0.11.1 · 设置预览、底栏样式菜单（0.11.2 已修正）与全模型 Max 降级

> 后续修正：0.11.1 将底栏点击实现为样式选择菜单，不符合预期。当前交互是 0.11.2 的只读用量详情；以下保留当时发布记录，样式选择现在只在设置里。

- **底栏 mini 变成真正的二级菜单触发器**：点击真实底栏读数（现在是 `button`，`aria-haspopup=menu`、`aria-expanded`）以原生 Popover 顶层浮层打开「显示样式」菜单；三项 `menuitemradio` 各自显示样式名称、选中勾与对应实时预览，可直接切换「简洁文字 / 分段刻度 / 色点胶囊」，无需先去设置。支持方向键、Home/End、Escape 关闭并归还焦点、外部点击关闭；失败保持菜单并显示 `role=alert`。实际 Desktop 0.11.1 已点开并截图。
- **设置页显示三种完整预览**：去掉「个性化」中的原生下拉框，换成与侧栏卡/仪表盘风格一致的三张可聚焦 radio 预览卡，使用真实 dock 同一 `ComposerQuotaReading` 渲染器和示意值 `62% / 34% / 51%`，不是口头描述。切换即时持久化 `composerQuotaStyle`，返回 real dock 同步变化；只读禁用、失败回滚。浅色主题预览标签对比度从不足 4.5 调整到通过 AA。
- **Max 不再只限 Claude/GPT‑5.6/6**：0.11.0 只为确认原生支持的两类模型声明 `max`，所以 DeepSeek 等普通 OpenAI Chat 模型仍只到 High。现在**所有启用扩展推理的模型**都声明 `max`：自适应 Claude 与 GPT‑5.6/6 Responses 发送原生 `max`；DeepSeek、其他 OpenAI 兼容及其他未证实原生 Max 的模型把 `max` 映射为 `high`，选择「最高（Max）」时安全降级，不向不支持的上游发送非法参数。非推理模型和显式关闭扩展档位的旧模式仍不显示 Max；全局默认思考强度的 Max 也遵循相同映射。
- 回归：**665 tests / 93 suites / 665 pass**；真实 alpha.1 深／浅主题各 **57 项**通过，每主题对比度 **139 行**；`lib/client.js` **538566 bytes**。rc.1 兼容结论沿用 0.11.0 的公开接口/压力策略实际验证。
- 当时发行包升至 `dsh-commandcode-0.11.1.tgz`（已由 0.11.2 取代）；详细说明 `RELEASE_NOTES_0.11.1.md` 已随旧包移除。

## 0.11.0 · 2026-12-27

### 包身份与精简

- npm 包名、bundle 行、模块 id、设置命名空间、桥接路由、slot id、配置导出格式统一改为 **`dsh-commandcode` / `commandcode`**。GOAT 套餐的供应商路线 `commandcode-goat-autosync` / `-anthropic` / `-responses` 保持不变。
- 新设置命名空间为 `commandcode`，profile state / provider backup / search sidecar 改为 `.commandcode-*.json`。旧版 profile 需按 0.11.0 发布说明迁移，不双启用旧新包。
- npm `files` 改为运行所需白名单：两个 logo、0.11.0 截图、构建产物、配置、locale、README、changelog 与当前发布说明。删除约 30MB 历史截图、旧发行说明/计划、旧 0.8 scripts、旧 tgz 与无关文件。
- README 重写为项目效果与使用介绍；更新日志与 bug 修复移到本文件与当前发布说明。

### 新增

- **首次使用引导**：新 profile 默认显示四步、可跳过的 `Quick start`；键盘 ←/→/Escape、进度语义、完成/跳过持久化 `onboardingCompleted`，页眉「使用教程」随时重开。
- **底栏 mini 用量三种样式**：`composerQuotaStyle = inline | meters | pills`（简洁文字 / 分段刻度 / 色点胶囊），「个性化 → 底栏 mini 用量」选择即时写入，失败回滚。保留独立 `showComposerQuota` 开关与自动刷新。
- **Max 推理档位**：全局默认思考强度加入 `max`，自适应 Claude 与 GPT‑5.6/6 Responses 映射提供 `max: "max"`；Deep（deep）预设为具备该映射的模型保留 high + max，旧模型/不支持路线不伪造。生成路由默认值仅在所有同协议模型都支持时写入。
- **DSH 0.4.0-rc.1 适配**：压缩压力默认由 0.8/65536 改 0.9/32768 且不再减 reserved output；`recovery.js` 从实际 resolved compaction config 形状选择 rc.1 或旧公式，保持 0.3–0.4 alpha 兼容。公开 npm rc.1 在临时目录实际验证。
- **新标识**：Command Code for DSH 的「命令提示符 → 三级额度轨」Relay 标记；原生 PNG + SVG，统一所有内联 `CommandCodeMark`。

### 修复与体验

- 「额度点」中文字段改为更自然的 **「积分」**，覆盖额度明细、余额阈值与提醒摘要；英文仍为 credits，不改为美元。
- 删除侧栏额度卡标题行的手动刷新圆按钮与 dead CSS；保留卡片打开刷新、共享用量节奏和顶层主状态刷新；错误空态的重试仍可用。
- 新手引导、mini 样式、枚举、Max 映射与恢复策略新增测试；全量离线 664 项通过。

### 兼容

- DSH `engines.dsh = "^0.3.0-rc.2 || >=0.4.0-alpha.1 <0.5.0-0"`。
- rc.1 真实隔离宿主：基础 51 项、深浅设计各 54 项通过；当前 Desktop `0.4.0-alpha.1` 继续支持。
- rc.1 包声明更高 Node 24 补丁；本机 Node 24.15 验证通过但正式建议按 DSH 要求升级。

## 0.10.17

- 底栏 mini 用量增加独立 `showComposerQuota` 矩形开关；与侧栏卡显隐互不连坐，隐藏后不从组件发用量请求。
- 新原生图标与内联标记；真实 Desktop 与深浅主题截图。
- 全量 662 项通过。

## 0.10.16

- 侧栏额度卡开关改低圆角矩形；底栏新增 mini 用量读数；精简中英文长说明，样式标签保留给读屏。
- 会话用量逐个读取折叠、预算与不完整标记；账户全量读取单飞与 60s 缓存；模型行按视图构建；管理镜像轮询收窄。
- 授权并发串行、卸载后落库守卫；客户端 bundle 原子发布；共享路由注册回滚；正常退出 inactive 清理；不重试确定性 `INVALID_TOOL_ARGUMENTS`。
- 全量 659 项通过。历史重启日志的 OOM 根因未证实，详见当时的性能审计（Git 历史）。

## 0.10.15

- web_search 四次有界指数/Retry-After 重试；模型路由有界 `retryPolicy` 8 次默认开启、可关闭；历史 650 项通过。

## 0.10.14 及更早（摘要）

- 0.10.14：侧栏额度卡移除底部用量详情；新增明细行 / 迷你仪表 / 三栏速览三款窄栏布局。
- 0.10.13：侧栏额度卡显隐开关；Dashboard 并入个性化页。
- 0.10.12：L 形角标覆盖所有主卡片。
- 0.10.11：稳定同步态不显示冗余状态卡与空徽标。
- 0.10.10：修复受限宿主滚动回归、收紧工作区比例。
- 0.10.x：模型经济性、会话任务用量、告警、诊断、浏览器授权、三款仪表盘、公开 composer mini 与双主题。
- 0.8.x：迁移 DSH 0.3/0.4 公共接口，移除上游拒绝的 Go 档位；原生适配器仅作为历史门禁记录，不发布。
- 更早完整逐版笔记保留在 Git 历史与对应版本 tag，不再增加发行包体积。
