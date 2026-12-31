# 优化记录：参考同类项目后的改动与后续清单

> 说明：文中 `evidence/...` 链接指向开发工作区的本机测试证据（整屏截图与脱敏日志），未随仓库公开；仓库内保留可复现的 `tests/` 与 `docs/images/` 精选截图。


日期：2026-12-19（Asia/Hong_Kong）。对象：`@luoshuizhiwei/dsh-wetype-voice` 0.1.0（`package/`）。
已用官方 DSH `0.3.0-rc.4`、微信输入法 `3.0.4.27` 实测。

## 一、参考了哪些项目 / 官方实现

| 来源 | 借鉴点 | 本插件落地 |
|---|---|---|
| 官方语音输入 `@deepseek-ai/dsh-experimental-client-ui-voice-input` | 空闲是 28×28 的 `IconMicrophoneOutlineRegular`（16 viewBox、1.3 描边、18px）；录音时 `conversation.input.activity` 槽位**展开成 capture row**（左侧圆形按钮 + 中间 `role=status` 文案 + 右侧圆按钮），同时通过 `onActiveChange(true)` 让官方输入框隐藏普通控件；颜色全部用 `--dsw-alias-*` 主题 token | 重写了 `WeTypeVoiceButton`：idle 用官方同款麦克风图标几何（28×28）；listening/finishing 展开成「■ 停止按钮 + 脉冲绿点 + 文案 + 完成 pill」，并调用 `onActiveChange` 隐藏输入框普通控件；全部改用 `--dsw-alias-*` token（`label-primary/secondary`、`brand-primary`、`state-error/success/warn-primary`、`border-l1/l2`、`bg-layer-1`、`interactive-bg-hover-solid`） |
| 官方组件 `IconStopFillRegular` / `IconCloseOutlineRegular` | 停止按钮用实心方块 | 内联同几何 SVG（不依赖 `@deepseek-ai/dsh-client-ui-primitives`，避免其导出变动） |
| 官方 `VoiceInput` 的 `locked` 语义 | `locked` 只在会话被删除/未就绪等不可编辑时出现，**任务运行中不锁**（所以运行中也能用麦克风） | 保留 `locked` 禁用逻辑；运行中录音已实测可用 |
| 官方 `VoiceInput` 的焦点处理 `preventTriggerMouseDown` | `onMouseDown` preventDefault，保住输入框焦点 | 保留；并改进 `composerEditor()`：优先 `[data-lexical-editor="true"]`，只有唯一 `contenteditable` 才回退（不再误选配置页的 textarea） |
| [shimiei/dsh-wetype-voice](https://github.com/shimiei/dsh-wetype-voice)（上游，MIT） | 常驻 PowerShell 注入器、热键录入/自动探测、guard、插件面板配置 | 保留并修 Win 主键、UTF-8 状态探测、默认键；`both` 模式删除（见下） |
| [0nt-one/dsh-voice-input](https://github.com/0nt-one/dsh-voice-input)（Web Speech） | 聆听时按钮红色脉冲/浮层实时结果 | 用「脉冲绿点 + 展开状态行」表达正在听；因微信输入法把字直接写进输入框，不需要另做浮层转写（草稿本身就是实时结果） |
| [anweat/dsh-voice-webspeech](https://github.com/anweat/dsh-voice-webspeech) | 按住说话 / 松手停；实时反馈可关闭；两种落字方式 | 本插件不模拟按住（微信输入法 `lctrl+f1` 是开关式），改用「完成」明确结束；落字方式由微信输入法决定（进草稿，不自动发送） |
| [pandaman0759/dsh-voice-input](https://github.com/pandaman0759/dsh-voice-input) | 再点一下或按空格结束；28×28 小图标不挤工具栏；右键重新打开设置 | 再点按钮或点「完成」结束；保持 28×28 不挤工具栏；右键设置暂未做 |
| [NMDwhy66154/dsh-voice-realtime](https://github.com/NMDwhy66154/dsh-voice-realtime) | 实时反馈、完成按钮、识别文字在草稿里可编辑 | 一致：文字落在草稿可编辑，不自动发送 |
| [ma1833577561/dsh-plugin-voice-autosend](https://github.com/ma1833577561/dsh-plugin-voice-autosend) | 说完自动发送；口述命令词（换行/标点/不要发送）；自动关掉内置语音输入冲突 | **未采用自动发送**（误发风险高，用户要的是「文字进草稿」）；「自动关掉内置语音」本插件用 bundle patch 静态停用 5 条做到 |
| [DrMaks22/dsh-tinyasr](https://github.com/DrMaks22/dsh-tinyasr)、[baibiaowang/dsh-voice-input-wb-asr](https://github.com/baibiaowang/dsh-voice-input-wb-asr) | 用 `speechToText.register()` 注册自定义识别器进官方选择器 | 不适用：微信输入法没有可调用的 ASR 接口，且 Provider 接口不负责把文字上屏 |
| 用户自己的 `dsh-desktop-restart` 客户端 | `require("@deepseek-ai/dsh-client-ui-primitives")` 拿官方 `Button`/`Toast`，拿不到就不弹；`ctx.effect` 做清理 | 仅用 token + 内联 SVG 即可保持官方观感，避免额外依赖；`onActiveChange` 在 unmount/切会话时复位 `false` |
| [vst93/wetypex-setup](https://github.com/vst93/wetypex-setup)（Linux WeTypeX） | 没有录音提示界面导致「按了没反应」；松手后补录尾巴 | 用按钮展开 + 脉冲点 + 文案解决「没反馈」；尾巴补录是 Linux 脚本问题，不适用于本机 TSF 开关式 |
| 微信输入法自己的提示（实测截图） | 语音窗提示「按 左Ctrl + F1 或 Esc 结束」 | 文案与之对齐：提示用户「说完点一下结束」；键盘 `Esc` 由微信输入法自己处理 |

## 二、本次实际改了什么

### 1. 交互与视觉（`client.js` 重写）
- idle：官方同款几何的麦克风按钮（28×28，18px 图标，圆角 8，hover 背景，`focus-visible` 描边）。
- listening：槽位展开成一行：
  - 左：圆形停止按钮（实心方块图标；点击结束）；
  - 中：脉冲绿点 + 「微信输入法正在听，说完点一下结束」（`role=status` `aria-live=polite`）；
  - 右：「完成」主色 pill（点击结束）。
  - 通过 `onActiveChange(true)` 让官方输入框隐藏普通控件；结束时 `false` 恢复。
- finishing：停止按钮变 spinner、按钮禁用，避免连点把刚关掉的语音又打开。
- error：图标变错误色，title 给出具体原因；6 秒后恢复。
- **状态机用 `phaseRef`**：防止「结束」时 `wasListening` 判断拿到旧 state；也避免快速连点。
- **`SKIP` 专属提示**：前台不是 DSH 时明确说「没有发送快捷键」并给配置建议，不再笼统报错。
- **样式热更新修复**：`ensureStyle()` 不再「存在即跳过」，每次重写 `<style>` 文本，避免旧版样式残留导致新按钮样式不生效（本次调试中真实踩到）。
- **焦点查找更稳**：优先 Lexical 编辑器，回退仅当只有一个 contenteditable，不会误把配置页输入框当草稿。

### 2. 主题 token
- 全部 `--dsh-color-*`（不存在的变量）换成官方 Theme 实际 token `--dsw-alias-*` / `--dsw-specific-*`，浅/深色自动适配；配置页同步迁移。

### 3. 去掉 `both` 注入模式（真实缺陷）
- 上游 `send()` 在 `mode=both` 时先发 `scan` 再发 `vk`。微信输入法语音是**开关式**：第一次打开、第二次立刻关闭——`both` 等于自废。已从 `injector.js`、`index.js` 校验、配置页下拉中移除；只允许 `scan` / `vk`。host 冒烟新增断言：`injectMode: both` 返回 400。

### 4. 文档
- README 的配置表、行为说明同步；新增本文件。

## 三、本轮实测（2026-12-19 07:00–07:30）

| 项 | 结果 | 证据 |
|---|---|---|
| 新 idle 麦克风按钮渲染 | 通过 | [ui-idle-new-mic.png](../evidence/ui-idle-new-mic.png) |
| 点击新麦克风 → 展开 capture row + WeType 语音窗 | 通过（`triggers` 16→17，`state.listening=true`） | [ui-listening-expanded-row.png](../evidence/ui-listening-expanded-row.png) |
| 聆听中合成语音 → 草稿出现文字 + 展开行保留 | 通过，草稿「这是优化后的界面测试，文字应该落进草稿。」 | [ui-listening-with-draft-text.png](../evidence/ui-listening-with-draft-text.png) |
| 点「完成」→ 语音窗隐藏 + 回到 idle + 草稿保留 | 通过（`triggers` 17→18，`state.listening=false`） | [ui-after-done-cleared.png](../evidence/ui-after-done-cleared.png)（此为清理草稿后；停止后截图见任务记录） |
| 插件详情页配置页渲染 | 通过：标题/版本 3.0.4.27、快捷键 `lctrl+f1`、注入方式（scan/vk）、守卫、允许进程、预热延时、四个按钮 | 截图（任务记录）；`plugins.row.config` slot active |
| 测试草稿清理 | 通过：Ctrl+A Delete 后恢复占位符 | [ui-after-done-cleared.png](../evidence/ui-after-done-cleared.png) |
| `host-smoke.mjs` / `client-load.mjs` | 通过（含 `both` 拒绝新断言） | [host-smoke.txt](../evidence/host-smoke.txt) |
| 插件详情页 README 里的配置页 key 显示 | 正常（即 `@luoshuizhiwei/dsh-wetype-voice#wetype-voice` 的脱敏渲染）；`plugins.row.config` slot 已 active 且配置页可用 | 配置页截图；`cordis_inspect` slot occupants |

## 四、还可以做、但本轮没做（按价值排序）

1. **全局快捷键**（如 `Ctrl+Shift+Space`）唤起听写：参考 `3274375092/dsh-voice` 的 global hotkey。需要 Host 注册系统热键或客户端快捷键服务；当前只有按钮。用户已认可「点按钮」，价值中。
2. **说完自动发送开关**（默认关）：参考 voice-autosend / voice-webspeech。需要判断「识别完成」的时机（微信输入法静音自动收尾或用户点完成后，读草稿变化再触发提交），有误发风险，应默认关闭。
3. **右键麦克风打开配置**：参考 pandaman0759。当前要进插件详情页；实现需 `contextmenu` 事件或 `ctx.slots` 菜单，价值中低。
4. **语音输入偏好展示**：微信输入法自己的「文字整理 / 语音个人词典 / 按住说话」开关在它设置里；本插件不改它，最多在配置页加一行提示「语音输入设置请到微信输入法 → 设置 → 语音输入」。价值低。
5. **自动探测更聪明**：当前 `detect` 只试 10 个候选；若用户改成别的组合需手动录入。可从 `%APPDATA%\Tencent\WeType` 读配置？实测其设置为加密/非明文（MMKV、DPAPI），不可靠，不做。
6. **错误态 UI 增强**：现在 error 只改图标颜色 + title；可加一个短暂 toast 或在按钮旁显示文字（参考官方 `Toast`）。当前空间有限，价值低。
7. **浅色主题实测**：token 已换官方变量，但没切浅色主题截图验证；可补一次。
8. **版本/升级提示**：微信输入法自动升级（3.0.4.16→3.0.4.27）后快捷键可能变；可检测到 `weType.version` 变化时提示用户复核绑定。价值低中。

## 五、不建议做的

- 逆向微信输入法云端协议（free-asr / wechat-asr）：非官方、无稳定保证、无 license / 旧版验证，且会绕过微信输入法自己的隐私边界。
- 把语音并入 `dsh-desktop-restart`：见 `research.md` §5，职责与风险不匹配、工作树有未提交改动、无复用代码。
- 模拟「按住说话」长按：本机微信输入法「按住说话」未启用，且 `lctrl+f1` 是开关式；长按会引入按键保持与超时问题，不做。

---

## 六、第三轮完善（2026-12-19 12:45–14:10，0.1.0 → 0.2.0）

> **历史说明（2026-12-30 标注）**：本节记录的是 **0.2.0 当时的行为**，其中自动发送的触发时机已被后续版本修正——**0.2.1 起，自动发送只在点击 DSH 听写状态行上的「完成」按钮时触发**；点微信输入法自己的「完成」、静音自动收尾、再点麦克风或左侧停止方块都不会发送。当前行为与配置以 [README.md](../README.md) 为准。

用户指示「继续将这个插件完善」。本轮把 §四 清单里的高价值项做掉，全部默认安全、缺服务可降级。

### 1. 说完自动发送（默认关）
- Host `status` 新增 `autoSend`（默认 `false`）、`autoSendDelayMs`（默认 `600`，0–3000）；`save` 接受并校验这两个字段，写入覆盖文件 `~/.dsh/wetype-voice.json`。
- Client `WeTypeVoiceButton` 通过标准 props `inputActions.submit()` 提交草稿、`useInput(s => s.draft)` 读取草稿；开始听写时记下开始前草稿。**（0.2.0 历史行为，0.2.1 起已修正：只有 DSH「完成」按钮会触发自动发送）** 当时所有结束路径（点「完成」/再点按钮，或微信输入法静音自动收尾）都会在 `autoSend` 开且草稿非空且与开始前不同时，延迟 `autoSendDelayMs` 后提交一次。延迟期间再点一次麦克风可取消本次发送；草稿没变化不会发；拿不到 `inputActions` 时显示错误提示、文字留在草稿。
- 默认关：未勾选时文字只留在草稿，和上一轮行为一致。

### 2. 全局快捷键 Ctrl+Shift+D（开始/结束听写）
- 走 DSH 官方 `shortcuts` 服务（`ctx.get('shortcuts')` 可选读取），注册 `@luoshuizhiwei/dsh-wetype-voice.dictate`，6 个平台默认键位均为 `{code:'KeyD', modifiers:['primary','shift']}`，`regions: ['page','editable']`（在输入框里也能按），`resolve` 返回 `handled` → 调 Host `trigger`（Host 本身是开关式）。
- 缺服务/默认键冲突时静默跳过（配置页会显示注册状态）；另加一个页面级 `keydown` 兜底，同一入口 600ms 防抖，避免原生与 DOM 两条路各触发一次。
- **关键实测坑**：用户按住 Ctrl+Shift 时，插件立即注入 `lctrl+f1` 会被微信输入法当成「Ctrl+Shift+F1」而忽略；在触发前等 350ms 让修饰键抬起后，Ctrl+Shift+D 实测能正常开始（`triggers` 5→6，`state.listening=true`，截图见 `evidence/round3-shortcut-listening.png`）并再次按下结束（`triggers` 6→7，`listening=false`）。这条经验已写进 `client.js` 注释。

### 3. 右键麦克风进插件页
- `contextmenu` 时调用 `ctx.get('pluginNavigation').openBundle('@luoshuizhiwei/dsh-wetype-voice')`（官方插件管理器提供的可选 client 服务，存在才调）。实机右键麦克风直接跳到插件详情页（0.2.0），见 `evidence/round3-rightclick-opens-plugin.png`。

### 4. 微信输入法升级/换绑提示
- Host 在每次 `trigger` 成功进入/退出听写、`detect` 持久化成功、`save` 成功时，把当前 `weType.version` + `hotkey` + 时间写入覆盖文件的 `verified` 字段（不新增文件）。
- `status` 返回 `verified` 与 `versionChanged`（`verified.version !== weType.version`）。配置页顶部在 `versionChanged` 时显示黄色提示条「已从 X 升级到 Y…请核对或自动探测」；保存或探测成功后自动清除。本轮实测 `verified = 3.0.4.27 / lctrl+f1`，`versionChanged=false`；离线测试模拟 `3.0.0.1 → 3.0.4.27` 可检出且保存后清除。

### 5. 错误提示 toast
- 按钮 `phase=error` 时在按钮上方显示 `role=alert` 的小气泡（原来只有 title 提示），6 秒后自动恢复；SKIP、快捷键无响应、自动发送失败都有可读文案。

### 6. 测试与证据
- `tests/host-smoke.mjs` 新增：`autoSend`/`autoSendDelayMs` 默认值与保存/校验（9999、-1、字符串被拒）、`verified` 写入、`versionChanged` 检出与保存清除。
- `tests/client-load.mjs` 新增：`shortcuts.register` 被调用且 id/默认键正确、`resolve().run()` 延迟 350ms 后发 `trigger`、600ms 防抖、DOM 兜底 `keydown` 触发、无 shortcuts 服务仍正常注册槽位、apply 时加载 status。
- 新增 `tests/button-autosend.mjs`：用极简 hooks 运行时驱动真实 `WeTypeVoiceButton`/`WeTypeConfigForm`，覆盖自动发送关=永不提交、开=提交一次、草稿未变不提交、静音收尾也提交（**0.2.0 当时的行为；0.2.1 起改为静音收尾不提交**）、延迟内点击取消、错误 toast、配置页渲染自动发送控件+升级提示条+快捷键说明。全部用 mock host，不发真实消息。
- 结果：三套测试全部 PASS（证据 `evidence/host-smoke.txt`、`client-load.txt`、`button-autosend.txt`）；`node --check` index.js/client.js 通过；`injector.ps1` BOM 保留。
- 实机：插件已升到 0.2.0 并重载；点麦克风开始/结束、右键进插件页、Ctrl+Shift+D 开始/结束、`verified` 记录均实测通过。测试结束状态：`state.listening=false`，`autoSend=false`（默认关，覆盖文件里未写入该字段），`triggers=7`，草稿未发测试消息。

### 7. 本轮没做/未实机验证的
- **自动发送的真机端到端发送**：只用 mock host 验证了组件逻辑（提交调用次数、取消、草稿对比），没有在当前会话真实发一条消息，以免污染对话；需要用户手动勾选「说完自动发送」后自测一次（发一条短句即可）。首次启用建议先把延迟调到 1000ms 左右留出反悔时间。
- **浅色主题截图**：token 全部用官方变量，组件测试不涉及颜色；未切浅色主题实拍。
- **配置页新版截图**：尝试多次打开插件行配置页时，桌面焦点被其他应用（QQ/托盘）抢走，未拿到新版配置页实机截图；配置页新内容由 `button-autosend.mjs` 的渲染断言覆盖，旧版配置页截图见 `evidence/ui-plugin-config-page.png`。
- **全局系统级热键（DSH 不在前台时）**：未做；Ctrl+Shift+D 只在 DSH 窗口内有效（Host 的 `guard=auto` 也要求 DSH 在前台才发键）。真正的系统热键需要 `RegisterHotKey` + 消息循环，本轮未实现。
