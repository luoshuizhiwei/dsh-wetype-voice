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
  getRangeAt() { return { cloneRange: () => ({ kind: 'range' }) } },
}
// Multi-pane (DSH 0.4) DOM additions; empty arrays keep the legacy single-composer
// behaviour used by tests 1-3 above.
let sessionRoots = []
let composerInputs = []
let questionAreas = []
const document = {
  activeElement,
  getElementById: () => null,
  createElement: () => styleNode,
  head: { appendChild() {} },
  body: {},
  querySelector(selector) {
    if (selector === '[data-lexical-editor="true"]') {
      if (sessionRoots.length > 0) return sessionRoots[0].lexical || null
      return editable
    }
    if (selector === '[data-composer-input]') return composerInputs[0] || null
    return null
  },
  querySelectorAll(selector) {
    if (selector === '[data-composer-session]') return sessionRoots.map((s) => s.node)
    if (selector === '[data-lexical-editor="true"]') {
      if (sessionRoots.length > 0) return sessionRoots.map((s) => s.lexical).filter(Boolean)
      return []
    }
    if (selector === '[data-composer-input]') return composerInputs.slice()
    if (selector === '[contenteditable="true"]') return sessionRoots.length > 0 ? [] : [editable]
    if (selector === '[data-question-key] textarea') return questionAreas.slice()
    return []
  },
  createRange() { rangeCalls += 1; return { selectNodeContents() {}, collapse() {} } },
}
// activeElement is read by the component each time -> expose via getter
Object.defineProperty(document, 'activeElement', { get: () => activeElement })

const windowListeners = new Map()
let hostTriggerCalls = 0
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
    if (body.op === 'trigger') hostTriggerCalls += 1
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
    active.react = react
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
    useCallback(fn, deps) { const i = idx++; const prev = hooks[i]; if (prev && prev.fn && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => d === prev.deps[k])) return prev.fn; hooks[i] = { fn, deps }; return fn },
    useEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
    useLayoutEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
  }
  return { react, mount(fn, p) { renderFn = fn; props = p; render() }, rerender, get tree() { return tree } }
}
let runtime = createRuntime()
// Dispatch hooks to whichever runtime is currently rendering, so several
// component instances (one per composer pane) can be mounted side by side.
const active = { react: runtime.react }
const reactProxy = {
  Fragment: Symbol('Fragment'),
  createElement: (...a) => active.react.createElement(...a),
  useState: (...a) => active.react.useState(...a),
  useRef: (...a) => active.react.useRef(...a),
  useCallback: (...a) => active.react.useCallback(...a),
  useEffect: (...a) => active.react.useEffect(...a),
  useLayoutEffect: (...a) => active.react.useLayoutEffect(...a),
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

// --- multi-pane / multi-session (DSH 0.4) -----------------------------------
function makeEditor(tag = 'DIV') {
  const el = {
    tagName: tag, focused: false, focusCalls: 0, parentElement: null,
    contains(node) { return node === el },
    focus() { el.focused = true; el.focusCalls += 1; activeElement = el },
  }
  return el
}
function makeSession(id, { lexical = null, input = null, editables = null } = {}) {
  const node = {
    id,
    getAttribute(name) { return name === 'data-composer-session' ? id : null },
    hasAttribute(name) { return name === 'data-composer-session' },
    querySelector(selector) {
      if (selector === '[data-lexical-editor="true"]') return lexical
      if (selector === '[data-composer-input]') return input
      return null
    },
    querySelectorAll(selector) {
      if (selector === '[contenteditable="true"]') return editables || [lexical, input].filter(Boolean)
      return []
    },
    parentElement: null,
  }
  return { node, id, lexical, input }
}
function makeClassList() {
  const set = new Set()
  return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) }
}
function makeQuestionField(sessionNode) {
  const field = { classList: makeClassList(), isConnected: true, parentElement: sessionNode }
  const textarea = { tagName: 'TEXTAREA', disabled: false, isConnected: true, parentElement: field }
  return { textarea, field }
}

const editorA = makeEditor('DIV')
const editorB = makeEditor('DIV')
const editorE = makeEditor('DIV')
const inputC = makeEditor('TEXTAREA')
const inputE = makeEditor('TEXTAREA')
const loneD = makeEditor('DIV')
const sessionA = makeSession('A', { lexical: editorA })
const sessionB = makeSession('B', { lexical: editorB })
const sessionC = makeSession('C', { input: inputC })
const sessionD = makeSession('D', { editables: [loneD] })
const sessionE = makeSession('E', { lexical: editorE, input: inputE })
editorA.parentElement = sessionA.node
editorB.parentElement = sessionB.node
editorE.parentElement = sessionE.node
inputC.parentElement = sessionC.node
inputE.parentElement = sessionE.node
loneD.parentElement = sessionD.node
sessionRoots = [sessionA, sessionB, sessionC, sessionD, sessionE]
composerInputs = [inputC, inputE]

