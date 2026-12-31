// While dictating, focus must stay inside the composer: if the user moves the
// mouse / clicks elsewhere / alt-tabs, the caret (and its position) is put back
// so WeType keeps streaming into the draft instead of buffering and dumping the
// whole dictation at the wrong place. Also: never steal focus from another app
// (window not focused), and respect caret moves made INSIDE the editor.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { join } from 'node:path'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let definition
const styleNode = { id: '', textContent: '' }
const child = { nodeType: 3, isConnected: true }
const editable = {
  tagName: 'DIV', isConnected: true, focusCalls: 0,
  contains(node) { return node === editable || node === child },
  focus() { this.focusCalls += 1; document.activeElement = editable },
}
const body = { tagName: 'BODY' }
let docHasFocus = true

// selection mock: one live range at a time
let liveRange = null
const ranges = {
  a: { id: 'A', startContainer: child, isConnected: true },
  b: { id: 'B', startContainer: child, isConnected: true },
}
const selection = {
  get rangeCount() { return liveRange ? 1 : 0 },
  get anchorNode() { return liveRange ? liveRange.startContainer : null },
  get focusNode() { return liveRange ? liveRange.startContainer : null },
  getRangeAt() { return { cloneRange: () => ({ ...liveRange }) } },
  removeAllRanges() { liveRange = null },
  addRange(r) { liveRange = r },
}
const docListeners = new Map()
const winListeners = new Map()
const add = (map, type, fn) => { if (!map.has(type)) map.set(type, []); map.get(type).push(fn) }
const remove = (map, type, fn) => { const l = map.get(type); if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1) } }
const fire = (map, type, event) => { for (const fn of [...(map.get(type) || [])]) fn(event) }

const document = {
  activeElement: editable,
  hasFocus: () => docHasFocus,
  getElementById: () => null,
  createElement: () => styleNode,
  head: { appendChild() {} },
  body: {},
  querySelector(sel) { return sel === '[data-lexical-editor="true"]' ? editable : null },
  querySelectorAll() { return [editable] },
  createRange() { return { selectNodeContents() {}, collapse() {} } },
  addEventListener(type, fn) { add(docListeners, type, fn) },
  removeEventListener(type, fn) { remove(docListeners, type, fn) },
}
const windowListeners = new Map()
// Stateful host mock: status advertises auto-send ON with a delay long enough to
// inspect the `finishing` phase; trigger toggles listening.
let listening = false
const hostStatus = { ok: true, op: 'status', autoSend: true, autoSendDelayMs: 900, awayDup: 'fix', weType: { installed: true, version: '3.0.4.27' }, verified: null, versionChanged: false }
const sandbox = {
  window: {
    __ModuleLoader__: { load(d) { definition = d } },
    innerWidth: 1280, innerHeight: 800,
    getSelection: () => selection,
    addEventListener(type, fn) { add(windowListeners, type, fn) },
    removeEventListener(type, fn) { remove(windowListeners, type, fn) },
  },
  document, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, URL,
  fetch: async (url, init) => {
    const body = JSON.parse(init.body)
    let reply
    if (body.op === 'status') reply = hostStatus
    else if (body.op === 'trigger') { listening = !listening; reply = { ok: true, listening, wasListening: !listening } }
    else reply = { ok: true, op: 'state', listening }
    return { ok: true, text: async () => JSON.stringify(reply) }
  },
}
vm.createContext(sandbox)
vm.runInContext(readFileSync(join(pkgRoot, 'client.js'), 'utf8'), sandbox, { filename: 'client.js' })

