# 产品视频制作手册：鼠标跟随运镜与产品介绍

适用对象：**Command Code for DSH**（0.17.x）的发布短片、功能速览、上手指南与 README 演示。
调研日期：2026-12-31。所有外部资料链接见文末「来源」。

## 0. 一页结论

- 这类视频的「鼠标跟随运镜」不是录屏时实时追鼠标，而是**录制时同时采集鼠标轨迹与点击/键盘事件（遥测），录制后由程序把事件变成镜头关键帧**：在点击处放大，在连续操作之间保持放大并平移，空闲时缩回全幅。
- 自动运镜的三件套：**事件触发放大**（点击簇 / 停留 / 键入）→ **焦点约束与平滑**（焦点被夹在 `0.5/z` 边距内，再经指数平滑或弹簧低通）→ **链式镜头**（相邻放大段间隔 ≤1.5s 时不缩回，直接平移过去）。
- 参数可以直接采用开源实现 OpenScreen 的默认值：默认放大 1.8×、过渡 `600 + 550·ln(z)` ms、链式平移 1000ms、跟随因子 0.10–0.25（参考间隔 25ms）、光标路径用 240Hz 弹簧离线平滑；放大档位 1.25 / 1.5 / 2.0 / 2.5 参考 FollowCursor。
- 产品介绍片不能只是教程录屏：**先给结果与价值（前 3 秒），再让功能演示自证**；发布短片 <45s、功能速览 60–90s、完整导览 2–3min；每个镜头只讲一件事，并按「静音也能看懂」设计字幕。
- 本仓库录制脚本已完成升级（`--dsf 2 --fps 30`，默认输出 `assets/workspace-0.17-web-video/`）：0.17.0 走查原片 50s / 2880×1800 / 30fps，并同步产出 `telemetry.json`（60Hz 指针 + 点击/滚轮）与 `observations.json`。旧 0.16 录屏（1440×900、15fps、无光标、无遥测）仅作参考；下一步是按 §5 剪发布片与速览。

## 1. 网上是怎么做的（调研摘要）

### 1.1 Screen Studio（这个风格的鼻祖，macOS）

- 录制时跟踪光标位置与点击事件，自动生成以动作位置为中心的放大/平移，不需要手动打关键帧；拖拽会触发跟随平移。
- 光标平滑是对原始鼠标轨迹做插值，把抖动、跳变变成流畅移动，这是「像后期做的」而不是「像录屏」的主要来源。
- 资料也指出它的边界：自动放大容易把产品的上下文裁掉，产品介绍片里要**有意识地用全幅建立空间感，再放大看细节**。

### 1.2 Cursorful（浏览器扩展 + 桌面应用，免费档可自动放大）

- 官方规则原话：**「三秒内两次点击开始一次放大，点击持续时视角跟随光标。」**
- 自动与手动 zoom 在同一条时间轴上；还自动裁掉浏览器/桌面边框、可加速到 10×、删等待、加字幕、竖屏/横屏一稿多出。

### 1.3 FocuSee（Windows/macOS 商业工具）

- 自动检测点击区域并放大；光标平滑 + 空闲自动隐藏；点击涟漪/音效、光标样式、运动模糊；支持按平台改画幅。适合不想碰时间轴的快速出片。

### 1.4 OpenScreen（**开源 MIT，最值得借鉴的实现**）

