// Caret must stay where the user put it: clicking the mic must NOT move the
// caret to the end of the editor, and a textarea that already has focus must
// not be re-focused/re-selected. Drives the real client.js components with a
// mocked DOM and mocked host.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { join } from 'node:path'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let definition
const styleNode = { id: '', textContent: '' }

// --- mock Lexical composer --------------------------------------------------
const child = { nodeType: 3, text: 'hello' }
const editable = {
  tagName: 'DIV', focused: false, focusCalls: 0,
  contains(node) { return node === editable || node === child },
  focus() { this.focused = true; this.focusCalls += 1 },
}
let activeElement = child
let selectionCalls = 0
let rangeCalls = 0
const selection = {
  rangeCount: 0, anchorNode: null, focusNode: null,
  removeAllRanges() { selectionCalls += 1 },
  addRange() { selectionCalls += 1 },
}
const document = {
  activeElement,
  getElementById: () => null,
  createElement: () => styleNode,
  head: { appendChild() {} },
  body: {},
  querySelector(selector) { return selector === '[data-lexical-editor="true"]' ? editable : null },
  querySelectorAll(selector) {
    if (selector === '[contenteditable="true"]') return [editable]
    if (selector === '[data-question-key] textarea') return []
    return []
  },
  createRange() { rangeCalls += 1; return { selectNodeContents() {}, collapse() {} } },
}
// activeElement is read by the component each time -> expose via getter
Object.defineProperty(document, 'activeElement', { get: () => activeElement })

const windowListeners = new Map()
const sandbox = {
  window: {
    __ModuleLoader__: { load(d) { definition = d } },
    innerWidth: 1280, innerHeight: 800,
    getSelection: () => selection,
    addEventListener(type, fn) { if (!windowListeners.has(type)) windowListeners.set(type, []); windowListeners.get(type).push(fn) },
    removeEventListener() {},
  },
  document, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, URL,
  fetch: async (url, init) => {
    const body = JSON.parse(init.body)
    const reply = body.op === 'trigger' ? { ok: true, listening: true, wasListening: false } : { ok: true, op: 'state', listening: false }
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
let runtime = createRuntime()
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

async function freshMic() {
  runtime = createRuntime()
  runtime.mount(exports.WeTypeVoiceButton, {
    locked: false, onActiveChange: () => {}, inputActions: { submit() {} }, useInput: (s) => s({ draft: 'line1\nline2' }),
  })
  exports.apply({ slots: { inject(n, f) { f() }, register() { return () => {} } }, effect(fn) { return fn() }, get(service) { return service === 'shortcuts' ? { register() { return () => {} } } : undefined } })
  await sleep(30)
  runtime.rerender()
  await sleep(20)
  const btn = findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-voice'] === 'idle')[0]
  assert.ok(btn, 'mic button rendered')
  return btn
}
const mic = await freshMic()

// 1. caret is inside the editor (user put it at the start / on a new line):
//    clicking the mic must not focus, must not touch the selection.
editable.focusCalls = 0
selectionCalls = 0
rangeCalls = 0
mic.props.onMouseDown({ preventDefault() {} })
mic.props.onClick({ preventDefault() {} })
await sleep(100)
assert.equal(editable.focusCalls, 0, 'already-focused editor must not be re-focused')
assert.equal(selectionCalls, 0, 'selection must not be touched')
assert.equal(rangeCalls, 0, 'no range created -> caret stays put')
console.log('ok clicking mic keeps caret inside composer (no jump to end)')

// 2. focus genuinely elsewhere (e.g. user clicked another app or a button that took focus):
//    focus returns to the editor, still without forcing the caret to the end when a selection exists inside.
activeElement = { tagName: 'BODY' }
editable.focusCalls = 0
// selection exists inside editor (anchorNode is child)
selection.rangeCount = 1
selection.anchorNode = child
selection.focusNode = child
const mic2 = await freshMic()
selectionCalls = 0
rangeCalls = 0
mic2.props.onClick({ preventDefault() {} })
await sleep(100)
assert.equal(editable.focusCalls, 1, 'editor re-focused when focus was elsewhere')
assert.equal(selectionCalls, 0, 'existing in-editor selection kept, no forced end')
console.log('ok refocus keeps existing selection')

// 3. no selection at all -> falls back to end (previous behaviour) only then.
activeElement = { tagName: 'BODY' }
selection.rangeCount = 0
selection.anchorNode = null
selectionCalls = 0
rangeCalls = 0
const mic3 = await freshMic()
mic3.props.onClick({ preventDefault() {} })
await sleep(100)
assert.equal(rangeCalls, 1, 'fallback places caret at end only when there was no selection')
console.log('ok fallback to end only when no selection exists')

console.log('CARET PRESERVE PASSED')
process.exit(0)