function createRuntime() {
  const hooks = []; const effects = []; let idx = 0; let tree = null; let pending = false
  const rerender = () => { if (pending) return; pending = true; setTimeout(() => { pending = false; render() }, 0) }
  const render = () => {
    idx = 0
    tree = renderFn(props)
    for (let i = 0; i < effects.length; i += 1) {
      const e = effects[i]; if (!e || !e.fn) continue
      const changed = !e.deps || !e.prevDeps || e.deps.length !== e.prevDeps.length || e.deps.some((d, k) => d !== e.prevDeps[k])
      if (changed) { if (typeof e.cleanup === 'function') { try { e.cleanup() } catch {} } e.prevDeps = e.deps; e.cleanup = e.fn() }
    }
  }
  let renderFn = null; let props = null
  // Stand-ins for DOM nodes behind refs, stable across renders (keyed like React
  // children) so focus targets can be compared by identity.
  const refEls = new Map()
  const react = {
    Fragment: Symbol('Fragment'),
    createElement: (type, p, ...children) => {
      const node = { type, props: p || {}, children: children.flat() }
      // Attach React-like refs to a focusable stand-in so keyboard focus moves can
      // be observed (the real DOM is not available in this bare VM).
      if (p && p.ref && typeof p.ref === 'object') {
        const key = String(p.key !== undefined ? p.key : type)
        let el = refEls.get(key)
        if (!el) {
          el = {
            type, props: p, focusCalls: 0, parentElement: null,
            get disabled() { return el.props.disabled === true },
            focus() { el.focusCalls += 1; document.activeElement = el },
            contains(other) { return other === el },
            getAttribute(name) { const v = el.props[name]; return v === undefined || v === null ? null : String(v) },
            hasAttribute(name) { return el.props[name] !== undefined && el.props[name] !== null },
            closest() { return (el.props['data-wetype-control'] || el.props['data-wetype-voice'] || el.props['data-wetype-question-mic']) ? el : null },
          }
          refEls.set(key, el)
        } else {
          el.type = type
          el.props = p
        }
        p.ref.current = el
      }
      return node
    },
    useState(init) { const i = idx++; if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init; return [hooks[i], (v) => { const nv = typeof v === 'function' ? v(hooks[i]) : v; if (nv !== hooks[i]) { hooks[i] = nv; rerender() } }] },
    useRef(init) { const i = idx++; if (!(i in hooks)) hooks[i] = { current: init }; return hooks[i] },
    useCallback(fn, deps) { const i = idx++; const prev = hooks[i]; if (prev && prev.fn && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => d === prev.deps[k])) return prev.fn; hooks[i] = { fn, deps }; return fn },
    useEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
    useLayoutEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
  }
  return { react, mount(fn, p) { renderFn = fn; props = p; render() }, rerender, get tree() { return tree } }
}
const runtime = createRuntime()
const reactProxy = {
  Fragment: Symbol('Fragment'),
  createElement: (...a) => runtime.react.createElement(...a),
  useState: (...a) => runtime.react.useState(...a),
  useRef: (...a) => runtime.react.useRef(...a),
  useCallback: (...a) => runtime.react.useCallback(...a),
  useEffect: (...a) => runtime.react.useEffect(...a),
  useLayoutEffect: (...a) => runtime.react.useLayoutEffect(...a),
}
const exports = definition.factory((name) => {
  if (name === 'react') return reactProxy
  if (name === 'react-dom') return { createPortal: (node) => node }
  throw new Error(`unexpected require: ${name}`)
})
function findAll(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  for (const c of node.children || []) findAll(c, pred, out)
  return out
}

liveRange = ranges.a
runtime.mount(exports.WeTypeVoiceButton, {
  locked: false, onActiveChange: () => {}, inputActions: { submit() {} }, useInput: (s) => s({ draft: 'line1\n' }),
})
exports.apply({ slots: { inject(n, f) { f() }, register() { return () => {} } }, effect(fn) { return fn() }, get(service) { return service === 'shortcuts' ? { register() { return () => {} } } : undefined } })
await sleep(30)
runtime.rerender()
await sleep(20)

const mic = () => findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-voice'])[0]
const voicePhase = () => {
  const node = findAll(runtime.tree, (n) => n.props && typeof n.props['data-wetype-voice'] === 'string')[0]
  return node ? node.props['data-wetype-voice'] : undefined
}
assert.equal(voicePhase(), 'idle')
mic().props.onClick({ preventDefault() {} })
await sleep(120)
assert.equal(voicePhase(), 'listening', 'dictating')

// 1. focus lost inside the page (user clicked a message): focusin outside -> caret restored.
editable.focusCalls = 0
document.activeElement = body
liveRange = null
fire(docListeners, 'focusin', { target: body })
await sleep(40)
assert.equal(document.activeElement, editable, 'focus pulled back into the composer')
assert.ok(editable.focusCalls >= 1, 'focus() called')
assert.ok(liveRange, 'saved selection restored')
console.log('ok focus lost inside page -> restored to composer with saved caret')

// 2. window blurred (user alt-tabbed to another app): never steal focus.
docHasFocus = false
document.activeElement = body
editable.focusCalls = 0
fire(windowListeners, 'blur', {})
await sleep(420) // let the 300ms poll tick
assert.equal(document.activeElement, body, 'must not steal focus while our window is unfocused')
docHasFocus = true
fire(windowListeners, 'focus', {})
await sleep(30)
assert.equal(document.activeElement, editable, 'restored as soon as the window is focused again')
console.log('ok no focus stealing from another app; restored on window focus')

// 3. user moves the caret INSIDE the editor -> saved position follows (not fought).
liveRange = ranges.b
fire(docListeners, 'selectionchange', {})
document.activeElement = body
liveRange = null
fire(docListeners, 'focusin', { target: body })
await sleep(40)
assert.equal(liveRange && liveRange.id, 'B', 'restored the caret the user moved to (B), not the old one (A)')
console.log('ok caret moved inside the editor is respected')

// 4. focus moved while the window is blurred (WeType's own window): on refocus the caret comes back.
docHasFocus = false
document.activeElement = body
liveRange = null
await sleep(40)
assert.equal(document.activeElement, body)
docHasFocus = true
fire(windowListeners, 'focus', {})
await sleep(20)
assert.equal(document.activeElement, editable, 'window focus restores immediately')
assert.equal(liveRange && liveRange.id, 'B')
console.log('ok caret restored when window regains focus')

