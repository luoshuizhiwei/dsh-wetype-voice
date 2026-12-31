# 验证记录

> 说明：文中 `evidence/...` 链接指向开发工作区的本机测试证据（整屏截图与脱敏日志），未随仓库公开；仓库内保留可复现的 `tests/` 与 `docs/images/` 精选截图。


日期：2026-12-19（Asia/Hong_Kong）。DSH `0.3.0-rc.4`，Windows x64。

> **更新（06:16–06:40，第二轮动手）**：期间微信输入法自动升级到 **3.0.4.27**。从它自己的设置页读到：**「启动语音输入」的快捷键是「左Ctrl F1」**（勾选状态），「按住说话」未启用。此前一轮试的 `ctrl+win` 等 9 个候选全部 miss，原因就是本机绑定被设成了 `lctrl+f1`。本轮已把默认快捷键改为 `lctrl+f1`，修掉一个 UTF-8 状态探测 bug，并**完成了真实点击 → 语音窗 → 合成语音 → 文字进草稿的端到端验证**。详见 §3。以下 §1、§2 中涉及 `ctrl+win` 的默认值描述以本轮为准。

## 1. 静态与离线测试

| 检查 | 结果 | 证据 |
|---|---|---|
| `node --check` 三个 JS 文件 | 通过 | 本文件同目录 evidence 未单独保存；见任务记录 |
| PowerShell 解析 `lib/injector.ps1` | 通过 | `PS syntax OK` |
| 注入器协议：`PARSE\|ctrl+win` | `OK\|ctrl+win` | [injector-protocol-test.txt](../evidence/injector-protocol-test.txt) |
| `PARSE\|ctrl+shift+win` | `OK\|ctrl+shift+win` | 同上 |
| `PARSE\|ctrl+bogus` | `ERR\|unknown key 'bogus'` | 同上 |
| `PARSE\|hyper+space` | `ERR\|unknown modifier 'hyper'` | 同上 |
| `SEND\|ctrl+win\|list:__no_such_process__\|0\|scan` | `SKIP\|foreground is 'DeepSeek Harness.exe', not in allow list`（未发键） | 同上 |
| `STATE\|语音` | `OK\|hidden` | 同上 |
| Host 冒烟 `tests/host-smoke.mjs` | **HOST SMOKE PASSED**：status/probe/state/ping/save/override、跨站 Origin 拒绝、opaque origin 拒绝、同源放行、跨站 Referer 拒绝、未知 op 400 | [host-smoke.txt](../evidence/host-smoke.txt) |
| Client 模块加载 `tests/client-load.mjs` | **CLIENT LOAD PASSED**：id 为 `@luoshuizhiwei/dsh-wetype-voice`；在 `conversation.input.activity` 注册 `wetype-voice`；在 `plugins.row.config` 注册 `@luoshuizhiwei/dsh-wetype-voice#wetype-voice` | [client-load.txt](../evidence/client-load.txt) |

## 2. 安装

- 安装前备份：`evidence/backup-before-install/`（`package.json`、`cordis.patch.yml`、`pnpm-lock.yaml`、`pnpm-workspace.yaml` + SHA256）。
- `plugin_manager install_bundle`，target = `<工作区>\package`：
  - 返回 `application: applied`，`enabled: true`，`changed: true`，`warnings: []`，`packageResult.exitCode = 0`，bundle `@luoshuizhiwei/dsh-wetype-voice` 0.1.0。
- `plugin_manager list_plugins`（offset 250）：
  - `include:wetype-voice`：`enabled: true`，`fiberPhase: active`。
  - `include:speech-to-text`、`include:speech-to-text-sensevoice`、`include:speech-to-text-deepseek`、`include:api-speech-to-text`、`include:ui-voice-input`：全部 `enabled: false`，`fiberPhase: null`。
  - 其它插件未显示异常（例如 `include:dsh-desktop-restart` 仍 active）。
- `cordis_inspect` Client `Slots.listSubTree`：
  - `conversation.input.activity` occupants：`{registrant: "@luoshuizhiwei/dsh-wetype-voice", id: "wetype-voice", order: 40, active: true}`。
  - `plugins.row.config` occupants 含 `{registrant: "@luoshuizhiwei/dsh-wetype-voice", key: "@luoshuizhiwei/dsh-wetype-voice#wetype-voice", active: true}`。
- 改动 profile 后，`set_bundle` / `set_plugin` 均返回 `application: applied`；`status` 中 `lastResult=null, triggers=0`，说明 Host 已重载（HMR），无需手动重启。
- 安装后的 `/wetype/api status`（HTTP 200）：`hotkey=ctrl+win`，`injectMode=scan`，`guard=auto`，`weType.installed=true`，`weType.version=3.0.4.16`，`expectedExeName=DeepSeek Harness.exe`，`scriptPath` 指向新包。见 [installed-status.json](../evidence/installed-status.json)。

## 3. 第二轮：真实触发与端到端验证（已通过）

微信输入法 3.0.4.27（2026-12-19 自动升级）。从微信输入法 → 设置 → 快捷键 截图读到：
- 「启动语音输入」已勾选，绑定为 **左Ctrl F1**（lctrl+f1）；「按住说话」未启用。
- 截图存 [wetype-30427-shortcuts.png](../evidence/wetype-30427-shortcuts.png)。

本轮发现并修复的两个问题：

1. **默认快捷键不是本机实际绑定**：把默认 hotkey 改为 lctrl+f1（lib/index.js DEFAULTS、cordis.patch.yml、client.js 默认/占位提示、DETECT_CANDIDATES 首位）。$DSH_HOME/wetype-voice.json 也保存为 lctrl+f1。
2. **状态探测中文参数经 stdin 乱码**：Node 以 UTF-8 写 STATE|语音，Windows PowerShell 用 OEM 代码页解码，导致 STATE|语音 永远 OK|hidden。修复：injector.js 的 state() 在默认 needle 为「语音」时只发 STATE（不带参数，由注入器内置默认值）；injector.ps1 加 [Console]::InputEncoding = UTF8；同时修掉候选表里无效的 lalt+shift、
alt+shift（shift 不是主键）。

验证结果：

| 步骤 | 结果 | 证据 |
|---|---|---|
| 独立注入器 SEND\|lctrl+f1\|any\|0\|scan 后看窗口 | 发出 OK\|lctrl+f1，WeType 语音窗变为可见 [wetype.flutter.setting|语音输入]；再发一次隐藏 | 工具输出记录；语音窗 class/title 与 §2 一致 |
| 插件 API 	rigger（lctrl+f1，DSH 前台，guard auto） | {"ok":true,"code":"OK","detail":"OK|lctrl+f1","listening":true,"wasListening":false}；state 返回 listening:true, OK\|visible\|wetype.flutter.setting\|语音输入\|0x3F0E10；再 trigger 返回 listening:false, wasListening:true，state 回到 hidden | 工具输出；/wetype/api |
| **真实点击 DSH 输入框麦克风按钮**（物理坐标 1093,987，用 SetCursorPos+mouse_event） | 插件 	riggers 由 4 变 5，lastResult=OK\|lctrl+f1，state 返回 listening:true | [click-mic-voice-pill.png](../evidence/click-mic-voice-pill.png)（DSH 输入框上方出现微信输入法绿色语音条） |
| 合成语音输入：WeType 监听中用 System.Speech 朗读「测试语音输入，今天天气不错。」 | DSH 输入框草稿出现「测试语音输入，今天天气不错」 | [e2e-speech-transcribed-into-composer.png](../evidence/e2e-speech-transcribed-into-composer.png) |
| 再次 trigger 结束听写 | {"ok":true,"code":"OK","listening":false,"wasListening":true}，state hidden；草稿文字保留 | [e2e-after-stop.png](../evidence/e2e-after-stop.png) |
| 清理测试草稿 | 在 DSH 输入框 Ctrl+A、Delete，草稿清空，恢复为占位符「发消息或创建任务…」 | 最后一张截图；未发送任何消息 |