- 跨平台（Windows/macOS/Linux），录制时把光标与像素分开存，所以光标大小/样式/平滑可以在录制后重做；新录制默认就带「点击放大 + 壁纸 + 留白 + 阴影 + 圆角 + 少量运动模糊」；另有 3D 镜头、自动字幕、脚本/CLI 与 AI agent 技能。
- 从源码里读到的具体参数（`src/lib/zoomMath/`）：
  - 默认放大 1.8×，自定义 1.0–5.0；过渡窗 `600 + 550·ln(z)` ms（1.25× 约 0.72s，1.8× 约 0.92s，5× 约 1.49s），放大用 ease-out、离开用反向。
  - 两个放大段在时间线上相隔 ≤1500ms 就**链式连接**：不缩回，用 1000ms 的 `cubic-bezier(0.1, 0, 0.2, 1)` 平移到下一个焦点。
  - 焦点边界：`margin = 0.5 / z`（归一化坐标），即 1.8× 时焦点只能落在 [0.278, 0.722]，保证放大后画面不露出录制范围之外；边界附近做软夹紧（soft clamp），软度 `min(0.12, 范围×0.35)`。
  - 光标跟随是帧率无关的指数平滑：`base = min + (max-min)·min(1, d/ramp)`，`f = 1-(1-base)^(dt/ref)`；默认 `min=0.10, max=0.25, ramp=0.15, ref=25ms`。预览与导出用同一公式，避免「预览顺、导出抖」。
  - 光标路径平滑是离线弹簧阻尼：重采样到 240Hz 后逐点解 `x'' = (-k(x-target) - c·v)/m`（半隐式欧拉）；平滑因子 0.5 时约 `k=340, c=58, m=1.0`（范围 0→2 对应刚度 760→160、阻尼 34→80、质量 0.55→1.35）；可见段之间断开，不跨隐藏区平滑。
- 注意：OpenScreen 的旧仓库 `siddharthvaddem/openscreen`（40k★）已停在 2026-10，活跃维护的是 `getopenscreen/openscreen`（10k★）。

### 1.5 FollowCursor（Windows 开源，Python + Qt）

- 鼠标位置以 **60Hz** 采样，点击走系统级钩子，与视频共享同一个时间基准。
- 自动选点逻辑：**3 秒窗口内 ≥1 次点击**（得分 = 点击数×1.2，权重最高）以及**低移动的互动停顿/键入突发**；时间+空间都近（归一化距离 <15%）的峰合并为一个持续放大段。
- 相邻簇间隔 ≤1500ms 且连续时**保持放大、连续平移**（一条链最多 4 个），平移时长随距离在 400–700ms 之间；放大档位预设 Subtle 1.25× / Medium 1.5× / Close 2× / Detail 2.5×；放大用 quintic ease-out，平移用 quintic 平滑。

### 1.6 工具选型（这台 Windows 机器可用）

| 工具 | 平台 / 许可 | 自动运镜 | 适合场景 |
| --- | --- | --- | --- |
| Screen Studio | 仅 macOS，付费 | 点击放大、拖拽平移、光标平滑 | Mac 上最快出片；本机不适用 |
| OpenScreen | Win/Mac/Linux，MIT | 点击自动 zoom、光标独立记录可重绘、3D 镜头 | **本机首选**：手动精剪或直接录制；可装 CLI/AI 技能 |
| Cursorful | Chrome 扩展 + 桌面应用，免费档 | 3 秒内两次点击触发 zoom、跟随光标 | 网页侧录屏一条龙、竖屏/横屏快出 |
| FocuSee | Win/macOS，付费 | 点击检测自动 zoom、光标平滑/隐藏、点击音效 | 不想碰时间轴 |
| FollowCursor | Windows，MIT | 点击簇/停顿/键入检测、链式平移 | 学习实现、窗录轻量方案 |
| Camtasia | Win/macOS，付费 | 录制后可编辑/平滑/重定位光标 | 长教程、企业培训 |
| 本仓库 `record-web-video.mjs` + 自研后期 | 全平台，自有 | 待加遥测后自动生成 | **fixture 可复现**、CI 证据型演示、贴合 DSH 的版本化截图/视频 |

推荐组合：**对外精剪用 OpenScreen**（导入或直接录）；**仓库内可复现的演示用自研管线**（在现有 CDP 录制脚本上加遥测，成本最低、数据脱敏与版本标注最可控）。

## 2. 运镜算法：可直接照做的规格

### 2.1 输入：一份遥测 JSON

```json
{
  "meta": { "width": 2880, "height": 1800, "fps": 60, "startedAt": "first-frame" },
  "events": [
    { "t": 0.412, "type": "move",  "x": 1920, "y": 1200 },
    { "t": 0.551, "type": "click", "x": 2440, "y": 532, "button": "left" },
    { "t": 1.002, "type": "key",   "key": "Enter" },
    { "t": 1.230, "type": "wheel", "x": 2440, "y": 532, "dy": 480 }
  ]
}
```