// 4. composerEditor(sessionId): inside the matching [data-composer-session]:
//    Lexical first, then [data-composer-input], then a lone contenteditable.
assert.equal(exports.composerEditor('A'), editorA, 'session A lexical editor')
assert.equal(exports.composerEditor('B'), editorB, 'session B lexical editor')
assert.equal(exports.composerEditor('C'), inputC, 'session fallback: [data-composer-input]')
assert.equal(exports.composerEditor('D'), loneD, 'session fallback: lone contenteditable')
assert.equal(exports.composerEditor('E'), editorE, 'Lexical wins over [data-composer-input]')
assert.equal(exports.composerEditor('missing'), null, 'unknown session never falls into another pane')
activeElement = editorB
assert.equal(exports.composerEditor(), editorB, 'no session id -> focused pane')
activeElement = { tagName: 'BODY' }
assert.equal(exports.composerEditor(), null, 'several panes and no focus/session -> do not guess')
console.log('ok composerEditor(sessionId) resolves the right pane (lexical > data-composer-input > lone editable)')

// 5. allComposerEditors covers every pane (both marked editor kinds).
{
  const allEditors = exports.allComposerEditors()
  assert.equal(allEditors.length, 5, 'all five pane composers listed')
  assert.equal(allEditors[0], editorA)
  assert.equal(allEditors[1], editorB)
  assert.equal(allEditors[2], editorE)
  assert.equal(allEditors[3], inputC)
  assert.equal(allEditors[4], inputE)
}
console.log('ok allComposerEditors returns every pane composer')

// 6. trackCarets / saveCaretsNow traverse all composers, not only the first.
activeElement = editorA
selection.rangeCount = 1
selection.anchorNode = editorA
selection.focusNode = editorA
exports.trackCarets()
assert.ok(exports.rememberedCaret(editorA), 'trackCarets remembers the caret of pane A')
activeElement = editorB
selection.anchorNode = editorB
selection.focusNode = editorB
exports.trackCarets()
assert.ok(exports.rememberedCaret(editorB), 'trackCarets remembers the caret of pane B too')
activeElement = { tagName: 'BODY' }
selection.anchorNode = editorA
selection.focusNode = editorA
inputC.selectionStart = 1
inputC.selectionEnd = 3
exports.saveCaretsNow()
assert.ok(exports.rememberedCaret(editorA), 'saveCaretsNow captures pane A after focus left')
assert.ok(exports.rememberedCaret(inputC), 'saveCaretsNow captures the [data-composer-input] pane too')
console.log('ok trackCarets/saveCaretsNow cover all composer panes')

// 7. questionField prefers the question card of the focused pane's session.
const qa = makeQuestionField(sessionA.node)
const qb = makeQuestionField(sessionB.node)
questionAreas = [qa.textarea, qb.textarea]
activeElement = editorB
assert.equal(exports.questionField().textarea, qb.textarea, 'focused pane B -> question field B')
activeElement = editorA
assert.equal(exports.questionField().textarea, qa.textarea, 'focused pane A -> question field A')
activeElement = { tagName: 'BODY' }
assert.equal(exports.questionField().textarea, qa.textarea, 'no focused session -> first field')
questionAreas = []
console.log('ok questionField prefers the focused pane session')

// 8. mainControllers supports multiple instances; the global shortcut picks the
//    controller whose composer pane has focus.
const rtA = createRuntime()
const rtB = createRuntime()
rtA.mount(exports.WeTypeVoiceButton, { locked: false, sessionId: 'A', onActiveChange: () => {}, inputActions: { submit() {} }, useInput: (s) => s({ draft: 'A' }) })
rtB.mount(exports.WeTypeVoiceButton, { locked: false, sessionId: 'B', onActiveChange: () => {}, inputActions: { submit() {} }, useInput: (s) => s({ draft: 'B' }) })
await sleep(30)
rtA.rerender()
rtB.rerender()
await sleep(20)
activeElement = editorB
const triggerBefore = hostTriggerCalls
for (const fn of [...(windowListeners.get('keydown') || [])]) {
  fn({ ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, code: 'KeyD', repeat: false, preventDefault() {}, stopPropagation() {} })
}
await sleep(500)
assert.equal(hostTriggerCalls, triggerBefore + 1, 'shortcut triggered exactly one controller')
assert.ok(findAll(rtB.tree, (n) => n.props && n.props['data-wetype-voice'] === 'listening').length >= 1, 'shortcut toggled the controller of the focused pane (B)')
assert.equal(findAll(rtA.tree, (n) => n.props && n.props['data-wetype-voice'] === 'listening').length, 0, 'pane A stayed idle')
console.log('ok multiple mainControllers; shortcut prefers the focused composer pane')

console.log('CARET PRESERVE PASSED')
process.exit(0)