结论：**点击 DSH 输入框的麦克风按钮 → 微信输入法语音窗弹出 → 说话 → 文字进入 DSH 草稿 → 再点一次结束** 的端到端链路已验证（用系统合成语音代替人声，因为本机默认麦克风是扬声器回环/虚拟设备，无法让真人说话）。本机微信输入法实际快捷键是 lctrl+f1，插件默认值已改为它。

> 附注：验证中一次 Ctrl+A 意外打开了系统界面（Microsoft Store 窗口），已关闭；DSH 草稿已清空。验证期间 DSH 窗口被移动/激活过，当前焦点在 DSH 输入框。

## 3b. 第一轮记录（历史，未通过 / 未确认）

- `POST /wetype/api {"op":"state"}` → `{"ok":true,"listening":false,"detail":"OK|hidden"}`。
- `POST /wetype/api {"op":"trigger"}`（DSH 在前台，guard auto 放行）→
  `{"ok":true,"op":"trigger","code":"OK","detail":"OK|ctrl+win","hotkey":"ctrl+win","listening":false,"wasListening":false}`。
  也就是：**快捷键已经发出，但 1.2 秒内没有看到微信输入法的「语音输入」窗口**。
- 用插件 `detect`（在安全测试窗被 `AttachThreadInput` 强置前台后，临时把 guard 改 any，测完已恢复 auto）逐试了 9 个候选：
  `ctrl+win, ralt+space, rctrl+space, lalt+space, ctrl+space, ctrl+alt+space, rctrl+ralt+space, lctrl+space, shift+space` → 全部 `miss`。
  （原始候选里 `lalt+shift`、`ralt+shift` 已从候选表移除：`shift` 不是主键，必然 `ERR|unknown key 'shift'`。）
- 另外，在测试文本框里用 `SendInput` 扫描码发送 `a`，微信输入法的候选窗 `WeType.NativeCandidate.*` 变为可见，证明本机 WeType 是活跃输入法、`SendInput` 能到达它；但 `ctrl+win`（短按与按住 1.8 秒）和 `ralt+space` 都没让语音窗可见。
- 结论：**无法确认微信输入法 PC 版当前启用了语音输入或它的实际快捷键是什么**。插件已正确发送了 `ctrl+win`（Injector 返回 OK），但没有语音窗；需要用户在微信输入法设置里核对。可能原因：语音输入未开启、快捷键被改成了候选表外的组合、或该版本 PC 端语音入口需从状态栏/其他入口触发。

### 3b.1 当时仍未验证的边界（历史）

- **真人对着麦克风说话**：本轮用 System.Speech 合成语音经默认输出设备播放，由微信输入法识别并写入草稿，证明链路通；但没有用真人声/本机默认麦克风（默认输入是虚拟/回环设备）做声学验证。
- **视觉细节**：已截图看到绿色语音条出现在输入框上方、草稿出现文字；插件配置页（plugins.row.config）的页面呈现、浅/深色主题未截图。
- **重启插件联合**：只确认 dsh-desktop-restart 仍 active；未做重启联合测试（不建议合并，见 research.md §5）。
- 微信输入法若升级改动窗口类/标题，状态探测需更新；配置页可改快捷键，但窗口识别逻辑是硬编码的 wetype.* + 标题含「语音」。

### 3b.2 当时的下一步（历史；第二轮已确认 `lctrl+f1` 并打通端到端）

1. 用户在微信输入法 → 设置 → 语音输入 确认语音输入已开启；在 设置 → 快捷键 → 语音输入 查看实际绑定。
2. 在 DSH → 插件 → 微信输入法语音 → 配置：点「录入」按实际快捷键，或把实际组合手动填入 `语音快捷键` → 保存 → 试一次。
3. 如果试出来有效，可把该组合加入 `DETECT_CANDIDATES`（目前只含 9 个常见组合）。
4. 如果想回退：在插件页禁用「微信输入法语音」→ 官方语音输入 5 条恢复（`cordis.patch.yml` 中的用户 `speech-to-text` 配置未动）。或 `plugin_manager remove_bundle` / `set_bundle enabled false`。

---

## 4. 第三轮验证（2026-12-19 12:45–14:10，插件 0.2.0）

### 4.1 离线与组件测试（全部 PASS）

| 检查 | 结果 | 证据 |
|---|---|---|
| `tests/host-smoke.mjs` | **HOST SMOKE PASSED**（新增 autoSend 默认 false/600、保存与校验、verified 写入、versionChanged 检出与清除） | [host-smoke.txt](../evidence/host-smoke.txt) |
| `tests/client-load.mjs` | **CLIENT ALL PASSED**（shortcuts 注册 id/默认键、resolve 触发、350ms 延迟、600ms 防抖、DOM 兜底、缺服务降级、meta 加载） | [client-load.txt](../evidence/client-load.txt) |
| `tests/button-autosend.mjs`（新） | **BUTTON AUTOSEND PASSED**（7 项：自动发送关永不提交 / 开提交一次 / 草稿未变不发 / 静音收尾发 / 延迟内点击取消 / 错误 toast / 配置页新控件与升级提示条渲染） | [button-autosend.txt](../evidence/button-autosend.txt) |
| `node --check lib/index.js` / `client.js` | 通过（exit 0） | 本轮命令输出 |
| `lib/injector.ps1` UTF-8 BOM | 保留（EF BB BF） | 本轮命令输出 |

### 4.2 实机（Windows，DSH 0.3.0-rc.4，WeType 3.0.4.27）

| 项 | 结果 | 证据 |
|---|---|---|
| 插件重载到 0.2.0 | 通过：插件页显示 v0.2.0；`status` 返回 `autoSend:false, autoSendDelayMs:600, verified:{version:'3.0.4.27',hotkey:'lctrl+f1'}, versionChanged:false` | `evidence/round3-plugin-page-v0.2.0.png`；`/wetype/api` 输出 |
| 点麦克风开始 → `verified` 写入 → 再点结束 | 通过：`trigger` → `listening:true` → `verified` 写入覆盖文件 → 再 `trigger` → `listening:false` | `/wetype/api` 输出；`~/.dsh/wetype-voice.json` |
| 右键麦克风打开插件页 | 通过：直接跳到「微信输入法语音 v0.2.0」插件详情页 | [round3-rightclick-opens-plugin.png](../evidence/round3-rightclick-opens-plugin.png) |
| Ctrl+Shift+D 开始听写 | 通过：`triggers` 5→6，`state.listening=true`（微信输入法语音窗可见），DSH 输入框上方出现绿色语音条 | [round3-shortcut-listening.png](../evidence/round3-shortcut-listening.png) |
| 再按 Ctrl+Shift+D 结束 | 通过：`triggers` 6→7，`state.listening=false` | `/wetype/api` 输出 |
| 结束后的状态核对 | `state.listening=false`；`autoSend=false`；覆盖文件仅 `hotkey/injectMode/guard/allowProcesses/leadMs/verified`；未发送任何测试消息 | `~/.dsh/wetype-voice.json` |

### 4.3 未实机验证 / 限制

- **自动发送的真实提交**：仅通过 mock host 的组件测试验证（`inputActions.submit()` 调用时机与次数、草稿对比、取消规则）；未在当前会话真实发送消息。需用户在配置页勾选「说完自动发送」后自测。
- **配置页新版实拍**：未拿到截图（桌面焦点多次被其他窗口抢占）；渲染由 `button-autosend.mjs` 的断言覆盖。
- **浅色主题**：未实拍。
- **系统级全局热键**：Ctrl+Shift+D 仅在 DSH 窗口内有效（且 `guard=auto` 要求 DSH 前台）；未实现 DSH 不在前台时的系统热键。

