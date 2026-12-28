# Android 真机 0.15.0 复验（发布后补做）

状态：**2026-12-28 在真机上完成，针对已发布 0.15.0 tarball。**
这是发布后的设备复验记录，**不修改已冻结的 tag `v0.15.0` / Release 资产**。

## 设备与包

- 设备：vivo **V2324A**（代号 `PD2324`），Android **17**（SDK 37），
  1260×2800，密度 560。
- 客户端：dsh-go `io.github.ccch1mneyyy.dsh_app` **2.3.3**
  （versionCode 12231739）；设置页显示本机引擎 **DSH 0.3.0-rc.2**。
- 插件包：`dsh-commandcode-0.15.0.tgz` — 1,344,325 bytes，SHA-256
  `d1077837d3f9b599de0dee16d5d607a47041af1facade420994d4e7bc670b5b3`，
  与 `v0.15.0` GitHub Release 资产一致（`package.json` 内版本 0.15.0）。
- ADB：platform-tools 37.0.3（adb 1.0.41）；设备先通过 RSA 调试授权。

## 操作路径与实测结果

1. **推送与导入**：`adb push` 到手机 `/sdcard/Download/dsh-commandcode-0.15.0.tgz`。
   vivo 文件选择器最初未列出刚推送的文件，经 MediaProvider 扫描
   （`content call --uri content://media --method scan_volume --arg external_primary`）
   后可见；选择行左侧复选框（不是「打开」解压预览），点「完成」返回 dsh-go。
   dsh-go 确认框显示「包名：dsh-commandcode · 版本：0.15.0」；点「安装」后，
   已安装列表出现 **Command Code 用量 · 0.15.0**，插件详情显示启用、版本 0.15.0、
   来源 `file:/root/.dsh/profiles/web/.dsh-go-imports/import-QQIPLS/package.tgz`、
   组件 1 个。见
   [导入确认](../../assets/android-0.15-verify/01-plugin-import-confirm.png)、
   [插件详情](../../assets/android-0.15-verify/02-plugin-detail-enabled.png)。
2. **重启加载**：强制停止并重启 dsh-go 后，当前会话输入框上方出现原生底栏
   **「Command Code 未配置密钥」**。见
   [重启后原生底栏](../../assets/android-0.15-verify/03-composer-strip-after-restart.png)。
3. **全部功能入口**：「全部功能」滚动到插件区后出现
   **Command Code 用量**（插件面板）与 **新手引导**。见
   [全部功能入口](../../assets/android-0.15-verify/04-all-features-plugin-entries.png)。
4. **精简用量面板（无 Key）**：显示 5 小时/每周/月度占位、额度明细、
   本期调用/Token/成本占位，以及「尚未配置 API Key，请到『全部功能 › 新手引导』
   粘贴密钥。」；底部有「模型与档位」「刷新用量」。见
   [原生用量面板](../../assets/android-0.15-verify/05-native-usage-panel-no-key.png)。
5. **模型与档位面板**：显示当前档位 **GOAT**、GOAT/Pro/Max 按钮、
   「已选 86 个 · 已发布 86 个」、自动同步已开启、「同步 / 发布模型」、
   「打开模型页」与失败保护提示。见
   [模型与档位面板](../../assets/android-0.15-verify/06-native-models-goat.png)。
6. **新手引导面板**：显示四步接入说明、API Key 占位符、`0/2000` 计数器、
   「尚未配置 API Key」；在空输入框点「保存密钥」后出现
   「请填写此项」与「请检查标出的项目」，**没有输入或写入任何 Key**。见
   [空表单校验](../../assets/android-0.15-verify/07-native-guide-empty-submit.png)。
7. **原生档位控制与发布动作**：在无 Key 状态点击 Pro 后，「当前档位」变为
   **PRO**，库存变为 0/0；点击「同步 / 发布模型」后显示
   「已发布 105 / 已选 105 个模型。」见
   [Pro 档已选](08-native-models-pro-selected.png)、
   [Pro 档发布结果](09-native-models-pro-published.png)。
   随后点击 GOAT 恢复为 **GOAT / 86 已选 / 86 已发布**。见
   [恢复 GOAT](../../assets/android-0.15-verify/10-native-models-goat-restored.png)。

> 说明：Pro 档点发布时，抓取期间底部短暂出现过
> 「『Command Code 用量』没有响应」文本；页面随后显示 105/105 发布结果。
> 在随后检查的 logcat 尾部没有找到匹配的 ANR 记录；该提示的原因未确认，
> 不能据此宣称“发布过程无异常”。

## 覆盖边界

**真机已验证**：已发布 0.15.0 tarball 的本地导入与启用、重启后原生底栏、
全部功能原生入口、精简用量面板、模型与档位面板、新手引导面板显示、
空表单校验、Pro 档切换与同步/发布动作、恢复 GOAT。

**未在真机验证**（不写成已通过）：

- 未输入真实 API Key，因此真实密钥保存、保存后的凭据刷新、真实账户用量数据、
  真实账号档位/模型库存与计费均未在真机验证；这些路径仍由官方 dsh-go 测试宿主
  的合成凭据检查覆盖。
- 未在真机验证浏览器授权回调路径。
- 未做卸载重装；未复验上游 dsh-go issue #4015 的第三方插件设置页现象。

全部截图 SHA-256 与逐项观察记录见
[observations.json](../../assets/android-0.15-verify/observations.json)。
