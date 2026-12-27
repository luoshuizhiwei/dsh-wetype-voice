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
    useCallback(fn) { idx++; return fn },
    useEffect(fn, deps) { const i = idx++; effects[i] = { fn, deps }; effects.length = Math.max(effects.length, idx) },
    useLayoutEffect(fn, deps) { const i = idx++; effects[i] = { fn, deps }; effects.length = Math.max(effects.length, idx) },
  }
  return {
    react,
    mount(fn, p) { renderFn = fn; props = p; hooks.length = 0; effects.length = 0; render() },
    rerender,
    get tree() { return tree },
    dispose() { disposed = true },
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
  autoSend: true, autoSendDelayMs: 40, weType: { installed: true, version: '3.0.4.27' }, verified: null, versionChanged: false, ...over,
})

const controls = (runtime, name) => findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-control'] === name)

async function mountButton({ autoSend = true, triggerReplies, stateReplies = [{ ok: true, op: 'state', listening: false }] }) {
  runtime = createRuntime()
  active = runtime
  const submit = { calls: 0 }
  let draft = ''
  let stateN = 0
  let triggerN = 0
  hostReply = (body) => {
    if (body.op === 'status') return status({ autoSend })
    if (body.op === 'trigger') return triggerReplies[Math.min(triggerN++, triggerReplies.length - 1)]
    if (body.op === 'state') return stateReplies[Math.min(stateN++, stateReplies.length - 1)]
    return { ok: false }
  }
  const props = {
    locked: false,
    onActiveChange: () => {},
    inputActions: { submit: () => { submit.calls += 1 } },
    useInput: (selector) => selector({ draft }),
  }
  runtime.mount(exports.WeTypeVoiceButton, props)
  // apply() is what loads hostMeta (autoSend / delay) in the real plugin.
  exports.apply({ slots: { inject(name, fn) { fn() }, register() { return () => {} } }, effect(fn) { return fn() }, get(service) { return service === 'shortcuts' ? { register() { return () => {} } } : undefined } })
  for (const fn of windowListeners.get('mousemove') || []) fn({ clientX: 100, clientY: 100 })
  await sleep(30)
  runtime.rerender()
  await sleep(20)
  return {
    runtime, submit, hostCalls,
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
    text() { return textOf(runtime.tree) },
  }
}

const listenOnce = [{ ok: true, listening: true, wasListening: false }, { ok: true, listening: false, wasListening: true }]

// 1. auto-send OFF (default): no submit even when the draft changed and DSH 完成 was clicked.
{
  const t = await mountButton({ autoSend: false, triggerReplies: listenOnce })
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
  const t = await mountButton({ autoSend: false, triggerReplies: listenOnce })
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

console.log('BUTTON AUTOSEND PASSED')