- 坐标同时存物理像素（渲染用）与归一化值（算法用，`x/W, y/H`）；`t` 是相对第一帧的秒数，所有事件与帧共享同一时钟（录制开始时记一次 `performance.now()` 即可）。
- 鼠标以稳定 60Hz 采样；本仓库现有的 `moveMouseTo()` 是 9 步 × 18ms 的缓动派发，只要在每次派发时记一条 `move` 就能拿到基本轨迹，再用 60Hz 定时器补停顿期的样本。
- 点击/按键是**语义锚点**，位置是**焦点目标**；两者分开用。

### 2.2 自动选点规则（场景内）

- **点击簇**：3 秒内 ≥1 次点击即可放大（FollowCursor、FocuSee、OpenScreen）；Cursorful 要求两次。产品宣传片里只对「同一任务的一次有效操作」放大，忽略误触连点。
- **停留/键入**：鼠标低速且键盘连续输入 >300ms 也触发放大；单纯发呆不触发。
- **提前量**：放大在点击**之前** 150–250ms 开始，让镜头在动作发生时刚好落位；点击后至少保持 0.8–1.2s 再离开，给观众看清结果。
- **合并**：同一任务、空间距离 <0.15（归一化）的连续动作合并成一个持续放大段，段内只跟随光标，不反复进出。
- **链式平移**：相邻段间隔 ≤1.5s 且逻辑连续（同一组操作）→ 保持当前放大倍率，0.4–1.0s 平移到新焦点；否则回到 1.0× 停 0.3–0.5s 再进下一段（重新建立空间感）。
- **放大档位**：1.25× 只做轻微聚焦 / 1.5–1.8× 常规功能 / 2.0–2.5× 小控件细节；不要超过 2.5×。宣传片建议按输出分辨率选：输出 1080p 时源像素 ≥ 输出×z 才清晰（见 §4 录制分辨率）。

### 2.3 过渡与缓动

- 过渡窗：`T(z) = 0.6 + 0.55·ln(z)` 秒（1.25×→0.72s，1.8×→0.92s，5×→1.49s），放大用 ease-out（如 quintic），缩回用反向。
- 平移：0.4–1.0s，时长随焦点距离缩放；缓动 `cubic-bezier(0.1, 0, 0.2, 1)` 或 quintic 平滑。
- 禁用：弹跳、旋转、甩镜、超过 2.5× 的猛推；UI 演示的运动要「稳、慢半拍」。

### 2.4 焦点约束、跟随平滑与光标绘制

- 相机裁切框：`W/z × H/z`，中心 `(cx·W, cy·H)`；为不让画面露出源范围，`cx ∈ [0.5/z, 1-0.5/z]`（`cy` 同理）。
- 跟随平滑（镜头移动时）：
  - `d = hypot(raw - prev)`（归一化屏幕距离）
  - `base = min + (max-min)·min(1, d/ramp)`，OpenScreen 默认 `min=0.10, max=0.25, ramp=0.15`
  - `f = 1 - (1-base)^(dt/refMs)`，`refMs=25`（40Hz）
  - `prev = prev + (raw - prev)·f`
  - 宣传片里把 `max` 压到 ~0.16 会更克制；只要 `dt` 按内容时间算，预览和导出一致。
- 光标轨迹平滑（后期绘制用）：重采样 240Hz → 半隐式欧拉弹簧 `x'' = (-k(x-target) - c·v)/m`，取 `k≈340, c≈58, m≈1.0`；可见段（隐藏前后）分开平滑，避免光标从隐藏处「飞回来」。
- 光标样式：白色填充 + 深色描边（任意背景都清晰），1080p 下约 26–32px；空闲 ≥1.2s 后 150ms 淡出；点击涟漪在 180ms 内从 36px 扩到 64px、不透明度 0.8→0。

### 2.5 关键公式（JS，可直接放进渲染器）