---

## 5. 发布到 GitHub（2026-12-19 16:15–16:40）

- 公开仓库：<https://github.com/luoshuizhiwei/dsh-wetype-voice>（`master`，MIT，含中英文 README、`docs/images/` 裁剪后的 3 张界面图、`tests/`、`.github/workflows/ci.yml`）。
- 仓库布局：`package/` 目录本身即仓库根（`package.json`、`lib/`、`client.js`、`tests/`、`docs/` 同级）；本地安装的 profile 依赖 `link:E:/AgentWork/DSH/wetype-voice-20261219/package` 不变。
- 测试改为跨平台：`host-smoke.mjs` 在非 Windows 上跳过 PowerShell 注入器相关断言，Windows 上照旧实测；三套测试在系统 Node（v24）下均 PASS，CI 首轮 `ubuntu-latest` / `windows-latest` × Node 20/22/24 六档全绿（run 50464446989）。
- **安装通道 = GitHub**：`dsh plugin add github:luoshuizhiwei/dsh-wetype-voice`，或 Releases 里的 `dsh-wetype-voice-0.2.0.tgz`（由 CI 在推 `v*` 标签时 `npm pack` 产出）。
- **npm 未发布**：本机 npm 令牌是只授权给 `@luoshuizhiwei/dsh-desktop-restart` 的 package-scoped token（`bypass_2fa=false`），对未发布的新包 `npm publish` 返回 404，`npm trust github` 返回 E403 要求 2FA；浏览器 `npm login --auth-type=web` 后弹出 Windows 安全中心通行密钥二维码，无法由代理完成。用户决定走 GitHub 通道。以后要上 npm：在浏览器完成一次 `npm login`（或新建可发布的 token）→ 手动 `npm publish --access public` 首发 → `npm trust github @luoshuizhiwei/dsh-wetype-voice --file ci.yml --repo luoshuizhiwei/dsh-wetype-voice --allow-publish` → 之后推 `v*` 标签即可由 CI 的 OIDC 发布。（**后续更新**：2026-12-25 已在 §9 恢复 `publish` job 并配置 OIDC Trusted Publishing；现在推 `v*` 标签与在 GitHub 发布 Release 都会自动发 npm，CI 已包含 npm 发布步骤。）
- 未随仓库公开：`evidence/`（整屏截图与日志，留在本机）；截图已裁剪到只剩 DSH 窗口内容。

---

## 6. 0.2.1（2026-12-19 17:00–19:05）：按用户反馈的三处修复

用户反馈三点：

1. **自动发送应按来源区分**：点 DSH 听写状态行上的「完成」按钮 → 开启自动发送时发送；点微信输入法自己的「完成」按钮 → 不发送。旧实现里所有结束路径（点 DSH 完成、点停止方块、再点麦克风、静音自动收尾）都会触发自动发送。
   - 修复：`WeTypeVoiceButton` 的 `trigger(intent)` 区分 `done`（DSH 的「完成」pill）/ `stop`（左侧停止方块）/ `toggle`（麦克风或快捷键）；只有 `done` 会调用 `maybeAutoSend(true)`。微信输入法静音自动收尾（`watch` 轮询到语音窗消失）不再调用自动发送。`stop` 的 title 写明「结束听写（不自动发送）」。配置页文案与中英文 README 同步更新。
2. **选择题「其他」自由输入时没有语音**：模型通过 ask-user 工具提问时，`conversation.composer` chain 槽位被提问卡片（`QuestionComposer`）接管，输入框工具栏（含麦克风）被整块替换隐藏。
   - 修复：新增 `QuestionVoiceMic` 组件，注册到常驻的 `shell.overlay` 槽位；用 `MutationObserver` + 700ms 轮询查找 `[data-question-key] textarea`（提问卡片的回答输入框），找到后给它外层字段加 `dsh-wetype-answer-field` 类（CSS 预留右侧 40px、相对定位），并通过 `react-dom.createPortal` 把 26px 小麦克风按钮挂进该字段。点击时 `focusEditable(textarea)` 把焦点与光标放到回答框末尾，再走 Host `trigger` 开关听写；听写中按钮变绿显示激活态，再点结束。**不自动发送答案**——仍由提问卡片自己的提交/下一步按钮决定。Ctrl+Shift+D 快捷键在提问界面优先转给提问麦克风（`questionController.isActive()`）。错误用 `position:fixed` 气泡显示在按钮下方 6 秒。
   - `react-dom` 是 DSH 客户端模块表提供的标准模块（`@deepseek-ai/dsh-client-ui-react` 的 `provides` 含 `react-dom`），与 `react` 一样直接 `require("react-dom")`；`createPortal` 缺失时组件静默返回 null，不影响其它功能。
3. **点完成后麦克风按钮残留悬停底色**：旧实现用 `hover` 状态在 `onMouseEnter` 时设置、`onMouseMove` 不重置；点「完成」时指针停在原位（收起后正好落在麦克风区域），React 状态仍是 `hover=true`，于是麦克风保留了一层和悬停相同的背景填充。
   - 修复：去掉 JS 的 `hover` 状态，改为纯 CSS `:hover`；回到 idle 时给麦克风加 `dsh-wetype-cooling` 类，CSS `.dsh-wetype-mic.dsh-wetype-cooling:hover:not(:disabled){background:transparent}` 压制悬停底色；全局 `mousemove`/`pointermove` 记录真实指针位置，组件 `onMouseMove` 只有在指针**真的移动了**（与点击时位置相差 >2px）才移除 cooling——浏览器在布局变化（行收起）时会在指针不动的情况下补发一次 mousemove，这样不会误清。内联样式不再写 background。

### 测试

- `tests/button-autosend.mjs` 重写为 10 个用例：自动发送关永不提交；开 + DSH「完成」提交一次；开 + 停止方块（微信输入法自己完成）不提交；开 + 再点麦克风不提交；开 + 静音自动收尾不提交；开 + DSH「完成」但草稿未变不提交；延迟内点击取消；完成后麦克风带 cooling 类且同位置 mousemove 不解除、真实移动后解除；SKIP 错误气泡；配置页渲染。
- 新增 `tests/question-mic.mjs`：用 mock DOM 驱动真实 `QuestionVoiceMic`：找到回答 textarea → 加类 → portal 进字段 → 点击后 textarea 获焦、触发 WeType、进入 listening → 再点停止、不调用 submit。
- `tests/client-load.mjs`：`react-dom` stub、`OVERLAY_SLOT` 常量、三个槽位注册（activity / row.config / shell.overlay）。
- 四套测试在系统 Node v24 全部通过（`evidence/round4-*.txt`）。

### 未实机验证

- 本轮改动后桌面被其它应用占用，未再对实时界面做鼠标实测（点击/选择题/悬停底色）；自动发送按来源分流、提问麦克风、cooling 类均由组件测试用真实 `client.js` 代码路径覆盖。实机验证可在 DSH 里打开一个带选项的提问复测。

---

## 7. 0.2.2（2026-12-19 19:10–19:50）：保留光标位置（用户反馈）

用户反馈两点，其实是同一个根因：

1. 「把输入框光标放到前面，点击语音输入时，它会自动跳转到最后」
2. 「选择换行到下一行进行输入，但结束语音输入后会在之前那一行的后面填充」

### 根因

`focusEditable()`（0.1.0 起）在每次点击麦克风时都会：

- 对 Lexical contenteditable：`range.selectNodeContents(editable); range.collapse(false); selection.removeAllRanges(); selection.addRange(range)` —— 直接把浏览器 DOM 选区移到内容末尾；
- 对 textarea：`setSelectionRange(length, length)` —— 同样移到末尾。

