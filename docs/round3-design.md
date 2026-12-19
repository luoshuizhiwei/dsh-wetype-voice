# 第三轮设计：继续完善 wetype-voice

日期：2026-12-19（Asia/Hong_Kong）。起点：插件 0.1.0 已装且 active，`lctrl+f1` / scan / auto 工作正常，DSH 0.3.0-rc.4，微信输入法 3.0.4.27。

## 本轮目标（按优先级）

1. **升级/换绑提示**：微信输入法自动升级（本会话已见 3.0.4.16→3.0.4.27）或用户改了语音快捷键后，插件不应静默失效。→ 记录「上次验证可用的微信输入法版本 + 绑定快捷键」到 override 文件；检测到版本变化时在按钮 title / 配置页顶部提示「微信输入法已从 X 升级到 Y，若点麦克风没反应请核对/自动探测」；探测成功或用户保存时更新记录。
2. **右键麦克风打开配置**：`contextmenu` 时调用 `pluginNavigation.openBundle('@luoshuizhiwei/dsh-wetype-voice')`（官方 plugin manager 提供的 client 服务，存在才调用；拿不到就忽略）。参考 pandaman0759。
3. **全局快捷键（唤起听写）**：用官方 `shortcuts` 服务（`ctx.get('shortcuts')`，可选）注册 `wetype-voice.dictate`，默认 `Ctrl+Shift+D`（已核对：DSH 默认键位只有 Ctrl+B、Ctrl+Alt+B、Ctrl+,、Ctrl+Alt+,、Ctrl+Shift+2、Ctrl+/ 等，无冲突）。resolve 时若前台是 DSH 且未在听 → handled + run 触发 Host trigger；若已在听 → run 触发结束（开关式）。服务缺失或默认键冲突则静默跳过（与重启插件同款容错）。
4. **自动发送开关（默认关）**：设置 `autoSend: false` 默认关；打开后，插件在「听写结束」时读取 DSH 草稿相对开始时的变化，若出现新文字且草稿不为空，短暂延迟（默认 600ms，可配 0–3000）后调用 `inputActions.submit()` 发送。安全：仅当按钮组件能拿到 `inputActions`（标准 props 传入；若 undefined 则不发送并提示）；语音窗口自己静默收尾时同样生效；用户中途手动改动草稿则只做检测不强制发送？简化：记录开始前草稿文本，结束时若当前草稿 != 开始前草稿 → 视为有新内容；发送前 600ms 内若用户再次点麦克风则取消。默认关，避免误发。
5. **自动探测增强**：`detect` 增加候选（如 `lctrl+f1` 已首位、`ctrl+win`、`ralt+space`… 保持）；检测到 `weType.version` 变化时先提示，不自动乱试。
6. **错误提示 toast**：在按钮附近/上方用绝对定位小气泡显示 3 秒错误信息（参考官方 Toast）。轻量，避免只能靠 title。
7. **测试**：host-smoke 增加 `meta`/`settings`（autoSend/autoSendDelayMs）、版本变化标记、`shortcuts` 注册（client VM 里 mock）；README/优化文档更新；实机验证右键与快捷键（能自动化的部分）。

## Host 变更（lib/index.js）

- DEFAULTS 增加 `autoSend: false`、`autoSendDelayMs: 600`。
- `settings()` 读取 override 的 `autoSend`（boolean）与 `autoSendDelayMs`（number 0–3000）。
- `save` 接受 `autoSend`（boolean）、`autoSendDelayMs`（number 0–3000 整数）。
- state 增加 `verified: { version, hotkey, at }`（持久化在 override 文件的 `verified` 字段，只由 Host 写）：
  - 每次 `trigger` 成功且 `listening` 变为 true → `verified = { version: probeWeType().version, hotkey: active.hotkey, at: ISO }`，写 override（若变化）。
  - `status` 返回 `verified` 与 `versionChanged: verified.version && probeWeType().version !== verified.version`。
- `detect` 成功且 persist 时同时更新 verified。
- `save` 时若 hotkey 被用户改动，清除 versionChanged 提示？不清除；把 verified.hotkey 更新为保存值并保留 version？不：用户手动保存代表确认，可把 verified 更新为 { version: current, hotkey: saved }。
- 路由已匿名+同源；新增字段不改变鉴权。

## Client 变更（client.js）