```js
// 数值与思路参考 OpenScreen（MIT），按需删改。
export const zoomTransitionMs = (z) => 600 + 550 * Math.log(Math.max(1, z));

export function focusBounds(z) {
  const m = Math.min(0.5, 0.5 / z);
  return { min: m, max: 1 - m };
}

export function advanceFocus(prev, raw, dtMs, opts = {}) {
  const { min = 0.10, max = 0.25, ramp = 0.15, refMs = 25 } = opts;
  const d = Math.hypot(raw.x - prev.x, raw.y - prev.y);
  const base = min + (max - min) * Math.min(1, d / ramp);
  const f = 1 - Math.pow(1 - base, dtMs / refMs);
  return { x: prev.x + (raw.x - prev.x) * f, y: prev.y + (raw.y - prev.y) * f };
}

// 每帧相机：cropW = W / z, cropH = H / z；左上角 = (cx*W - cropW/2, cy*H - cropH/2)，再夹紧到 [0, W-cropW]。
```

## 3. 产品介绍片怎么编排

### 3.1 时长与节奏（有据可依）

- 发布/社交短片 **<45s**（Wistia 2026 报告：<1 分钟的「产品视频」平均互动率约 50%）；功能速览 **60–90s**；完整导览 **2–3min**；上手指南可以到 3–5min（Wistia 把 1–5min 归为解释/教学类）。
- **前 3 秒决定去向**：直接上产品画面 + 一句结果文案（不要 5 秒 logo 动画；有 logo 也只占 0.6–1.2s 或在片尾）；资料一般说 5–10 秒内要有 hook，社交平台按 0–2 秒要求自己。
- **按静音观看设计**：约 85% 的社交视频被静音观看（行业文章引用的常见比例）；每一镜都要能只靠字幕看懂，字幕是「结论」而不是旁白全文。
- 节奏参考：30s 片 10–14 个镜头（平均 2–3s 一个），每 1.5–2.5s 必须有变化（镜头动、字幕换、重点出现）；片尾 CTA 至少停留 2.5–3 秒。
- 结构：**Hook（结果/痛点）→ 一句话定位 → 3–5 个功能演示（动作 + 结果）→ 边界/可信度 → CTA**。每个功能只演示一次，不堆功能清单。

### 3.2 30–35 秒发布短片（16:9 与 9:16 双版）

| 时间 | 画面 / 素材 | 运镜 | 屏幕字幕 + 旁白（同一句） |
| --- | --- | --- | --- |
| 0.0–3.0 | 0.17 概览页（终端仪表）全宽 | 1.00×→1.12× 轻推，焦点留在「额度概览」 | 「把你的 Command Code 订阅，接进 DeepSeek Harness。」 |
| 3.0–7.0 | 模型选择器 / 模型页快切：Command Code 分组、倍率徽标、FREE 徽标 | 1.5× 慢推 | 「模型、额度、多账户和提醒，一个插件全包了。」 |
| 7.0–12.0 | 内联「开始使用」清单：连接账户 → 发布模型 → 选默认模型 | 1.6×；随三次点击依次平移（0.6s），每步浮出序号 chip | 「三步开始：连接账户，发布模型，选定默认模型。」 |
| 12.0–17.0 | 模型页：搜索、收藏、隐藏、推理档位 Off→Max | 1.45×；点击档位时轻微跟随 | 「模型按订阅同步，搜索、收藏、隐藏、推理档位都能调。」 |
| 17.0–22.5 | 三套仪表盘快切（终端 → 分段 → 周期，各约 1.1s）+ 底栏 mini / 侧栏额度卡 | 同区域保持 1.6×，只在三套仪表间小幅平移 | 「额度一眼看清：三套仪表盘，侧栏和底栏都能看。」 |
| 22.5–26.5 | 多账户入口 / 账号分组浮层（镜头内标注「实验」） | 2.0× 局部特写 + 点击环 | 「多账户按套餐分组：同组自动换号，额度各算各的。」 |
| 26.5–30.0 | 设置页 ZDR 开关 + 模型选择器 ZDR 徽标 | 1.5× | 「在意隐私？零数据保留，按需开启。」 |
| 30.0–34.0 | 片尾卡：logo + 标题 + 安装命令 + GitHub / npm / MIT | 固定全幅；命令逐字出现 | 「现在安装，在 DSH 里直接开始用。」 |