// 5. after dictation ends, focus is no longer forced back.
liveRange = null
fire(windowListeners, 'focus', {}) // trigger restore -> second trigger reply ends dictation? use state path instead
// currently listening (expanded row) -> click the stop control
const stopBtn = findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-control'] === 'stop')[0]
stopBtn.props.onClick({ preventDefault() {} })
await sleep(450) // let any already-queued guard timers flush and the effect clean up
assert.equal(voicePhase(), 'idle')
document.activeElement = body
fire(docListeners, 'focusin', { target: body })
await sleep(450)
if (process.env.DBG) console.log('PHASE', voicePhase(), 'texts', findAll(runtime.tree, n => n.props && n.props['data-wetype-control']).map(n => n.props['data-wetype-control'] + ':' + n.props.disabled))
assert.equal(document.activeElement, body, 'no caret guard after dictation ended')
console.log('ok caret guard disengages after dictation ends')

const controls = (name) => findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-control'] === name)

// 6. The guard stays active during `finishing` (the auto-send delay is still part
//    of the dictation) and disengages once the send is cancelled.
{
  document.activeElement = editable
  liveRange = ranges.b
  mic().props.onClick({ preventDefault() {} })
  await sleep(120)
  assert.equal(voicePhase(), 'listening', 'dictating again')
  const doneBtn = controls('done')[0]
  assert.ok(doneBtn, 'done control present')
  doneBtn.props.onClick({ preventDefault() {} })
  await sleep(60)
  assert.equal(voicePhase(), 'finishing', 'auto-send finishing phase')
  document.activeElement = body
  liveRange = null
  fire(docListeners, 'focusin', { target: body })
  await sleep(40)
  assert.equal(document.activeElement, editable, 'caret guard still pulls focus back during finishing')
  const cancelBtn = controls('cancel')[0]
  assert.ok(cancelBtn, 'cancel control rendered during finishing')
  assert.notEqual(cancelBtn.props.disabled, true, 'cancel control is usable')
  cancelBtn.props.onClick({ preventDefault() {} })
  await sleep(60)
  assert.equal(voicePhase(), 'idle', 'cancel returns to idle')
  document.activeElement = body
  liveRange = null
  fire(docListeners, 'focusin', { target: body })
  await sleep(420)
  assert.equal(document.activeElement, body, 'guard disengages once cancelled')
  console.log('ok caret guard active during finishing; cancel disengages it')
}

// 7. The guard skips the plugin's own controls: keyboard focus on them is kept.
{
  document.activeElement = editable
  liveRange = ranges.b
  mic().props.onClick({ preventDefault() {} })
  await sleep(120)
  assert.equal(voicePhase(), 'listening')
  const stopNode = controls('stop')[0]
  const stopEl = stopNode.props.ref.current
  assert.ok(stopEl, 'stop control ref attached')
  stopEl.focus()
  fire(docListeners, 'focusin', { target: stopEl })
  await sleep(80)
  assert.equal(document.activeElement, stopEl, 'focus on the plugin stop control is not stolen')
  await sleep(380) // let the 300ms poll tick too
  assert.equal(document.activeElement, stopEl, 'the poll does not steal focus from plugin controls either')
  stopNode.props.onClick({ preventDefault() {} })
  await sleep(200)
  assert.equal(voicePhase(), 'idle')
  document.activeElement = editable
  console.log('ok caret guard skips plugin controls (data-wetype-*)')
}

// 8. Keyboard focus follows the row: mic -> first usable control on expand,
//    finishing swaps 完成 -> 取消发送, collapse returns focus to the mic.
{
  document.activeElement = editable
  liveRange = ranges.b
  await sleep(20)
  const micNode = mic()
  const micEl = micNode.props.ref.current
  assert.ok(micEl, 'mic ref attached')
  micEl.focus()
  micNode.props.onFocus({})
  await sleep(10)
  micNode.props.onClick({ preventDefault() {} })
  await sleep(140)
  assert.equal(voicePhase(), 'listening')
  const stopNode = controls('stop')[0]
  assert.equal(document.activeElement, stopNode.props.ref.current, 'focus moved to the first usable control (stop)')
  assert.equal(document.activeElement.getAttribute('data-wetype-control'), 'stop')
  const doneNode = controls('done')[0]
  const doneEl = doneNode.props.ref.current
  doneEl.focus()
  doneNode.props.onFocus({})
  doneNode.props.onClick({ preventDefault() {} })
  await sleep(80)
  assert.equal(voicePhase(), 'finishing')
  const cancelNode = controls('cancel')[0]
  assert.ok(cancelNode, 'cancel rendered during finishing')
  assert.notEqual(cancelNode.props.disabled, true)
  assert.equal(document.activeElement, cancelNode.props.ref.current, 'focus moves from 完成 to 取消发送 while finishing')
  cancelNode.props.onClick({ preventDefault() {} })
  await sleep(80)
  assert.equal(voicePhase(), 'idle')
  assert.equal(document.activeElement.getAttribute('data-wetype-voice'), 'idle', 'focus returned to the mic after collapse')
  console.log('ok keyboard focus follows mic <-> row controls (and 完成 -> 取消发送)')
}

console.log('CARET GUARD PASSED')
process.exit(0)
