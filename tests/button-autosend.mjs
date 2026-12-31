// Drive the real client component (client.js) with a tiny hooks runtime and a
// mocked host: verify auto-send only fires for DSH's own 完成 button, the
// cancel-on-click rule, the error toast, and the hover-tint cooling class.
// No real messages are sent and no browser is involved.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { join } from 'node:path'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function createRuntime() {
  const hooks = []
  const effects = []
  let idx = 0
  let renderFn = null
  let props = null
  let tree = null
  let pending = false
  let disposed = false
  const rerender = () => {
    if (pending || disposed || !renderFn) return
    pending = true
    setTimeout(() => { pending = false; if (!disposed && renderFn) render() }, 0)
  }
  const render = () => {
    idx = 0
    tree = renderFn(props)
    for (let i = 0; i < effects.length; i += 1) {
      const e = effects[i]
      if (!e || !e.fn) continue
      const changed = !e.deps || !e.prevDeps || e.deps.length !== e.prevDeps.length || e.deps.some((d, k) => d !== e.prevDeps[k])
      if (changed) {
        if (typeof e.cleanup === 'function') { try { e.cleanup() } catch {} }
        e.prevDeps = e.deps
        e.cleanup = e.fn()
      }
    }
    effects.length = hooks.length // allow effect slots for new hooks next render
  }
  const react = {
    Fragment: Symbol('Fragment'),
    createElement: (type, p, ...children) => ({ type, props: p || {}, children: children.flat() }),
    useState(init) {
      const i = idx++
      if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init
      return [hooks[i], (v) => { const nv = typeof v === 'function' ? v(hooks[i]) : v; if (nv !== hooks[i]) { hooks[i] = nv; rerender() } }]
    },
    useRef(init) { const i = idx++; if (!(i in hooks)) hooks[i] = { current: init }; return hooks[i] },
    useCallback(fn, deps) { const i = idx++; const prev = hooks[i]; if (prev && prev.fn && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => d === prev.deps[k])) return prev.fn; hooks[i] = { fn, deps }; return fn },
    useEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
    useLayoutEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
  }
  return {
    react,
    mount(fn, p) { renderFn = fn; props = p; hooks.length = 0; effects.length = 0; render() },
    rerender,
    get tree() { return tree },
    dispose() {
      disposed = true
      // Run effect cleanups like an unmount would: the component stops its
      // listening clock interval etc. (without this, timers outlive the test).
      for (const e of effects) {
        if (e && typeof e.cleanup === 'function') {
          try { e.cleanup() } catch {}
          e.cleanup = undefined
        }
      }
    },
  }
}

function findAll(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  for (const c of node.children || []) findAll(c, pred, out)
  return out
}
function textOf(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children || []).map(textOf).join('')
}

// --- load module in a bare VM ------------------------------------------------
let definition
const styleNode = { id: '', textContent: '' }
const document = {
  getElementById: () => null,
  createElement: () => styleNode,
  head: { appendChild() {} },
}
let hostReply = null
const hostCalls = []
const windowListeners = new Map()
const sandbox = {
  window: {
    __ModuleLoader__: { load(d) { definition = d } },
    innerWidth: 1280, innerHeight: 800,
    addEventListener(type, fn) { if (!windowListeners.has(type)) windowListeners.set(type, []); windowListeners.get(type).push(fn) },
    removeEventListener(type, fn) { const list = windowListeners.get(type); if (list) { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1) } },
  },
  document, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, URL,
  fetch: async (url, init) => {
    const body = JSON.parse(init.body)
    hostCalls.push(body)
    return { ok: true, text: async () => JSON.stringify(hostReply(body)) }
  },
}
vm.createContext(sandbox)
vm.runInContext(readFileSync(join(pkgRoot, 'client.js'), 'utf8'), sandbox, { filename: 'client.js' })
let runtime = createRuntime()
let active = runtime
// The component factory captures one react object; forward to whichever runtime
// is currently mounted so each test case starts from clean hook state.
const reactProxy = {
  Fragment: Symbol('Fragment'),
  createElement: (...a) => active.react.createElement(...a),
  useState: (...a) => active.react.useState(...a),
  useRef: (...a) => active.react.useRef(...a),
  useCallback: (...a) => active.react.useCallback(...a),
  useEffect: (...a) => active.react.useEffect(...a),
  useLayoutEffect: (...a) => active.react.useLayoutEffect(...a),
}
const reactDomStub = { createPortal: (node) => node }
const exports = definition.factory((name) => {
  if (name === 'react') return reactProxy
  if (name === 'react-dom') return reactDomStub
  throw new Error(`unexpected require: ${name}`)
})