- 旁白约 170 字 / 34 秒（约 5 字/秒，可把 12–17 行压到 12 字内或把片长放到 36s）；字幕与旁白一致、英文版另出一份 SRT。
- 竖屏 9:16 版：录屏内容居中放大到 1.2× 画布宽，字幕放下 1/3 且避开平台底部 UI；发布短片可砍到 7 个镜头（删 12–17、26.5–30 两句合并）压到 25s。
- 准确性红线写在镜头旁：多账户、Go 兼容都标「实验」；ZDR 只说「开关」，不宣称模型支持；fixture 数据镜头角标「演示数据」。

### 3.3 90 秒功能速览 / 2–3 分钟完整导览（同一套素材可剪两版）

2:45 完整导览段落（90s 版保留加粗的 4 段）：

- **0:00–0:06 Hook + 定位**：把订阅接进 DSH，同步后的模型出现在 DSH 模型选择器里。
- **0:06–0:12 安装**：`dsh plugin --profile web add @plocr/dsh-commandcode@0.17.0`，从侧栏打开 Command Code。
- **0:12–0:40 首次配置**：内联「开始使用」清单三步——连接账户（粘贴 API Key / 浏览器授权，注明回调只绑 127.0.0.1、15 分钟有效）→ 发布当前套餐模型 → 选默认模型写入 DSH。镜头：每一步一次点击 + 结果定格 1s。
- **0:40–1:10 模型管理**：同步前新增/移除/变化预览、搜索/收藏/隐藏、上下文窗口与输出上限、推理预设 Off/Low/Medium/High/Max、诊断入口。
- **1:10–1:35 用量与提醒**：5 小时 / 每周 / 月度额度、购买与赠送余额；三套仪表盘；侧栏额度卡与底栏 mini 三种显示；阈值提醒 + 通知历史。
- **1:35–2:05 多账户（实验）**：粘贴 Key 自动识别套餐、按套餐分组、同组内遇到 429/额度耗尽/认证错误自动换号、跨套餐手动切换并提示、各账号额度独立显示。
- **2:05–2:25 设置与隐私**：ZDR 开关与模型例外、辅助模型（写入 DSH 官方 `auxiliary-model`）、联网搜索提供方、插件一键更新、凭据只存引用名。
- **2:25–2:45 边界与 CTA**：实验特性、真实单价以 Studio 为准、ZDR 可用性取决于模型；再加一次安装命令 + GitHub / npm / MIT。

剪辑说明：每段开头用 1.25× 或全幅 1–2s 建立空间感，段内 1.5–1.8× 跟随点击；段间先回 1.0× 停 0.3–0.5s 再进下一段；同一段内的连续操作**不要反复缩回**，用链式平移。旁白按 3.8–4.5 字/秒写（2:45 约 450–520 字），句间留 0.3–0.5s。

### 3.4 钩子与卖点写法

开场钩子（任选，字幕 + 旁白同步）：

1. 「不用离开 DSH，切到你的 Command Code 订阅模型。」
2. 「你的 5 小时、每周、月度额度，现在在 DSH 里一眼看清。」
3. 「一个插件，把模型同步、额度提醒、多账户装进 DSH。」
4. 「还在切回网页看额度？」
5. 「在 DSH 里，直接用上 Command Code。」

卖点要写成「动作 → 结果」，而不是功能名：

- ✗「模型管理」 → ✓「点一下发布，模型就出现在 DSH 模型选择器里，旁边还带额度倍率。」
- ✗「多账户」 → ✓「同套餐组里额度用完自动换号，不同套餐互不顶替。」
- ✗「ZDR」 → ✓「设置里一键开零数据保留；模型例外可单独关。」
- ✗「仪表盘」 → ✓「终端、分段、周期三套仪表，底栏 mini 也能看。」

## 4. 针对本仓库的录制升级（`scripts/record-web-video.mjs`）

### 4.1 现状（已实测）

**升级前（0.16 素材）**

- 1440×900、DSF 1；`Page.startScreencast` JPEG q85，15fps 重复采样；输出 `assets/workspace-0.16-web-video/web-host-management-walkthrough.mp4`（37.33s、15fps、2.0MB、无音轨、无光标像素、无遥测）。
- 鼠标由 `Input.dispatchMouseEvent` 驱动：`moveMouseTo()` 9 步缓动（每步 18ms）、`clickExpression()` 按元素 box 点击、`wheel()` 分 8 步滚动——坐标本来就在脚本里，加遥测只是顺手记日志。
- CDP screencast 不包含硬件光标，所以旧视频画面里没有鼠标，无法事后「跟拍」。