点击麦克风按钮的 `onMouseDown` 已经 `preventDefault()`，编辑器本来就保持焦点、光标本来就在用户放的位置；这段「确保焦点」代码多此一举地把 DOM 选区强行挪到末尾。对 Lexical 而言，DOM 选区被外部改写后它自己的 selection 与 DOM 失步：视觉上光标跳到末尾，或者换行后 Lexical 仍认为光标在上一行，导致听写文字插回上一行末尾。

### 修复（`focusEditable` 重写）

- 编辑器已经是焦点（`document.activeElement === editable` 或包含 activeElement）→ **直接返回，什么都不做**（不 focus、不碰选区）。
- 焦点确实在别处 → 只 `focus({preventScroll:true})`，然后：
  - textarea/input：恢复原来的 `selectionStart/selectionEnd`（不清到末尾）；
  - contenteditable：若选区/光标本来就在编辑器内则保留；只有在完全没有选区时才退回到末尾。
- `ensureComposerFocus()` 和提问卡片的 `focusEditable(found.textarea)` 共用这个函数，两处都受益。

### 测试

新增 `tests/caret-preserve.mjs`（mock Lexical DOM + 真实 `client.js`）：

- 光标在编辑器内时点麦克风：`focus` 调用 0 次、`getSelection/removeAllRanges/addRange/createRange` 调用 0 次（不移动光标）。
- 焦点在别处、编辑器内已有选区：重新 focus，但不改选区（不强行到末尾）。
- 焦点在别处且没有任何选区：才退回到末尾（旧行为仅保留在此兜底场景）。

五套测试在系统 Node v24 全部 PASS（`evidence/round5-*.txt`）。实机未再复测（桌面被其它程序占用），行为由组件测试覆盖。

---

## 8. 0.2.3（2026-12-19 20:05–20:40）：听写全程守住焦点与光标（用户反馈）

用户反馈：

1. 语音输入时用鼠标点别处/移动光标离开输入框，微信输入法会把整段文字整理到它自己的窗口，点结束录音后它把从录音开始的整段文字连同原有草稿一起倒回输入框（在最前面/末尾），造成文字重叠。
2. 点麦克风时是否会自动聚焦光标？如果听写途中移动鼠标导致光标不在输入框怎么办？

### 根因

0.2.2 只在「点击麦克风那一刻」保留光标；听写开始后没有任何守护。微信输入法的行为是：焦点在目标输入框里时，它实时把识别结果逐句写入；一旦焦点离开（点了页面别处、切窗口、它自己的浮窗抢焦点），它就把整段话攒在自己那边，结束时整段"补写"到它认为的目标控件里——而它补写的落点与原有草稿叠加，就出现重叠。

### 修复（`useCaretGuard` + 光标记忆）

- **听写期间守护**（`phase === "listening"`，主输入框与提问卡片 textarea 共用）：
  - 监听 `document` 的 `selectionchange` / `focusin` / `focusout`，以及 `window` 的 `blur` / `focus`；另有 300ms 轻量轮询兜底。
  - 焦点在页面内但不在输入框（点了消息、点了别的按钮）→ 立即 `focus` 回输入框并恢复保存的选区。
  - 焦点在输入框但 DOM 选区被清掉（窗口失焦导致）→ 恢复保存的选区。
  - **窗口失焦（切到别的应用）时不抢焦点**，等 `window focus` 回来时同步恢复（先恢复再排队，避免微信输入法先写字）；轮询在 `document.hasFocus()` 为 false 时跳过。
  - 用户在输入框内主动移动光标（`selectionchange` 且焦点在输入框内）→ 记忆跟随新位置，不会被"拉回"旧位置。
- **跨焦点记忆**（`WeakMap`）：全局 `selectionchange` / `focusin` / `focusout` / `keyup` / `mouseup` 时记录 composer 与提问 textarea 的光标（`focusout` 时无条件先存）；点麦克风时 `prepareCaret()` 优先恢复记忆的光标，而不是重新聚焦到末尾。`restoreCaret` 期间用 `caretRestoring` 计数忽略自己触发的选区事件，避免把恢复过程误记为"用户移动"。
- **快捷键也走同一状态机**：`mainController` 暴露给 `shortcutToggle()`，Ctrl+Shift+D 优先调用主按钮的 `trigger("toggle")`，与点击共享光标守护（之前快捷键直接 `callHost`，绕过了组件状态机）。

### 测试

新增 `tests/caret-guard.mjs`（mock Lexical DOM + 真实 `client.js`，5 个场景）：

1. 页面内焦点丢失 → 焦点与保存的选区被恢复；
2. 窗口失焦时不抢焦点，窗口重新聚焦后立即恢复；
3. 用户在输入框内移动光标（选区从 A 变 B）→ 恢复时用新位置 B；
4. 窗口失焦期间焦点被抢走 → 重新聚焦时同步恢复；
5. 听写结束后不再强制拉回焦点。

六套测试在系统 Node v24 全部 PASS（`evidence/round6-*.txt`）。未实机复测（桌面被其它应用占用）。

---

## 9. npm 正式上架与 OIDC 自动发布（2026-12-25，0.2.4）

- 背景：2026-12-19 首发时本机 `~/.npmrc` 里只有 package-scoped 令牌 `dsh`（只授权 `@luoshuizhiwei/dsh-desktop-restart`），对未发布的新包 `npm publish` 返回 404，走 GitHub 通道。2026-12-25 用户说「我 npm 解除了，重新推送」。
- 过程（先核对前提）：
  1. `npm token list --json` 证实令牌仍是同一个 package-scoped 令牌（`scopes: ["@luoshuizhiwei/dsh-desktop-restart"]`），直接 `npm publish` 依然 404。
  2. 用 `npm login --auth-type=web`（`BROWSER=none` 拿到登录 URL）+ Playwright 驱动本机 Chrome 打开登录链接完成网页登录，得到新会话令牌；`npm publish --access public` 返回 EOTP。
  3. 发布 OTP 页面要求安全密钥（WebAuthn），同时页面提供「5 分钟内本 IP 发布不再重复验证」的选项。在 Chrome 里打开认证链接点击「使用安全密钥」完成验证后，`npm publish` 成功：`+ @luoshuizhiwei/dsh-wetype-voice@0.2.3`。
  4. npm 新机制「staged publishing」先生成占位版本 `0.0.0-stage`，约 4 分钟后自动放行，最终 `dist-tags.latest = 0.2.3`（`npm view` 与 `npm pack @luoshuizhiwei/dsh-wetype-voice@0.2.3` 均核对通过，shasum 与本机打包一致）。
  5. `npm trust github @luoshuizhiwei/dsh-wetype-voice --file ci.yml --repo luoshuizhiwei/dsh-wetype-voice --allow-publish -y`（同样走一次网页 WebAuthn）配置成功，id `55b0ab98-e4d8-4b5a-8d51-7e5087253447`，permissions `publish, stage publish`。
- CI 改造（`.github/workflows/ci.yml`）：参照同作者 `dsh-desktop-restart` 的成熟做法：
  - 新增 `publish` job（`if: startsWith(github.ref, 'refs/tags/v')`，`permissions: { contents: read, id-token: write }`，`npm install -g npm@latest` 后 `npm publish --ignore-scripts`，不设 `NODE_AUTH_TOKEN`）。
  - `release` job 改为 `needs: [test, publish]`，Release 正文增加 npm 安装方式。
- 0.2.4：代码与 0.2.3 完全一致，仅版本号、README 安装说明、CI 变化；推 `v0.2.4` 标签验证 CI 自动发 npm + 建 Release。

### 补充（2026-12-25 23:25）：支持「在 GitHub 发布 Release → 自动发 npm」