- 新增模块级 `hostMeta = { autoSend:false, autoSendDelayMs:600, versionChanged:false, verified:null, weType:null }`，`apply()` 时 `callHost({op:'status'})` 填一次（非阻塞）；`refreshMeta()` 供配置页保存后刷新。
- 按钮组件：
  - `onContextMenu`：`event.preventDefault(); const nav = ctx.get('pluginNavigation')` 但 apply 里拿不到 ctx 到组件——把 `pluginNavigation` 通过 `inject` 的 actions 传入或组件 props？slots 注册可加 `inject: () => ({ openConfig })`？官方 voice 用 `inject:()=>actions`。简单：apply 里 `const nav = typeof ctx.get==='function' ? ctx.get('pluginNavigation') : undefined;` 存到模块级 `let openPluginConfig = () => {}`；组件直接调用。
  - `autoSend`：在 trigger 进入 listening 时记录 `startDraft = readDraft()`（通过 `props.inputActions`？确认 standard props 有 `inputActions`：从上面看到 `props:{inputActions:shell.actions}` 是在某个 slot inject；activity slot 的 standardProps 列表里没有 inputActions——之前 cordis_inspect 的 standardProps 列出：useRemoteAccess, useResource, useContextMenu, useWorkspaces, usePanelInfo, useDocumentPortal, useDocumentViewport, useMediaQuery, useMobile, useSessionStatus, useSessions, useSessionRetainInfo, useSessionAccess, useTheme, useWorkspaceAccess, useChat, useConversation, useInput, inputActions, useSession, useProjection, useAccess, useTrajectory。**有 `inputActions`**（standardProps 列表里在 `useInput` 后面）！好，所以 `props.inputActions` 可用。`inputActions.submit()` 发送；`inputActions.captureInsertion`/`insertText` 也有，但发送只需 `submit()`。草稿读取：`props.useInput` 是 hook，不能条件调用；可在组件顶部 `const input = typeof props.useInput === 'function' ? props.useInput(s => s) : undefined;` —— 风险：hook 规则，但 useInput 是固定 hook，始终调用没问题（官方组件也用 `useInput`）。草稿文本在 `input.draft` 字段（从 SessionInputShell snapshot `draft`）。所以 `readDraft = () => (input && typeof input.draft === 'string' ? input.draft : '')`。但组件里每次 render 都调用 useInput 会订阅变化导致重渲染——可以接受。更稳妥：只在结束时用 `inputActions` 读不到草稿；用 `props.useInput(s=>s)` 在组件顶部无条件调用。
  - 结束路径：`finishAndMaybeSend(reason)`：结束（触发 toggle 或检测到语音窗消失）后，如果 `autoSend` 开 且 `inputActions.submit` 存在 且 当前草稿非空 且 与开始前草稿不同 → `setPhase('finishing')`? 简化：延迟 `autoSendDelayMs` 后 `inputActions.submit()`，然后 setPhase('idle')。若用户在延迟内再次点麦克风 → 取消定时器。
  - 静默收尾：watch 检测到 listening 变 false 时，也走 `maybeAutoSend()`。
- 错误 toast：`phase==='error'` 时在按钮上方绝对定位显示 `message`（max-width 320px，背景 `--dsw-alias-bg-overlay`，边框，圆角，阴影，12px），3 秒后消失（现在 6 秒；可保留 6 秒）。注意 capture row 展开时错误位置。简单实现：组件根 span `position:relative`，toast `position:absolute; bottom:100%; right:0; margin-bottom:6px; z-index:50;`。
- 配置页：
  - 顶部版本变化提示条（`versionChanged` 时黄色/警告色）：「微信输入法已从 X 升级到 Y。如果点麦克风没有反应，请核对快捷键或点自动探测。」
  - 新字段「说完自动发送」checkbox（默认关）+「自动发送延迟（毫秒）」number 0–3000，仅在 autoSend 开时可编辑。
  - 保存/读取 status 时带上 autoSend/autoSendDelayMs/verified/versionChanged/weType。
  - 配置页摘要行加「自动发送」状态。