**升级后（0.17.0 素材，2026-12-31 实测）**

- 默认 `--dsf 2 --fps 30 --out assets/workspace-0.17-web-video`：Chrome 以 `--force-device-scale-factor=2 --window-size=2880,1800` 启动，CSS 视口仍为 1440×900（`Emulation.setDeviceMetricsOverride`），`Page.startScreencast`（JPEG q92）直接输出 **2880×1800、30fps**；ffmpeg 编码出 50.0s、1500 帧、3.94MB 的 H.264 原片。
- 实测坑一：只设 CDP `deviceScaleFactor: 2` 而 Chrome 仍以 `--force-device-scale-factor=1` 启动时，screencast 仍返回 1440×900；必须是「Chrome 启动参数 + window-size=物理像素 + CDP viewport override」三者同时生效。
- 实测坑二：改用 `Page.captureScreenshot` 轮询看似可行（空页面约 72ms/张），但在真实插件页面上每张约 0.5–1s（647 帧里只有 20 张不同画面），会饿死 `Input.dispatchMouseEvent` 与 `Runtime.evaluate` 导致点击超时——**不要用截图轮询做实时录制**。
- 遥测：`telemetry.json` 记录 `move`（60Hz 定时器 2235 次 + 移动步骤）、`click`（15 次）、`wheel`（36 次），共 2552 条；坐标同时给物理像素 `x/y` 与归一化 `nx/ny`，与帧时间轴同源（`rec.samplingStartedPerf`）；`observations.json` 的 `views` 增加 `atMs`。
- 0.17 段落：`setup`（内联「开始使用」三步，用「稍后继续」收起）@0.2s → `overview`(terminal)@4.9s → `models`@7.5s → `account`@11s → `account`（通知与提醒，滚动后）@15.7s → `accounts`（多账户入口展开）@18.5s → `settings`@22.8s → `appearance`@28.1s → `overview`(segmented)@33s → `overview`(gauge)@40s → `overview`(terminal)@47s；运行期 0 异常 / 0 console error。
- 产出：`assets/workspace-0.17-web-video/web-host-management-walkthrough.mp4`、`observations.json`、`telemetry.json`（60Hz 指针样本 + 点击/滚轮事件）。

### 4.2 改造清单（按优先级）

1. **P0 遥测**：在 `moveMouseTo` 每步、`mousePressed/mouseReleased`、`wheel` 处调用 `recordEvent(type, x, y, extra)`，时间取 `(performance.now() - rec.samplingStartedPerf)/1000`；另加 60Hz 定时器在停顿期补 `move` 样本。结束时写出 `telemetry.json`（含 viewport、deviceScaleFactor、fps、events）。以后若用键盘输入，同样记录 `Input.dispatchKeyEvent`。
2. **P0 分辨率（清晰度前提）**：保持 CSS 视口 1440×900，把 DSF 设到 2（→ 2880×1800 物理像素）。注意：只设 CDP `deviceScaleFactor` 不够，Chrome 还必须以 `--force-device-scale-factor=2 --window-size=2880,1800` 启动，screencast 才会返回 2880×1800；不要用 `captureScreenshot` 轮询做实时录制（见 §4.1）。这样 1080p 输出放大到 1.5–1.8× 仍然锐利。
3. **P1 采样与输出分离**：原始帧可按 15–30fps 采集；**相机渲染器按 30/60fps 逐帧计算**（屏幕内容在停顿时复用上一帧，镜头运动仍平滑）。不要把相机运动烘焙进采集间隔。
4. **P1 光标与点击反馈放后期**：用遥测位置绘制光标、做弹簧平滑、空闲隐藏与点击涟漪；不依赖录屏里的光标像素，便于统一大小与风格。
5. **P1 场景故事板导出**：把 `views`/章节写成 `storyboard.json`（`{start, end, title, subtitle}`），后期直接生成左下章节条 + 字幕；或用它驱动分镜表。
6. **P2 声音**：旁白单独录（真人或 TTS），不要靠录屏抓系统声；BGM 后期加，旁白下压 6–12dB（ducking）；整片响度 −16 LUFS（纯 BGM 版 −18 LUFS）。
7. **P2 多画幅导出**：master 1920×1080 30/60fps → 9:16 1080×1920、1:1 1080×1080；另出海报图（首帧关键画面）、中英 SRT、GIF（≤8s、720 宽）。