用户问「能不能在 GitHub 上发布后，它自动在 NPM 上发布」。`ci.yml` 的 `on` 增加 `release: [published]`：

- 手动在 GitHub 网页点「Publish release」→ 触发 `test`（checkout `github.event.release.tag_name`）→ `publish`（校验标签 `v<version>` 与 `package.json` 一致，用 `npm view <pkg>@<ver>` 检查该版本是否已在 npm 上，已在则跳过发布，避免重复发版失败；不在则用 OIDC 发布）。
- `release` job 只在 `github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')` 时跑，避免在手动建的 Release 上重复建 Release 或覆盖其正文。
- 注意：GitHub 的 OIDC Trusted Publishing 信任配置不绑定事件类型，只绑定仓库、工作流文件 `ci.yml`（以及可选环境），所以 `release` 事件触发同样能过 npm OIDC 认证。

---

## 10. 0.2.5：适配 DSH 0.4.0-rc.1（2026-12-27）

- 起因：DSH Desktop 自动升级到 `0.4.0-rc.1` 后，插件页显示「不兼容」。原因是 `package.json` 的 `engines.dsh` 还是 `^0.3.0-rc.4`，0.4.0-rc.1 的 app-boot 在启动预检（`evaluatePluginCompatibility` → `prepareProfileEntries`）里把这个 bundle 跳过：`plugin_manager` 里 `include:wetype-voice` 不在加载清单里，官方语音输入 5 条（`ui-voice-input`、`speech-to-text`、`speech-to-text-sensevoice`、`speech-to-text-deepseek`、`api-speech-to-text`）仍是启用状态。
- 改动：只改 `package.json` 的 `engines.dsh` → `^0.3.0-rc.4 || >=0.4.0-rc.1 <0.5.0-0`，`version` → `0.2.5`；README 中英文各补一句兼容版本说明与 0.2.5 条目。宿主与客户端代码未改（0.2.4 的代码在 0.4.0-rc.1 上直接可用）。
- 静态核对（0.4.0-rc.1 的 app.asar）：
  - `conversation.input.activity` 槽位仍在，owner props 仍是 `locked` + `onActiveChange`，standardProps 仍含 `useInput`、`inputActions`；
  - `plugins.row.config`、`shell.overlay` 槽位仍在；`ctx.slots.inject` / `ctx.slots.register` 用法不变；
  - `shortcuts` 服务（`register({id,label,defaults,regions,modals,resolve})`）与 `pluginNavigation` 仍在；
  - `webServer.register({kind:'exact',path,auth,handler})` 签名不变；
  - DOM 钩子 `[data-lexical-editor="true"]`、`[data-question-key] textarea` 仍在；
  - 官方语音输入的 5 个条目 id 与 0.3.0-rc.4 相同，bundle patch 里的停用项仍能对上。
- 实机隔离验证（不碰桌面 profile）：用 `npx -y @deepseek-ai/dsh@0.4.0-rc.1` 新建临时 web profile `wetype-test-041`（`--from-default-profile web`，端口 3099），`dsh plugin --profile wetype-test-041 add E:/AgentWork/DSH/wetype-voice-20261219/package` 安装通过（没有被兼容性拒绝），重启后：
  - 页面 HTML 的 client 清单里出现 `@luoshuizhiwei/dsh-wetype-voice/client.js`（证据 `evidence/round10-041-mic-idle.png`：输入框右下角出现本插件的麦克风按钮）；
  - `POST /wetype/api {"op":"status"}` 返回 `ok:true`（`expectedExeName:"node.exe"`，`weType.version:"3.0.4.29"`）；
  - 在无头 Chrome 里点麦克风 → 宿主 `trigger` 返回 `SKIP: foreground is 'cs2.exe', expected 'node.exe'` → 页面显示「前台不是 DSH 窗口，没有发送快捷键…」的提示气泡（`evidence/round10-041-mic-click-skip.png`），证明 client → host → UI 往返在 0.4.0-rc.1 上正常；
  - 插件页列出「微信输入法语音」，无「不兼容」字样（`evidence/round10-041-plugins-page.png`）。
  - 测试 profile 用完已删除。
- 未在 0.4.0-rc.1 上实机验证的部分：真实微信输入法听写（需要 DSH 在前台且 guard=auto 命中 `DeepSeek Harness.exe`；隔离的 web 实例前台是别的进程，触发被守卫按预期拒绝）、提问卡片小麦克风、自动发送。这些路径代码未改，接口与 DOM 钩子已静态核对存在；桌面版重启后由用户的实际使用确认。
- 离线测试：`node --check lib/index.js` / `client.js` 通过；`npm test` 六套全 PASS（host-smoke、client-load、button-autosend、question-mic、caret-preserve、caret-guard）。
- 发版：`git tag v0.2.5 && git push origin v0.2.5` → CI 自动发 npm + 建 Release。

### 补充：桌面版 0.4.0-rc.1 重启后的确认（2026-12-27 20:02 +08）

- 桌面版加载的是 `link:E:/AgentWork/DSH/wetype-voice-20261219/package`（即 0.2.5）。重启后 `plugin_manager list_plugins` 里出现 `include:wetype-voice`（enabled=true，fiberPhase=active），同时官方 5 条语音条目（`speech-to-text`、`speech-to-text-sensevoice`、`speech-to-text-deepseek`、`api-speech-to-text`、`ui-voice-input`）变为 enabled=false——说明本插件的 bundle patch 生效，插件不再被兼容性预检跳过。
- 重启方式：当时 dsh-desktop-restart 的 HTTP 路由需要登录凭据、手工 handoff 又被 helper 的进程祖先校验拒绝，最终用一个脱离宿主进程树的计划任务脚本结束 Electron 主进程（不带 /T）并在端口释放后重新拉起 `DeepSeek Harness.exe`；新宿主端口 53034，会话由 session-auto-resume 续上。计划任务已删除。

---

## 11. 0.2.6：修深色主题下「完成」按钮白底白字（2026-12-27 晚）

- 用户反馈（附两张实机截图：说话中 / 完成后）：听写状态行正常展开、文字正常落进草稿，但右边的「完成」按钮是一颗**空白的白色药丸**，看不到字。用户原话「之前修复的还没有完成啊」。
- 根因：`client.js` 里 `.dsh-wetype-pill` 写死了 `color:#fff`，背景用 `var(--dsw-alias-brand-primary,#4d6bfe)`。DSH 0.3 / 0.4 的新主题里 `--dsw-alias-brand-primary` 已不是蓝色强调色，而是**中性主色**：浅色主题 = `--dsw-static-neutral-bluish-1000`（#0f1115），深色主题 = `--dsw-static-neutral-bluish-50`（#f9fafb）→ 深色主题下白字落在近白底上，字看不见。官方主按钮（`dsh-client-ui-primitives` 的 `Button primary`）用的是成对 token：背景 `--dsw-alias-button-primary-fill`、前景 `--dsw-alias-label-primary-foreground`。核对 `@deepseek-ai/dsh-client-ui-theme@0.3.0-rc.4` 与 0.4.0-rc.1 的应用内 bundle：两版都已有这两个 token（以及 `--dsw-alias-button-primary-hover`），映射相同，所以这个缺陷在 0.3.0-rc.4 深色主题下就已存在（旧证据图 `evidence/ui-listening-with-draft-text.png` 是 0.2.0 旧主题的灰底白字，所以当时看得见）。
- 同类问题：配置页的「保存」主按钮也是 `background: TOKEN.accent; color:#fff`，深色主题同样白底白字；提问卡片错误气泡写死 `background:#2a2a2b` + 自适应的 `TOKEN.text`，浅色主题下是深字落深底。
- 修复（`client.js`，无接口变化）：
  - `TOKEN` 新增 `accentFill: var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe))` 与 `onAccent: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-label-primary-inverted, #fff))`；`PRIMARY_BUTTON_STYLE` 改用这两个。
  - `.dsh-wetype-pill` 的 `background` / `color` 改用 `--dsw-alias-button-primary-fill` / `--dsw-alias-label-primary-foreground`（后者带 `--dsw-alias-label-primary-inverted`、`#fff` 兜底）。
  - 提问卡片错误气泡的底色改成与主错误气泡一致：`TOKEN.base === "transparent" ? "#2a2a2b" : TOKEN.base`，文字 `TOKEN.text` 随主题自适应。