const status = (over = {}) => ({
  ok: true, op: 'status', hotkey: 'ctrl+win', injectMode: 'scan', guard: 'auto', allowProcesses: [], leadMs: 60,
  autoSend: true, autoSendDelayMs: 40, awayDup: 'fix', weType: { installed: true, version: '3.0.4.27' }, verified: null, versionChanged: false, ...over,
})

const controls = (runtime, name) => findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-control'] === name)
const fireWindow = (type) => { for (const fn of [...(windowListeners.get(type) || [])]) fn({}) }

async function mountButton({
  autoSend = true, autoSendDelayMs = 40, awayDup = 'fix', triggerReplies,
  stateReplies = [{ ok: true, op: 'state', listening: false }], initialDraft = '', setDraftMode = 'ok',
}) {
  runtime = createRuntime()
  active = runtime
  const submit = { calls: 0, drafts: [], times: [] }
  const setDraftCalls = []
  let draft = initialDraft
  let stateN = 0
  let triggerN = 0
  hostReply = (body) => {
    if (body.op === 'status') return status({ autoSend, autoSendDelayMs, awayDup })
    if (body.op === 'trigger') return triggerReplies[Math.min(triggerN++, triggerReplies.length - 1)]
    if (body.op === 'state') return stateReplies[Math.min(stateN++, stateReplies.length - 1)]
    return { ok: false }
  }
  const inputActions = {
    submit: () => {
      submit.calls += 1
      submit.drafts.push(draft)
      submit.times.push(Date.now())
    },
  }
  if (setDraftMode !== 'missing') {
    inputActions.setDraft = (next) => {
      setDraftCalls.push(next)
      if (setDraftMode === 'throw') throw new Error('setDraft unavailable')
      draft = next
      runtime.rerender()
    }
  }
  const props = {
    locked: false,
    onActiveChange: () => {},
    inputActions,
    // The component must subscribe to the draft STRING only (not the whole input state).
    useInput: (selector) => {
      const selected = selector({ draft, other: 'ignored' })
      assert.equal(typeof selected, 'string', 'useInput selector must return the draft string')
      assert.equal(selected, draft, 'useInput selector must return exactly the draft')
      return selected
    },
  }
  runtime.mount(exports.WeTypeVoiceButton, props)
  // apply() is what loads hostMeta (autoSend / delay) in the real plugin.
  exports.apply({ slots: { inject(name, fn) { fn() }, register() { return () => {} } }, effect(fn) { return fn() }, get(service) { return service === 'shortcuts' ? { register() { return () => {} } } : undefined } })
  for (const fn of windowListeners.get('mousemove') || []) fn({ clientX: 100, clientY: 100 })
  await sleep(30)
  runtime.rerender()
  await sleep(20)
  return {
    runtime, submit, hostCalls, setDraftCalls,
    get draft() { return draft },
    setDraft(next) { draft = next; runtime.rerender() },
    click() {
      const btn = findAll(runtime.tree, (n) => n.type === 'button' && n.props && typeof n.props.onClick === 'function')
      assert.ok(btn.length >= 1, 'button exists')
      btn[0].props.onClick({ preventDefault() {} })
    },
    done() {
      const btn = controls(runtime, 'done')[0]
      assert.ok(btn, 'done control rendered while listening')
      return btn.props.onClick({ preventDefault() {} })
    },
    stop() {
      const btn = controls(runtime, 'stop')[0]
      assert.ok(btn, 'stop control rendered while listening')
      return btn.props.onClick({ preventDefault() {} })
    },
    cancel() {
      const btn = controls(runtime, 'cancel')[0]
      assert.ok(btn, 'cancel control rendered while finishing')
      return btn.props.onClick({ preventDefault() {} })
    },
    notice() {
      return findAll(runtime.tree, (n) => n.props && n.props['data-wetype-notice']).map((n) => textOf(n)).join('')
    },
    text() { return textOf(runtime.tree) },
  }
}

const listenOnce = [{ ok: true, listening: true, wasListening: false }, { ok: true, listening: false, wasListening: true }]

// 1. auto-send OFF (default): no submit even when the draft changed and DSH 完成 was clicked.
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click()
  await sleep(120)
  t.setDraft('你好世界')
  assert.equal(t.submit.calls, 0)
  t.done()
  await sleep(400)
  assert.equal(t.submit.calls, 0, 'auto-send off must never submit')
  console.log('ok auto-send OFF never submits')
  t.runtime.dispose()
}