### 4.3 渲染流程（自研版）

```text
raw frames + telemetry.json + storyboard.json
      │  (Node/Python) 事件聚类 → zoom regions → focus 路径（§2 公式）→ 光标弹簧平滑
      ▼ 每输出帧：{t, z, cx, cy, cursor:{x,y,visible,ripple}}
帧合成（Pillow / Canvas / ffmpeg overlay）：裁切缩放 + 光标 + 点击环 + 章节字幕 + 品牌包装
      │  ffmpeg: libx264 CRF 18–20, yuv420p, faststart；音频 AAC 192k + loudnorm
      ▼
master mp4 → 16:9 / 9:16 / GIF / poster / SRT
```

- 裁切公式：`cropW = W/z`；`x0 = clamp(cx*W - cropW/2, 0, W-cropW)`；`y0` 同理；把 `(x0,y0,cropW,cropH)` 重采样到输出尺寸（Lanczos）。
- 光标坐标要用**同一相机变换**投到输出：`outX = (x - x0) * outW/cropW`。

## 5. 后期剪辑 SOP（10 步）

1. **素材交接**：原片 + telemetry + views/storyboard + 品牌素材；成品进 `assets/video/<version>/`，中间帧放 `scratch/`（不入库）。
2. **旁白先行**：先定脚本与旁白（真人配音或 TTS），绕旁白分镜；先录后配时按语义点对齐，砍掉等待与犹豫。
3. **粗剪**：只保留「输入 → 结果」的瞬间；每镜 2–4s；删加载、重复点击、无效滚动；30s 片不超过 14 个镜头。
4. **自动运镜初稿**：按 §2 跑出 zoom regions；打印/导出关键帧列表复查（哪些点击触发了放大、链了几段）。
5. **手调运镜**：删掉不重要的点击放大；合并同任务的段；重要信息留 ≥1s；焦点平移比直觉慢 20%；别在 10s 内来回 full zoom-in/out 超过 2 次。
6. **包装**：沿用插件品牌（从 0.16 截图采样）：底色 `#09090B`、面板 `#18181A`、文字 `#F5F6FA`、强调色 `#9F8AFF`（深一档 `#7362B1`）；窗口圆角 16–24px + 阴影 + 2–6% 渐变或轻噪点背景；片头 0.6–1.2s，片尾 CTA ≥2.5s。
7. **标注**：每镜最多 1 个高亮（圆环/下划线/弱箭头）；点击涟漪；快捷键用 keycap 样式浮层；避免红圈箭头满天飞。
8. **字幕**：中英双语；1080p 下 32–40px、每行 ≤18 个汉字、底部安全区留 120–160px；关键词换强调色；另导 SRT。
9. **声音**：BGM 无人声段为主（−20~−18 LUFS），旁白下自动 duck；点击 tick 只用于关键点击；转场 whoosh 每 15–20s 最多一次；结尾 0.3s 淡出。
10. **导出与质检**：见 §7 清单；同时出 16:9 / 9:16 / poster / SRT；README 嵌入用 GitHub 网页上传视频得到的 user-attachments 链接（或链接到 Release 资产 + 封面图 + GIF 兜底）。

## 6. 现成素材盘点

- `assets/logo-native.png`（112×112）与 `assets/logo-native.svg`：片头/片尾/水印。
- `assets/workspace-0.17-main/light/*.png`（5 张 0.17 截图：overview-terminal、onboarding-inline-steps、workspace-account、workspace-models、workspace-settings）：可做快切静帧、海报、storyboard 草稿；动态演示需重录。
- `assets/workspace-0.16-web-video/web-host-management-walkthrough.mp4`（37.33s、1440×900、15fps、无光标、无音轨）：只作 B-roll/格式参考。
- `assets/workspace-0.17-web-video/`：0.17.0 走查原片（50.0s、2880×1800、30fps、3.94MB）+ `observations.json`（11 个视图时间点）+ `telemetry.json`（2552 条 move/click/wheel 事件，无键盘事件）；内联「开始使用」、通知与提醒、多账户入口、设置滚动、三套仪表盘均已入镜。
- `assets/android-0.15-verify/android-native-panels-walkthrough.mp4`（8.4MB）：dsh-go 手机端段落可用，注意标 0.15 版本。
- 不带入画面：真实 API Key、真实账号/额度、通知中心、其他浏览器 tab/profile。演示数据来自 `scripts/fixture-server.mjs` 的回环夹具，片中/简介注明「演示数据」。