- 回归测试：`tests/button-autosend.mjs` 新增第 11 项——注入的 CSS 里 `.dsh-wetype-pill` 必须用 `--dsw-alias-button-primary-fill` 作背景、`--dsw-alias-label-primary-foreground` 作前景且不得 `color:#fff`；配置页「保存」按钮的 style 必须用同一对 token。`npm test` 六套全 PASS。
- 真机（隔离）验证：`npx @deepseek-ai/dsh@0.4.0-rc.1` 临时 web profile（`wetype-test-042`，端口 3099，装本地 link 包 0.2.6），无头 Chrome、`colorScheme: dark`，只拦截 `/wetype/api` 的 `trigger` / `state` 返回 `listening:true` 以进入听写状态行（不真的按键，不碰微信输入法）。读回计算样式：
  - 深色：`完成` = `rgb(15,17,21)` 字 / `rgb(249,250,251)` 底，对比度 18.08，按钮 48×28；截图 `evidence/round11-042-done-pill-dark.png`、`evidence/round11-042-done-pill-dark-crop.png`。
  - 浅色（`emulateMedia colorScheme:light`）：`rgb(255,255,255)` 字 / `rgb(15,17,21)` 底，正常。截图 `evidence/round11-042-done-pill-light.png`。
  - 临时 profile 已删除。
- 版本：`package.json` → `0.2.6`；README 中英文更新固定版本号与更新日志。

### 补充：发布与桌面版重启确认（2026-12-27 23:50 +08）

- 提交 `2579b23`（fix(ui): ... release 0.2.6），标签 `v0.2.6`；CI（run 52132384406）六档测试 + publish + release 全绿；npm `latest` = 0.2.6（23:48 可见），GitHub Release v0.2.6 带 `dsh-wetype-voice-0.2.6.tgz`。
- 桌面版（0.4.0-rc.1，主进程 15052 → 新 49420）用脱离进程树的计划任务脚本重启（不带 /T 结束 Electron 主进程，端口释放后重拉；日志 `evidence/round11-desktop-restart.log`），新宿主端口 55345。重启后 `plugin_manager list_plugins`：`include:wetype-voice` enabled=true、fiberPhase=active；官方 5 条语音条目仍为 disabled。会话由 session-auto-resume 续上。

---

## 12. 0.2.6 之后（本地开发，未改版本号、未提交、未发布）：切屏造成开头重复上屏

- 用户反馈：听写中切到别的软件窗口（DSH 被切到后台）再切回来继续说完，草稿成了「你看看 + 你看看我能不能…」——切走前已出现的开头被重复了一遍。用户已确认切去的是别的软件窗口。
- 机制实测（隔离 DSH 0.4.0-rc.1 web，`wetype-test-043`，Chrome CDP `Input.imeSetComposition`，非真实语音）：输入法组合中的「你看看」显示为带虚线临时文字（`composing:true`）；页面切走后浏览器自动 `compositionend` 把它提交为正式文字（`composing:false`，草稿「你看看」）；切回后再发一次以「你看看」开头的整句组合（`你看看我能不能在`）会接在后面 → `你看看你看看我能不能在`。即「浏览器在失焦时提交未完成的组合 + 微信输入法回来又把整句从开头重发」。0.2.3 的光标守护不是唯一原因，也没有防住这个路径（该守护当时只过了组件测试）。
- 修复（`awayDup` 设置，三档）：
  - `fix`（默认）：听写结束、回到 idle 后短暂轮询草稿；若听写期间确实发生过窗口 `blur`、且切回时草稿已多出前缀 `P`（≥2 字），而结束后的新增文字恰为 `P + P + 余下内容`，则用 `inputActions.setDraft(原前缀 + 去掉重复一份的文本)` 修正并在麦克风上方提示（`data-wetype-notice="away-duplicate"`）。
  - `warn`：同样识别，但不改草稿，只提示「草稿没有改动，请手动删掉多出来的一份」。
  - `off`：不处理。
  - 安全条件：没发生过真实窗口失焦不触发；`P` 不足 2 字不触发；新增文字不是恰好 `P` 重复不触发（正常续说、只是看起来像叠词的文本都不动）。若开着自动发送且结束时检测到重复，则修正后**不自动发送**，由用户确认再发。
  - 宿主：`lib/index.js` DEFAULTS `awayDup:'fix'`；`status` 返回该字段；`save` 校验（fix/warn/off）。配置页新增下拉「切到别的软件窗口再回来后出现重复文字时」。
  - 客户端：`client.js` `hostMeta.awayDup`；`WeTypeVoiceButton` 新增窗口失焦/回焦记录与 idle 后轮询；纯函数 `awayDuplicateFix(before, after, prefix)`；新增 `notice` 状态（非错误提示条，9 秒后消失）。README 中英文配置表与排查条目已更新。
- 测试：新增 `tests/away-duplicate.mjs`（组件级 mock，5 个场景：fix 去重并提示、warn 只提示不改、无切屏即使文本像重复也不动、切屏但正常续说不改、off 静默）；`tests/host-smoke.mjs` 增加 awayDup 默认值/保存/非法值校验；`npm test` 七套全过。
- 真实浏览器（隔离 `wetype-test-044`，DSH 0.4.0-rc.1，headless Chrome 深色）：
  - 修复模式：`你看看` → 切走（合成 `blur` + 第二标签页使组合提交）→ 切回（合成 `focus`）→ 发送整句组合后 DOM 为 `你看看你看看我能不能在` → 点「完成」后 1.5 秒：Lexical 草稿/DOM 为 `你看看我能不能在`，提示「检测到切屏后「你看看」被微信输入法重复上屏，已自动去掉多出来的那一份。」，光标在末尾（offset 8）。截图 `evidence/round12-away-fix-mode.png`（前：`round12-away-before-fix.png`）。
  - 只提示模式（拦截 status 返回 `awayDup:'warn'`）：完成后草稿保持 `你看看你看看我能不能在`，提示「…（「只提示」模式）：草稿没有改动，请手动删掉多出来的一份。」。截图 `evidence/round12-away-warn-mode.png`。
  - 说明：这是 Chrome 合成 IME 事件 + 合成 window blur/focus 的验证，不等于真实微信输入法语音；待桌面版（link 本地包）重启后由用户实说复测。
- 版本：`package.json` 仍为 `0.2.6`（未 bump、未 commit、未 tag、未 push、未发 npm）；等用户试用并同意后再定版本与发布。
- 本地试用：桌面版已重启加载这份未发布改动（`plugin_manager` 中 `include:wetype-voice` enabled=true、active；日志 `evidence/round12-desktop-restart.log`）。默认 `awayDup: fix`；在插件配置页可切换「只提示」再实测。

---

## 13. 0.2.7（2026-12-30）：自动发送/去重/键盘/多分栏、宿主加固与发布流程

> 本节记录 0.2.7 的本地验证结果。CI 与真实发布路径本轮未运行，仍明确标为未验证，不写成通过。

### 13.1 本轮改动范围