// 2. auto-send ON + DSH 完成 button -> submit once after the delay.
{
  const t = await mountButton({ autoSend: true, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  assert.match(t.text(), /正在听/)
  t.setDraft('这是语音识别出来的测试文字')
  t.done()
  await sleep(400)
  assert.equal(t.submit.calls, 1, 'submits once after DSH done')
  console.log('ok auto-send ON + DSH 完成 submits once')
  t.runtime.dispose()
}

// 3. auto-send ON + WeType's own finish (stop control) -> NO submit.
{
  const t = await mountButton({ autoSend: true, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('微信输入法自己完成的文字')
  t.stop()
  await sleep(400)
  assert.equal(t.submit.calls, 0, 'WeType finish must not auto-send')
  console.log('ok auto-send ON + WeType finish does not submit')
  t.runtime.dispose()
}

// 4. auto-send ON + mic toggle to end -> NO submit.
{
  const t = await mountButton({ autoSend: true, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('再点麦克风结束的文字')
  t.click() // mic toggle while listening ends without explicit done
  await sleep(400)
  assert.equal(t.submit.calls, 0, 'mic toggle must not auto-send')
  console.log('ok auto-send ON + mic toggle does not submit')
  t.runtime.dispose()
}

// 5. auto-send ON + silence timeout (voice window closes by itself) -> NO submit.
{
  const t = await mountButton({ autoSend: true, triggerReplies: [{ ok: true, listening: true, wasListening: false }] })
  t.click()
  await sleep(120)
  t.setDraft('静音收尾后的文字')
  await sleep(2400)
  assert.equal(t.submit.calls, 0, 'silent finish must not auto-send')
  console.log('ok auto-send ON after silent finish does not submit')
  t.runtime.dispose()
}

// 6. auto-send ON + DSH 完成 but draft unchanged -> no submit.
{
  const t = await mountButton({ autoSend: true, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.done()
  await sleep(400)
  assert.equal(t.submit.calls, 0, 'unchanged draft must not be submitted')
  console.log('ok auto-send ON with unchanged draft does not submit')
  t.runtime.dispose()
}

// 7. click during the auto-send delay cancels the send.
{
  const t = await mountButton({ autoSend: true, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('要取消的文字')
  t.done()
  await sleep(15)
  t.click() // during finishing
  await sleep(400)
  assert.equal(t.submit.calls, 0, 'second click cancels pending auto-send')
  console.log('ok click during delay cancels auto-send')
  t.runtime.dispose()
}

// 8. After DSH 完成 returns to idle the mic carries the cooling class (no stale hover tint)
//    and the class is removed once the pointer moves.
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click()
  await sleep(120)
  t.done()
  await sleep(250)
  const mic = findAll(t.runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-voice'] === 'idle')[0]
  assert.ok(mic, 'mic back in idle')
  assert.match(mic.props.className, /dsh-wetype-cooling/, 'cooling class suppresses hover tint after finish')
  assert.equal(mic.props.style.background, undefined, 'no inline background left behind')
  // a synthetic mousemove at the same spot (layout change under a resting pointer) must NOT clear it
  const wrapper = t.runtime.tree
  const trackers = windowListeners.get('mousemove') || []
  assert.ok(trackers.length >= 1, 'pointer tracker registered')
  for (const fn of trackers) fn({ clientX: 100, clientY: 100 })
  // (lastPointer was recorded at click time only if tracking saw a move before; simulate a fresh finish)
  wrapper.props.onMouseMove({ clientX: 100, clientY: 100 })
  await sleep(30)
  // real pointer move -> cooling clears
  for (const fn of trackers) fn({ clientX: 140, clientY: 140 })
  wrapper.props.onMouseMove({ clientX: 140, clientY: 140 })
  await sleep(30)
  const mic2 = findAll(t.runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-voice'] === 'idle')[0]
  assert.doesNotMatch(mic2.props.className, /dsh-wetype-cooling/)
  console.log('ok hover tint suppressed after finish until pointer moves')
  t.runtime.dispose()
}

// 9. failure shows an error toast (role=alert) with the SKIP guidance.
{
  const t = await mountButton({ autoSend: false, triggerReplies: [{ ok: false, code: 'SKIP', detail: 'foreground is explorer.exe' }] })
  t.click()
  await sleep(100)
  const alerts = findAll(t.runtime.tree, (n) => n.type === 'div' && n.props && n.props.role === 'alert')
  assert.equal(alerts.length, 1)
  assert.match(textOf(alerts[0]), /前台不是 DSH 窗口/)
  console.log('ok error toast rendered')
  t.runtime.dispose()
}

// 10. config page renders auto-send controls + version banner + wording about source.
{
  runtime = createRuntime()
  active = runtime
  hostReply = () => status({ autoSend: false, versionChanged: true, verified: { version: '3.0.4.16', hotkey: 'ctrl+win' } })
  runtime.mount(exports.WeTypeConfigForm, { view: undefined })
  await sleep(80)
  runtime.rerender()
  await sleep(30)
  const txt = textOf(runtime.tree)
  assert.match(txt, /说完自动发送/)
  assert.match(txt, /升级到 3\.0\.4\.27/)
  assert.match(txt, /快捷键 Ctrl\+Shift\+D/)
  assert.equal(findAll(runtime.tree, (n) => n.props && n.props['data-wetype-config-warnings']).length, 0, 'no warning banner without configWarnings')
  console.log('ok config page renders auto-send + version banner')
  runtime.dispose()
}

// 11. Theme contrast (DSH 0.4.0-rc.1): in dark themes --dsw-alias-brand-primary is the
//     near-white primary fill. The 完成 pill and the config page's primary button must
//     use the host's paired fill/foreground tokens instead of white text on bare accent.
{
  const rule = (styleNode.textContent.match(/\.dsh-wetype-pill\{[^}]+\}/) || [''])[0]
  assert.ok(rule, 'pill rule injected')
  assert.match(rule, /background:var\(--dsw-alias-button-primary-fill/, 'pill fill follows the host primary button fill')
  assert.match(rule, /color:var\(--dsw-alias-label-primary-foreground/, 'pill label uses the matching foreground token')
  assert.doesNotMatch(rule, /color:#fff/, 'no hard-coded white pill label')

  runtime = createRuntime()
  active = runtime
  hostReply = () => status({ autoSend: false })
  runtime.mount(exports.WeTypeConfigForm, { view: undefined })
  await sleep(80)
  runtime.rerender()
  await sleep(30)
  const save = findAll(runtime.tree, (n) => n.type === 'button' && textOf(n) === '保存')[0]
  assert.ok(save, 'save button rendered')
  assert.match(String(save.props.style.background), /--dsw-alias-button-primary-fill/, 'primary button uses the host primary fill')
  assert.match(String(save.props.style.color), /^var\(--dsw-alias-label-primary-foreground/, 'primary button label prefers the paired foreground token (the #fff is only a last-resort fallback)')
console.log('ok theme tokens: pill and primary button follow the host fill/foreground pair')
  runtime.dispose()
}

// 12. finishing phase renders a usable 取消发送 button (stop may stay disabled);
//     clicking it cancels the pending auto-send and never submits.
{
  const t = await mountButton({ autoSend: true, autoSendDelayMs: 300, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('要取消发送的文字')
  t.done()
  await sleep(60) // still inside the configured delay -> finishing
  const cancel = controls(t.runtime, 'cancel')[0]
  assert.ok(cancel, '取消发送 button rendered during finishing')
  assert.notEqual(cancel.props.disabled, true, '取消发送 button must be clickable (not disabled)')
  assert.match(textOf(cancel), /取消发送/)
  const stop = controls(t.runtime, 'stop')[0]
  assert.equal(stop.props.disabled, true, 'stop control may stay disabled while finishing')
  cancel.props.onClick({ preventDefault() {} })
  await sleep(700)
  assert.equal(t.submit.calls, 0, 'cancelled auto-send must never submit')
  assert.ok(findAll(t.runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-voice'] === 'idle')[0], 'back to idle mic after cancel')
  console.log('ok finishing renders enabled 取消发送; clicking it cancels and never submits')
  t.runtime.dispose()
}

// Helper: dictate "你看看", switch windows, come back with the duplicated text,
// then click DSH's own 完成 with auto-send ON.
async function awayAutoSend({ awayDup, setDraftMode = 'ok' }) {
  const t = await mountButton({ autoSend: true, autoSendDelayMs: 40, awayDup, setDraftMode, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('你看看')
  await sleep(30)
  fireWindow('blur')
  await sleep(160)
  fireWindow('focus')
  await sleep(100)
  t.setDraft('你看看你看看我能不能在')
  await sleep(20)
  t.done()
  await sleep(500)
  return t
}

// 13. autoSend ON x awayDup=fix: duplicate detected -> draft repaired, NEVER submitted.
{
  const t = await awayAutoSend({ awayDup: 'fix' })
  assert.deepEqual(t.setDraftCalls, ['你看看我能不能在'], 'fix mode removes one copy of the repeated sentence prefix')
  assert.equal(t.draft, '你看看我能不能在')
  assert.equal(t.submit.calls, 0, 'a detected window-switch duplicate is never auto-submitted')
  assert.match(t.notice(), /没有自动发送/)
  console.log('ok autoSend ON + awayDup=fix repairs the duplicate and does not submit')
  t.runtime.dispose()
}

// 14. autoSend ON x awayDup=warn: draft untouched, notice only, NEVER submitted.
{
  const t = await awayAutoSend({ awayDup: 'warn' })
  assert.deepEqual(t.setDraftCalls, [], 'warn mode never edits the draft')
  assert.equal(t.draft, '你看看你看看我能不能在')
  assert.equal(t.submit.calls, 0, 'warn mode never auto-submits a duplicate')
  assert.match(t.notice(), /只提示/)
  assert.match(t.notice(), /没有自动发送/)
  console.log('ok autoSend ON + awayDup=warn warns only and does not submit')
  t.runtime.dispose()
}

// 15. autoSend ON x awayDup=off: no edit, no notice, NEVER submitted.
{
  const t = await awayAutoSend({ awayDup: 'off' })
  assert.deepEqual(t.setDraftCalls, [], 'off mode never edits the draft')
  assert.equal(t.draft, '你看看你看看我能不能在')
  assert.equal(t.submit.calls, 0, 'off mode never auto-submits a duplicate')
  assert.equal(t.notice(), '', 'off mode stays silent')
  console.log('ok autoSend ON + awayDup=off stays silent and does not submit')
  t.runtime.dispose()
}

// 16. autoSend ON + awayDup=fix but setDraft throws -> still no submit.
{
  const t = await awayAutoSend({ awayDup: 'fix', setDraftMode: 'throw' })
  assert.deepEqual(t.setDraftCalls, ['你看看我能不能在'], 'fix attempted once')
  assert.equal(t.submit.calls, 0, 'a failed repair must not fall through to submit')
  assert.match(t.notice(), /自动修正失败/)
  console.log('ok autoSend ON + setDraft throws -> no submit, warning shown')
  t.runtime.dispose()
}

// 17. autoSend ON + awayDup=fix but setDraft is unavailable -> still no submit.
{
  const t = await awayAutoSend({ awayDup: 'fix', setDraftMode: 'missing' })
  assert.deepEqual(t.setDraftCalls, [], 'no setDraft call when the interface is missing')
  assert.equal(t.submit.calls, 0, 'missing setDraft must not fall through to submit')
  assert.match(t.notice(), /拿不到草稿接口/)
  console.log('ok autoSend ON + setDraft missing -> no submit, warning shown')
  t.runtime.dispose()
}

// 18. After the configured delay, auto-send waits for the draft to settle (~150ms).
//     0 delay still waits; the final settled draft is what gets submitted.
{
  const t = await mountButton({ autoSend: true, autoSendDelayMs: 0, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('第一段')
  const doneAt = Date.now()
  t.done()
  await sleep(60)
  t.setDraft('第一段第二')
  await sleep(60)
  t.setDraft('第一段第二第三')
  await sleep(100)
  assert.equal(t.submit.calls, 0, 'must not submit while the draft is still changing')
  await sleep(400)
  assert.equal(t.submit.calls, 1, 'submits once after the draft settles')
  assert.equal(t.submit.drafts[0], '第一段第二第三', 'submits the settled draft')
  assert.ok(t.submit.times[0] - doneAt >= 150, '0 delay still waits for a stable draft')
  console.log('ok auto-send waits for a stable draft even with 0 delay')
  t.runtime.dispose()
}

// 19. Configured delay is still respected before the stability window starts.
{
  const t = await mountButton({ autoSend: true, autoSendDelayMs: 400, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('延迟发送的文字')
  t.done()
  await sleep(250)
  assert.equal(t.submit.calls, 0, 'configured delay is respected')
  await sleep(500)
  assert.equal(t.submit.calls, 1, 'submits after delay + stability')
  console.log('ok configured auto-send delay still applies')
  t.runtime.dispose()
}

// 20. A draft that never settles is submitted after the capped extra wait (~1200ms).
{
  const t = await mountButton({ autoSend: true, autoSendDelayMs: 0, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  t.setDraft('开头')
  const doneAt = Date.now()
  t.done()
  let n = 0
  const churn = setInterval(() => { n += 1; t.setDraft('开头' + '字'.repeat(n)) }, 60)
  await sleep(1600)
  clearInterval(churn)
  assert.equal(t.submit.calls, 1, 'submitted exactly once even though the draft never settled')
  assert.ok(t.submit.times[0] - doneAt <= 1500, 'extra wait is capped around 1200ms')
  console.log('ok never-settling draft is submitted after the capped extra wait')
  t.runtime.dispose()
}

// 21. Dictation silent for >3s with an unchanged draft shows one hint; a short
//     press cancelled before 3s must never show it. Text arriving afterwards
//     removes the hint immediately.
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click()
  await sleep(3100)
  const notices = findAll(t.runtime.tree, (n) => n.props && n.props['data-wetype-notice'])
  assert.equal(notices.length, 1, 'one empty-dictation hint')
  assert.match(textOf(notices[0]), /暂时还没有识别到文字：如果一直没有文字，请检查微信输入法的麦克风设备和音量/)
  await sleep(400)
  assert.equal(findAll(t.runtime.tree, (n) => n.props && n.props['data-wetype-notice']).length, 1, 'hint is shown only once')
  t.setDraft('后来识别到了文字')
  await sleep(100)
  assert.equal(findAll(t.runtime.tree, (n) => n.props && n.props['data-wetype-notice']).length, 0, 'the hint disappears as soon as text arrives')
  console.log('ok silent dictation >3s shows the microphone-device hint once and clears it when text arrives')
  t.runtime.dispose()
}
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click()
  await sleep(250)
  t.stop() // short press cancelled well before 3s
  await sleep(1600)
  assert.equal(t.notice(), '', 'a short cancelled dictation must not warn')
  console.log('ok short cancelled dictation never shows the hint')
  t.runtime.dispose()
}

// 22. role=status / aria-live lives on the status text only, never around buttons.
{
  const t = await mountButton({ autoSend: false, triggerReplies: listenOnce })
  t.click()
  await sleep(120)
  const row = findAll(t.runtime.tree, (n) => n.props && n.props['data-wetype-voice'] === 'listening')[0]
  assert.ok(row, 'expanded row rendered')
  assert.equal(row.props.role, undefined, 'row container is not a status region')
  assert.equal(row.props['aria-live'], undefined, 'row container has no aria-live')
  const statuses = findAll(t.runtime.tree, (n) => n.props && n.props.role === 'status')
  assert.ok(statuses.length >= 1, 'status text has role=status')
  for (const s of statuses) {
    assert.equal(findAll(s, (n) => n.type === 'button').length, 0, 'status region must not wrap buttons')
  }
  const live = statuses.find((s) => s.props['aria-live'] === 'polite' && /正在听/.test(textOf(s)))
  assert.ok(live, 'status text carries aria-live=polite')
  assert.ok(controls(t.runtime, 'stop')[0] && controls(t.runtime, 'done')[0], 'controls still rendered')
  console.log('ok role=status/aria-live moved to the status text, not the button row')
  t.runtime.dispose()
}

// 23. A state probe failure is surfaced as an error, not silently treated as "not listening".
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: false, op: 'state', detail: 'ERR|helper unavailable' }],
  })
  t.click()
  await sleep(2400)
  const alerts = findAll(t.runtime.tree, (n) => n.type === 'div' && n.props && n.props.role === 'alert')
  assert.equal(alerts.length, 1, 'state failure shows one error toast')
  assert.match(textOf(alerts[0]), /读取微信输入法状态失败/)
  assert.match(textOf(alerts[0]), /helper unavailable/)
  console.log('ok state probe failure surfaces an error instead of silently returning idle')
  t.runtime.dispose()
}

// 24. Host BUSY (another operation is in flight): no English error toast; the mic
//     returns to idle and a calm Chinese note explains what is going on.
{
  const t = await mountButton({ autoSend: false, triggerReplies: [{ ok: false, code: 'BUSY', error: 'another operation is in progress (detect)', busyWith: 'detect' }] })
  t.click()
  await sleep(120)
  assert.equal(findAll(t.runtime.tree, (n) => n.props && n.props.role === 'alert').length, 0, 'BUSY must not render an error toast')
  assert.doesNotMatch(t.text(), /another operation|in progress|BUSY/)
  assert.match(t.notice(), /正在处理中，请稍候/)
  assert.ok(findAll(t.runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-voice'] === 'idle')[0], 'mic back to idle after BUSY')
  console.log('ok BUSY on trigger -> calm notice, no English alert, back to idle')
  t.runtime.dispose()
}

// 25. BUSY when ending a running dictation (mic toggle while listening): still no
//     English alert and no auto-send, back to idle.
{
  const t = await mountButton({
    autoSend: true,
    triggerReplies: [{ ok: true, listening: true, wasListening: false }, { ok: false, code: 'BUSY', error: 'another operation is in progress (trigger)', busyWith: 'trigger' }],
  })
  t.click()
  await sleep(120)
  t.click() // toggle while listening -> host BUSY
  await sleep(120)
  assert.equal(findAll(t.runtime.tree, (n) => n.props && n.props.role === 'alert').length, 0, 'BUSY while ending must not render an error toast')
  assert.doesNotMatch(t.text(), /another operation|in progress/)
  assert.match(t.notice(), /正在处理中，请稍候/)
  assert.ok(findAll(t.runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-voice'] === 'idle')[0], 'mic back to idle after BUSY while ending')
  await sleep(300)
  assert.equal(t.submit.calls, 0, 'BUSY never submits')
  console.log('ok BUSY on toggle while listening -> calm notice, no alert, idle, no submit')
  t.runtime.dispose()
}

// 26. Dictation ends after >=3s with no text while the listening timer could not
//     fire (the phase was already finishing for the auto-send delay): the empty
//     hint is still shown once on idle.
{
  const t = await mountButton({ autoSend: true, autoSendDelayMs: 2200, triggerReplies: listenOnce })
  t.click()
  await sleep(1000)
  assert.equal(t.notice(), '', 'no hint before 3s')
  t.done()
  await sleep(900) // ~1.9s after start, still inside the 2200ms auto-send delay
  assert.equal(findAll(t.runtime.tree, (n) => n.props && n.props['data-wetype-notice']).length, 0, 'the listening timer does not fire once the phase is finishing')
  await sleep(1600) // ~3.5s after start, idle after the unchanged-draft check
  assert.match(t.notice(), /没有识别到文字/)
  assert.match(t.notice(), /语音中断/, 'end-of-dictation empty hint points out network interruption as a possible cause')
  assert.equal(t.submit.calls, 0, 'unchanged draft never submits')
  console.log('ok dictation ended after 3s without text -> empty hint shown on idle')
  t.runtime.dispose()
}

// 27. Text appeared (so the 3s listening timer stayed quiet) and was removed
//     again before a manual stop: the ended dictation still gets the hint once.
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click()
  await sleep(600)
  t.setDraft('临时文字')
  await sleep(2600) // past the 3s listening timer: draft differs, so no hint
  assert.equal(t.notice(), '', 'text present at 3s -> no hint')
  t.setDraft('')
  await sleep(30)
  t.stop()
  await sleep(200)
  assert.match(t.notice(), /没有识别到文字/)
  console.log('ok text removed before manual stop after 3s -> empty hint shown')
  t.runtime.dispose()
}

// 28. Manual stop after >=3s WITH dictation text -> no empty hint.
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click()
  await sleep(600)
  t.setDraft('识别出来的文字')
  await sleep(2600)
  t.stop()
  await sleep(300)
  assert.equal(t.notice(), '', 'a dictation that produced text never warns')
  console.log('ok dictation with text never shows the empty hint')
  t.runtime.dispose()
}

// 29. The hint shown while listening is not shown a second time when the dictation
//     ends afterwards.
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click()
  await sleep(3100)
  assert.match(t.notice(), /没有识别到文字/)
  t.stop()
  await sleep(300)
  assert.equal(findAll(t.runtime.tree, (n) => n.props && n.props['data-wetype-notice']).length, 1, 'still exactly one hint after the dictation ends')
  assert.match(t.notice(), /没有识别到文字/)
  console.log('ok listening-time empty hint is not repeated when the dictation ends')
  t.runtime.dispose()
}

// 30. Config page surfaces the host's configWarnings as a warning note.
{
  runtime = createRuntime()
  active = runtime
  hostReply = () => status({ autoSend: false, configWarnings: ['配置文件损坏，已忽略并备份', 'awayDup 值无效，已改用 fix'] })
  runtime.mount(exports.WeTypeConfigForm, { view: undefined })
  await sleep(80)
  runtime.rerender()
  await sleep(30)
  const txt = textOf(runtime.tree)
  assert.match(txt, /配置有警告/)
  assert.match(txt, /配置文件损坏/)
  assert.match(txt, /awayDup 值无效/)
  const banners = findAll(runtime.tree, (n) => n.props && n.props['data-wetype-config-warnings'])
  assert.equal(banners.length, 1, 'one config warning banner')
  assert.equal(banners[0].props.role, 'status', 'warning banner is a status note')
console.log('ok config page renders host configWarnings as a warning note')
  runtime.dispose()
}

// 31. Listening row shows the recognised character count; after the dictation a
//     撤销 bar appears and restores the draft from before this dictation.
{
  const t = await mountButton({ autoSend: false, triggerReplies: listenOnce, stateReplies: [{ ok: true, op: 'state', listening: true }], initialDraft: '原有' })
  t.click(); await sleep(120)
  t.setDraft('原有你好世界')
  await sleep(30)
  assert.match(t.text(), /已识别 4 字/, 'status row shows how many characters were recognised')
  t.done(); await sleep(700)
  const undoBtn = findAll(t.runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-undo-action'] === 'undo')[0]
  assert.ok(undoBtn, 'undo bar offered after a dictation that added text')
  assert.match(t.text(), /已插入 4 字/)
  undoBtn.props.onClick()
  await sleep(60)
  assert.equal(t.draft, '原有', 'undo restores the draft from before the dictation')
  assert.match(t.notice(), /已撤销/)
  console.log('ok status row metrics + undo bar restores the previous draft')
  t.runtime.dispose()
}

// 32. The undo bar refuses when the draft was changed after the dictation.
{
  const t = await mountButton({ autoSend: false, triggerReplies: listenOnce, stateReplies: [{ ok: true, op: 'state', listening: true }], initialDraft: '原有' })
  t.click(); await sleep(120)
  t.setDraft('原有你好世界')
  t.done(); await sleep(700)
  const undoBtn = findAll(t.runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-undo-action'] === 'undo')[0]
  assert.ok(undoBtn, 'undo bar offered')
  t.setDraft('原有你好世界又改过')
  await sleep(20)
  undoBtn.props.onClick()
  await sleep(60)
  assert.equal(t.draft, '原有你好世界又改过', 'later edits are never thrown away')
  assert.match(t.notice(), /没有撤销/)
  console.log('ok undo refuses when the draft changed after dictation')
  t.runtime.dispose()
}

// 33. Config page: new sound/history switches and the local history list.
{
  runtime = createRuntime()
  active = runtime
  hostReply = (body) => body.op === 'history'
    ? { ok: true, op: 'history', entries: [{ at: '2026-12-31T15:00:00.000Z', text: '历史听写文本', chars: 6 }] }
    : status({ autoSend: false, sound: true, history: true })
  runtime.mount(exports.WeTypeConfigForm, { view: undefined })
  await sleep(80)
  runtime.rerender()
  await sleep(30)
  const txt = textOf(runtime.tree)
  assert.match(txt, /听写体验/)
  assert.match(txt, /轻提示音/)
  assert.match(txt, /保存最近听写记录/)
  assert.match(txt, /最近听写（仅本机）/)
  assert.match(txt, /历史听写文本/)
  assert.equal(findAll(runtime.tree, (n) => n.props && n.props.id === 'dsh-wetype-sound').length, 1)
  assert.equal(findAll(runtime.tree, (n) => n.props && n.props.id === 'dsh-wetype-history').length, 1)
console.log('ok config page renders sound/history switches and the history list')
  runtime.dispose()
}

// 34. Browser goes offline mid-dictation -> immediate network-interruption notice,
//     and ending the dictation later does not overwrite it with the generic hint.
{
  const t = await mountButton({
    autoSend: false,
    triggerReplies: listenOnce,
    stateReplies: [{ ok: true, op: 'state', listening: true }],
  })
  t.click(); await sleep(120)
  fireWindow('offline')
  await sleep(30)
  assert.match(t.notice(), /网络异常，语音中断/)
  t.stop()
  await sleep(400)
  assert.match(t.notice(), /网络已断开/, 'offline notice stays after dictation ends')
  console.log('ok offline event mid-dictation -> clear network interruption notice')
  t.runtime.dispose()
}

console.log('BUTTON AUTOSEND PASSED')