## 7. 交付物与验收

已有原片素材：`assets/workspace-0.17-web-video/`（原片 + 遥测 + 观测）。待剪辑的目标产物（建议目录 `assets/video/0.17.0/`）：

- `promo-30s-16x9.mp4`、`promo-30s-9x16.mp4`
- `feature-tour-90s-16x9.mp4`、`guide-3min-16x9.mp4`
- `poster.png`、`captions.zh.srt`、`captions.en.srt`、`storyboard.md`、`telemetry.json`（可脱敏后入库）

验收清单：

- [ ] 1920×1080、30 或 60fps、H.264 High、yuv420p、faststart；有配音时 AAC 192k 且响度约 −16 LUFS；另出无音轨可静音版。
- [ ] 前 3 秒内出现产品画面 + 价值句；片尾 CTA 停留 ≥2.5s；总时长在目标 ±10% 内。
- [ ] 每个镜头只讲一件事；没有镜头里的光标抖动/瞬移；放大 ≤2.5× 且文字清晰；关键点击有涟漪且点击前有 150–250ms 提前量。
- [ ] 中英字幕与旁白一致且不溢出；静音看完整片能懂。
- [ ] 所有功能表述与 README 0.17.0 一致：多账户/Go 标「实验」；ZDR 不宣称模型支持；估算数字标日期；fixture 数据有「演示数据」提示；画面中无密钥、无真实账号。
- [ ] 输出 16:9、9:16、poster、SRT；README/Release 嵌入链接可用（视频上传 GitHub 网页得到 user-attachments 链接，或链接 Release 资产 + 封面 + GIF）。

进度：① 录制脚本遥测 + DSF 升级（已完成，2026-12-31）→ ② `scripts/video-camera.mjs` 相机数学模块（已完成）→ ③ 重录 0.17 素材（已完成：`assets/workspace-0.17-web-video/`）→ ④ 基于原片 + telemetry 渲染光标/运镜并剪 30s 发布片 + 90s 速览（待做）→ ⑤ 更新 Release / GitHub 首页（README 视频区已加）。

## 8. 来源

- Screen Studio 自动缩放机制：https://www.datastudios.org/post/screen-studio-auto-zoom-mechanism-mac-only-limits-and-pricing-explained
- Cursorful 官网（「三秒内两次点击」规则、自动/手动缩放、裁切、加速、画幅）：https://cursorful.com/
- FocuSee 自动缩放与光标动画：https://focusee.ai/features/auto-zoom-and-cursor-animation.htm
- OpenScreen 官网：https://getopenscreen.com/ ；源码（MIT，zoomMath/cursor 参数）：https://github.com/getopenscreen/openscreen
- 旧仓库（40k★，已停更）：https://github.com/siddharthvaddem/openscreen
- FollowCursor（Windows，MIT）：https://github.com/sabbour/followcursor ；架构文档：docs/ARCHITECTURE.md（Activity Analyzer / Zoom Engine）
- 开源替代盘点：https://www.opensourcealternatives.to/item/openscreen
- Wistia 2026 State of Video Report / 视频长度指南：https://wistia.com/blog/optimal-video-length
- 产品演示视频指南（hook 5–10 秒、结构、CTA）：https://animoto.com/blog/video-tips/product-demo-video-guide
- 产品演示时长参考：https://demosmith.ai/blog/how-long-should-demo-video-be
- 静音观看与字幕：https://www.manchesterdigital.com/post/title-productions/mute-is-the-new-norm-why-captions-win-in-2025-video
- TechSmith 演示视频与光标编辑：https://www.techsmith.com/blog/make-demo-video/