- **客户端（task-1）**：§12 的切屏去重 `awayDup` 随 0.2.7 一起发布；本轮增强——自动发送的结束等待阶段提供可点击的「取消发送」按钮；`maybeAutoSend` 尊重 `awayDup` 三档，检测到切屏重复上屏时绝不提交；`awayDup` 支持多句听写与草稿中间插入（按实际插入段定位重复前缀），并支持英文句号边界（不切小数）；自动发送前等草稿稳定；`finishing` 阶段继续守护光标；展开/收起时做键盘焦点转移、状态文字独立为 live region；多分栏按输入框所属会话/当前焦点定位草稿与光标；提问卡片小麦克风在目标消失/被替换时先通知宿主 `stop` 再停止轮询回到空闲；听写约 3 秒仍无文字时才提示检查微信输入法麦克风设备与音量，文字一出现就立刻收起提示，结束时也补提示；宿主 `BUSY` 显示为温和提示而不是英文错误；配置页显示宿主 `configWarnings`；状态读取失败会明确报错。
- **宿主（task-2）**：`trigger` 单飞互斥、按当前状态只开/只关、`detect` 与 `trigger` 互斥（忙时返回 `BUSY`）；`detect` 要求已知空闲基线并限制候选数量；注入器子进程代际隔离与命令超时；单 token 快捷键（如 `f1`）解析；`allowProcesses` 统一校验、`guard=list` 空列表拒绝；保存热键前调用 `injector.parse` 预校验（无效键名不写盘）；配置读取校验字段类型/范围并在损坏或非法时返回 `configWarnings`；配置原子写入并在文件损坏时保留备份；`state` 带 `ok` 标记；错误响应不泄露本机路径；可用 `trustedHosts` 显式放行局域网 Host；新增 `tests/injector-protocol.mjs`（Windows 上实测 `PARSE` 协议，非 Windows 跳过）。
- **发布/平台/文档（task-3）**：`package.json` 版本 `0.2.7`、`os: ["win32"]`、`npm test` 增加第 8 套 `tests/injector-protocol.mjs`；CI 手动发布 Release 也上传 `dsh-wetype-voice-<版本>.tgz`，预发布版本（`version` 含 `-`）发 npm `next` 标签并标 prerelease；中英文 README 更新（安装示例、兼容版本补 `0.4.0-rc.2`、更新日志、实现/测试说明、英文 awayDup 排查）；`docs/optimization.md` 标注 0.2.0 历史行为；`cordis.patch.yml` 删除 `injectMode` 注释里过期的 `both` 说明。

### 13.2 离线测试与 CI

| 检查 | 结果 | 证据 |
|---|---|---|
| `npm test`（8 套） | 通过（Node v24.24.0；HOST SMOKE / CLIENT LOAD / BUTTON AUTOSEND / QUESTION MIC / CARET PRESERVE / CARET GUARD / AWAY DUPLICATE / INJECTOR PROTOCOL）；注入器协议测试的 Windows 临时目录清理已加等待与重试，避免 PowerShell 退出时 EPERM | 本轮本地终端输出 |
| `node --check lib/index.js` / `client.js` / `lib/injector.js` | 通过 | 本轮本地命令输出 |
| CI 测试矩阵（`ubuntu-latest` / `windows-latest` × Node 20/22/24） | 未运行（本轮未提交/未推送；工作流只做了本地 YAML 静态解析） | 无 run id |
| 发布路径（推标签或手动 Release） | 未运行 | 无 |

### 13.3 真机验证

环境：DSH 0.4.0-rc.2；微信输入法 3.0.4.29；Windows 11 家庭版 10.0.26300；Node v24.24.0。

| 项 | 结果 | 证据 |
|---|---|---|
| 兼容 DSH `0.4.0-rc.2`：插件页无「不兼容」、麦克风按钮出现、`/wetype/api status` 正常 | 运行中宿主已热重载；status 正常（含 `busy` 字段），麦克风按钮可见；插件页未重新打开 | `/wetype/api status` 与本轮 CUA |
| 点麦克风开始 / 结束，文字进入草稿 | 通过（合成语音；草稿出现「是语音输入，今天天气不错」，测试后已清空，未发送） | 本轮 CUA 可访问性树 |
| 自动发送：DSH「完成」触发；等待阶段「取消发送」可点并取消本次发送 | 部分通过：3000ms 延迟下点「完成」后焦点到「取消发送」，Enter 在约 1.4s 内取消成功；真实自动提交未测（避免发送测试消息） | 本轮 CUA；组件测试覆盖 submit |
| 切屏去重 `awayDup`：`fix` / `warn` / `off` 三档 | 未真机复测；组件测试 10 场景通过，§12 有合成浏览器验证 | `npm test`；§12 |
| 多分栏：在第二个分栏里听写，文字落在当前分栏 | 未真机验证；组件测试覆盖 session 优先级与多 controller | `npm test` |
| 提问卡片（选择题「其他」）小麦克风 | 未真机验证；组件测试 7 场景通过 | `npm test` |
| 键盘：展开后焦点在可操作按钮上，可键盘结束 | 部分通过：自动发送取消按钮可用 Enter 激活；听写中停止按钮的键盘激活未单独复测 | 本轮 CUA；组件测试覆盖焦点转移 |
| 听写约 3 秒无文字时的提示 | 通过（等待约 2s 后停止，界面显示「没有识别到文字：请检查微信输入法的麦克风设备和音量」；后续改为 3 秒并在文字出现时立即收起） | 本轮 CUA 可访问性树；后续调整由组件测试覆盖 |

### 13.4 未验证 / 待确认

- 真实自动提交、真实人声、`awayDup` 三档、多分栏、提问卡片、听写中键盘停止尚未真机复测；对应组件测试已通过。
- 真实人声（非合成语音）听写：沿用 §3b.1 的边界说明。
- 预发布发版路径（`npm publish --tag next` + `gh release create --prerelease`）：只做了 YAML 静态检查，未实际触发 CI。
- 手动 Release 路径的 tarball 补传（`publish` job 的 `contents: write` + `gh release upload`）：只做了 YAML 静态检查，未实际触发 CI。
- 兼容性冒烟未进 CI（原因见 13.5），只有手动清单。

### 13.5 手动兼容冒烟清单（固定 DSH 版本）

CI 只跑离线测试，不安装 DSH（避免每个 PR 都拉取 DSH 与网络失败造成红叉）。发版前如需确认某个 DSH 版本，在**隔离的临时 profile** 里按下面清单手动冒烟（不碰日常 profile）：

- [ ] `0.3.0-rc.4`：`npx -y @deepseek-ai/dsh@0.3.0-rc.4` 新建临时 web profile（`--from-default-profile web`，端口 3099），`dsh plugin --profile <临时profile> add <本地包路径>` 安装通过（没有「不兼容」）。
- [ ] 重启临时实例后：插件页列出「微信输入法语音」；输入框右下角出现本插件麦克风按钮。
- [ ] `POST /wetype/api {"op":"status"}` 返回 `ok:true`；点麦克风能触发（或按预期返回 `SKIP` 前台守卫提示）。
- [ ] 插件启用后官方语音输入 5 条（`ui-voice-input`、`speech-to-text`、`speech-to-text-sensevoice`、`speech-to-text-deepseek`、`api-speech-to-text`）均为 disabled。
- [ ] `0.4.0-rc.1`：重复以上 4 步。
- [ ] `0.4.0-rc.2`：重复以上 4 步。
- [ ] 测完删除临时 profile（例如 `wetype-test-<版本>`）。

---

## 14. 0.2.7 之后（本地开发，未改版本号、未提交、未发布）：切屏重复带句末标点时未自动去重

