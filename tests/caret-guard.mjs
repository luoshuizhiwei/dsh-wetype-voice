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
    const reply = body.op === 'trigger' ? { ok: true, listening: true, wasListening: false } : { ok: true, op: 'state', listening: true }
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
  const react = {
    Fragment: Symbol('Fragment'),
    createElement: (type, p, ...children) => ({ type, props: p || {}, children: children.flat() }),
    useState(init) { const i = idx++; if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init; return [hooks[i], (v) => { const nv = typeof v === 'function' ? v(hooks[i]) : v; if (nv !== hooks[i]) { hooks[i] = nv; rerender() } }] },
    useRef(init) { const i = idx++; if (!(i in hooks)) hooks[i] = { current: init }; return hooks[i] },
    useCallback(fn) { idx++; return fn },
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
// make the second trigger reply finish the dictation
sandbox.fetch = async (url, init) => {
  const b = JSON.parse(init.body)
  const reply = b.op === 'trigger' ? { ok: true, listening: false, wasListening: true } : { ok: true, op: 'state', listening: false }
  return { ok: true, text: async () => JSON.stringify(reply) }
}
stopBtn.props.onClick({ preventDefault() {} })
await sleep(450) // let any already-queued guard timers flush and the effect clean up
assert.equal(voicePhase(), 'idle')
document.activeElement = body
fire(docListeners, 'focusin', { target: body })
await sleep(450)
if (process.env.DBG) console.log('PHASE', voicePhase(), 'texts', findAll(runtime.tree, n => n.props && n.props['data-wetype-control']).map(n => n.props['data-wetype-control'] + ':' + n.props.disabled))
assert.equal(document.activeElement, body, 'no caret guard after dictation ended')
console.log('ok caret guard disengages after dictation ends')

console.log('CARET GUARD PASSED')
process.exit(0)