- 快捷键注册（apply 内）：
  ```js
  function registerDictateShortcut(ctx) {
    let shortcuts; try { shortcuts = typeof ctx.get === 'function' ? ctx.get('shortcuts') : undefined; } catch {}
    if (!shortcuts || typeof shortcuts.register !== 'function') return () => {};
    try {
      return shortcuts.register({
        id: '@luoshuizhiwei/dsh-wetype-voice.dictate',
        label: () => '微信输入法语音输入（开始/结束）',
        defaults: { 'desktop:windows': { code: 'KeyD', modifiers: ['primary','shift'] }, 'web:windows': {...} },
        regions: ['page'], modals: [],
        resolve: () => ({ status: 'handled', run: () => { void callHost({op:'trigger'}, 8000) } }),
      });
    } catch { return () => {}; }
  }
  ctx.effect(() => registerDictateShortcut(ctx));
  ```
  注意 `ctx.effect` 在 client 可用（重启插件在用）。defaults 需覆盖所有 6 个 key？README 说每个命令为 6 个配置显式声明默认值；省略=不绑定。可以只声明 desktop:windows 与 web:windows（其他不绑定），但为避免 macOS/linux 没绑定无妨。最好全 6 个都写 `{code:'KeyD', modifiers:['primary','shift']}`，web 的 primary+shift+D 是否允许？Web binding 限制：`isWebBindingAllowed` 可能拒绝某些。DSH Web 上 Ctrl+Shift+D 一般允许。写全部 6 个。
  但快捷键触发时若不在 DSH 前台，Host 的 guard auto 会 SKIP；resolve 里可以调用 `callHost({op:'state'})` 但那是异步；直接 run 触发即可，失败静默（title 提示）。
  注意：快捷键在「已听写中」再按应结束——Host trigger 已是 toggle，所以 run 直接 trigger 即可。

## 测试

- host-smoke：status 含 `autoSend:false`、`autoSendDelayMs:600`、`verified`（初始 null）、`versionChanged:false`；save autoSend true/delay 500 → 读回；非法 delay 拒绝；save 后 verified 更新为当前版本+hotkey；模拟版本变化：把 override 的 verified.version 改成 '3.0.0.1' 后 status.versionChanged===true。
- client-load：mock `ctx.get('shortcuts')` 返回 register 记录 → 断言注册了 id；`ctx.get('pluginNavigation')` 返回 openBundle → 断言存在；apply 不抛错。
- 实机：重载（set_plugin）后 status 字段；触发一次确认 verified 写入；右键麦克风能否打开插件页（自动点击右键并截图）；快捷键 Ctrl+Shift+D 用 SendInput 发送（物理键）验证能触发（DSH 前台、guard auto）。自动发送实机验证：开启 autoSend，合成语音说一句，结束后看是否自动发送（会真的发出一条消息——需要谨慎，可发一条测试消息给当前会话，等于用户发消息；最好用一个明显标记「（语音测试消息）」并告知用户；或者只验证不实际发送的 dry-run？用户说继续完善，应真实验证但避免污染：可以发一条「[语音自动发送测试]」并随后无法撤回。权衡：用户之前接受了「喂喂喂喂」真实发送；发一条测试消息可接受，但会触发 agent 响应（当前会话正在运行中，发消息会排队）。更安全：只验证 `inputActions.submit` 存在与草稿变化判断逻辑；实际自动发送用另一个新会话？当前会话就是 agent 运行的会话，自动发送会作为新用户消息排队，可能触发额外轮次。可以发到同一个会话，内容「（自动发送测试）请忽略」；会消耗一轮回复。我认为可接受但需告知。或者先不实机自动发送，只做离线断言 + 手动开启后不测试。设计文档写明默认关、实机验证可选。我倾向于实机验证一次：发出「语音自动发送测试」并观察会话中出现该消息，然后告知用户这是一条测试消息。但当前是 agent 运行中，用户消息会排队到本轮结束；查看需要等本轮结束。风险：轮次结束后 agent 会自动回复一条。可接受。
- 右键：实机右键点击麦克风按钮，截图看是否跳到插件详情页（pluginNavigation.openBundle）。
- 快捷键：SendInput 发 Ctrl+Shift+D，看 triggers 增加且 listening 变 true，再发一次结束。

## 文件

- `package/lib/index.js`、`package/lib/injector.js`、`package/client.js`、`package/README.md`、`tests/host-smoke.mjs`、`tests/client-load.mjs`、`docs/optimization.md` 追加。
- 版本号：保持 0.1.0？改动较多，可升 0.2.0（package.json）。用户未要求发版；本地链接包版本变化会反映在插件页。升到 0.2.0 并更新 README/NOTICE 变更。安装是 link 目录，无需重装；`set_plugin` 重载即可。