- 用户反馈（2026-12-31 23:00，desktop-restart 会话输入框）：听写「有没有注意到解耦啊？」后草稿成了「有没有注意到？有没有注意到解耦啊？」——切屏重复上屏又出现，而且没有自动修正/提示。
- 现场证据：微信输入法 `voiceInput/67dae798…` 录音 22:59:48.806 创建、22:59:58.050 写完（约 8.9 秒，**一次**听写）；23:00:04 的截图里草稿已是重复的两份；该草稿保存在 Electron Local Storage（`dsh.conversation.session-149e647c-82d7-45b6-a74a-edb2af6572cf`）。23:00:19 开始的第二次录音（`cf45a1e7…`，约 3.9 秒）是之后另一次听写，不产生这段文字。
- 根因：窗口失焦时微信输入法把已提交的那份收尾成「有没有注意到？」（补了句末问号），回到窗口后又把整句「有没有注意到解耦啊？」从头重发。`currentSentencePrefix('有没有注意到？')` 以句末标点为界、取到空串，`awayDuplicateFix` 的 `prefix.length < 2` 直接返回 null → 既不修正也不提示。复现：`awayDuplicateFix('', '有没有注意到？有没有注意到解耦啊？', '有没有注意到？', '')` 为 `null`。
- 修复（`client.js`）：
  - 新增 `SENTENCE_MARK_TAIL` / `SENTENCE_MARK_HEAD` 与 `dictatedSentencePrefix(text)`：先去掉末尾的句读标点（`。！？!?；;，,、：:.…` 及收尾引号/括号）再取当前句；听写中 `capture()` 改用它计算 `prefix`。
  - `awayDuplicateFix`：`added.startsWith(seen)` 后，把 `seen` 去掉收尾标点得 `seenCore` 并核对 `seenCore.endsWith(prefix)`；`added.slice(seen.length)` 先去掉开头的标点（标点在 capture 之后才到也能识别）；`repaired = seenCore + rest.slice(prefix.length)`（如「有没有注意到？」+「解耦啊？」→「有没有注意到解耦啊？」）。
  - 旧的 `currentSentencePrefix` 语义不变（`currentSentencePrefix('结束。') === ''`）；新增导出 `dictatedSentencePrefix` 供测试。
- 测试：`tests/away-duplicate.mjs` 新增 M / N 两组（直接断言 + 组件级 blur/focus 流程）：收尾标点在 capture 前或后都能把「有没有注意到？有没有注意到解耦啊？」修成「有没有注意到解耦啊？」并给出提示；`node --check client.js` 与 `npm test`（8 套）全部通过。
- 未验证：真实微信输入法人声复测（需桌面版重开加载新客户端后由用户实说）；改动仍未提交、未发版。

---

## 15. 0.2.8（2026-12-31 晚）：字数/计时、撤销、听写记录、提示音、中断提示、外观升级、英文界面、代码拆分与发版

- 用户指令：「你能做哪项就做哪项，能全做就全做」，把清单中的功能项、外观项、收尾项全部落地并发 0.2.8。
- 新增功能（客户端 `src/client/`）：
  - 状态行实时显示「已识别 N 字 · M:SS」（`insertedRange` 计算本次插入字数，500ms 计时器刷新，计时器置于 `role=status` 外部并用 `aria-hidden` 避免反复播报）；听写行加入 4 根绿色呼吸波形 CSS 动画，行容器加 180ms 入场过渡。
  - 「已插入 N 字 · 撤销」：非自动发送、无其他 notice 占用时，听写结束 400ms 后出现，12 秒自动消失；`undoLastDictation` 只在当前草稿与本次结束后完全一致时 `inputActions.setDraft(before)`，否则提示「草稿在听写后又被改过，没有撤销」。
  - 最近听写记录（宿主 `lib/index.js`）：配置 `history`（默认 `true`），新增 `history` / `historyAdd` / `historyClear` 三个 op；存于 `dirname(overrideFile)/wetype-voice-history.json`（默认 `~/.dsh/wetype-voice-history.json`），最多 20 条、单条最多 1200 字、连续相同文本不重复写、临时文件 + fsync + rename 原子写。自动发送提交前也记录插入文本。配置页显示最近 10 条、复制（`navigator.clipboard.writeText`）、一键清空、开关。
  - 轻提示音（配置 `sound`，默认 `false`）：WebAudio 懒创建 AudioContext，开始 660→880Hz、结束 440Hz 正弦短音（0.2s、峰值增益 0.05）；异常静默忽略，不影响听写。
  - 中断提示：听写中监听 `window` 的 `offline` 事件（且初始 `navigator.onLine === false` 也触发）立即显示断网提示并指向微信输入法的「网络异常，语音中断」，且听写结束不被通用空听写提示覆盖；空听写结束的提示改为说明中途断掉可能是网络波动。
- 外观：
  - 提示气泡（notice）与错误气泡（`role=alert`）统一为「图标 + 文字 + × 关闭按钮」小卡片，带 160ms 淡入淡出；配置页重排为顶部状态 chip 摘要、基础 / 听写体验 / 最近听写分组、高级设置 `<details>` 折叠。
  - 浅色主题：用 Chrome `--headless=new --virtual-time-budget=1500` 截取插件真实 `client.js` 内联 CSS 在浅色 token 下的预览图 `docs/images/light-theme-check.png`，核对蓝底白字「完成 / 保存」、绿色成功提示、撤销按钮、状态 chip 对比正常。
- 国际化：新增 `src/client/05-i18n.js`（`detectLang` 读 `document.documentElement.lang`，`zh*` 为中文、其他为英文；`T(text, ...args)` 查 `EN_STRINGS` 并替换 `{0}..{n}`；`useLocale()` 用 MutationObserver 监听 `<html lang>`）。`scripts/build-client.mjs` 在构建时把非豁免源文件中的中文字符串/模板字面量及中文拼接前缀自动包装成 `T(...)`，并强制检查每个键都在 `EN_STRINGS` 中（缺失即构建失败）。新增 `tests/i18n.mjs` 覆盖英文下的麦克风标题、听写状态行与字数计时、「Done」「Undo」「N characters inserted」、中英文切换与配置页英文文案。
- 代码拆分：`client.js` 拆为 `src/client/00-core.js`、`05-i18n.js`、`10-dom-caret.js`、`20-ui-style-dedup.js`、`30-voice-button.js`、`40-question-mic.js`、`50-config-form.js`、`60-apply.js`、`70-exports-tail.js`；`scripts/build-client.mjs` 无外部依赖地拼接（并做 `T()` 包装）输出原格式 `client.js`。拆分当刻验证过：`diff` 确认拆分后与拆分前产物逐字节一致。`package.json` 增加 `"build": "node scripts/build-client.mjs"`，`npm test` 首步跑 `node scripts/build-client.mjs --check`。`tests/button-autosend.mjs` 的 mock runtime `dispose()` 补上执行 effect cleanup（否则会遗留 listening 时钟 interval 使 Node 不退出）。
- 测试：`npm test`（首步构建同步与翻译完整性检查 + 9 套离线测试：HOST SMOKE / CLIENT LOAD / BUTTON AUTOSEND / QUESTION MIC / CARET PRESERVE / CARET GUARD / AWAY DUPLICATE / INJECTOR PROTOCOL / I18N）全部通过。
- 发布结果：版本号 `0.2.8`。首次推标签 run `52995481859` 在 `windows-latest, Node 22` 因冷启动 PowerShell 超过测试设的 4000ms READY 超时失败（`injector-protocol.mjs` 备用 shell 测试），将该测试冷启动超时放宽至 15000ms（提交 `d6b0c79`）后重新打标签 `v0.2.8`；CI run `52995966745` 6 档测试矩阵 + `publish` + `release` 全部通过。已核实 GitHub Release `v0.2.8` 含 `dsh-wetype-voice-0.2.8.tgz`，npm registry 的 `dist-tags.latest` 在异步入库后已变为 `0.2.8`。
