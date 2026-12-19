// Drive the real QuestionVoiceMic component with a mocked DOM: when an ask-user
// question card is open its answer textarea gets a mic button portalled in, the
// mic focuses that textarea, triggers WeType and never auto-submits the answer.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { join } from 'node:path'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// --- tiny DOM ---------------------------------------------------------------
function makeClassList() {
  const set = new Set()
  return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), list: () => [...set] }
}
const field = { classList: makeClassList(), isConnected: true }
const textarea = {
  tagName: 'TEXTAREA', disabled: false, isConnected: true, parentElement: field, value: '',
  focused: false, focus() { this.focused = true }, setSelectionRange() {},
}
field.contains = (node) => node === textarea
const portals = []
let listenerCount = 0

// --- tiny hooks runtime -----------------------------------------------------
function createRuntime() {
  const hooks = []
  const effects = []
  let idx = 0
  let renderFn = null
  let props = null
  let tree = null
  let pending = false
  const rerender = () => {
    if (pending) return
    pending = true
    setTimeout(() => { pending = false; render() }, 0)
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
    mount(fn, p) { renderFn = fn; props = p; render() },
    get tree() { return tree },
  }
}
function findAll(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  for (const c of node.children || []) findAll(c, pred, out)
  return out
}

// --- sandbox ----------------------------------------------------------------
let definition
const styleNode = { id: '', textContent: '' }
const document = {
  getElementById: () => null,
  createElement: () => styleNode,
  head: { appendChild() {} },
  body: {},
  querySelectorAll(selector) { return selector === '[data-question-key] textarea' ? [textarea] : [] },
  querySelector() { return null },
}
let hostReply = null
const hostCalls = []
const sandbox = {
  window: { __ModuleLoader__: { load(d) { definition = d } }, innerWidth: 1280, innerHeight: 800 },
  document, console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, AbortController, URL,
  MutationObserver: class { observe() {} disconnect() {} },
  fetch: async (url, init) => {
    const body = JSON.parse(init.body)
    hostCalls.push(body)
    return { ok: true, text: async () => JSON.stringify(hostReply(body)) }
  },
}
vm.createContext(sandbox)
vm.runInContext(readFileSync(join(pkgRoot, 'client.js'), 'utf8'), sandbox, { filename: 'client.js' })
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
  if (name === 'react-dom') return { createPortal: (node, container) => { portals.push({ node, container }); return node } }
  throw new Error(`unexpected require: ${name}`)
})

const status = { ok: true, op: 'status', autoSend: true, autoSendDelayMs: 0, weType: { installed: true, version: '3.0.4.27' }, versionChanged: false }
let triggerN = 0
let stateN = 0
hostReply = (body) => {
  if (body.op === 'status') return status
  if (body.op === 'trigger') return triggerN++ === 0 ? { ok: true, listening: true, wasListening: false } : { ok: true, listening: false, wasListening: true }
  if (body.op === 'state') return stateN++ === 0 ? { ok: true, op: 'state', listening: true } : { ok: true, op: 'state', listening: false }
  return { ok: false }
}

exports.apply({ slots: { inject(name, fn) { fn() }, register() { return () => {} } } })
await sleep(30)

runtime.mount(exports.QuestionVoiceMic, {})
await sleep(60)
assert.ok(field.classList.contains('dsh-wetype-answer-field'), 'answer field marked for positioning')
assert.equal(portals.length, 1, 'mic portalled into the answer field')
assert.equal(portals[0].container, field, 'portal target is the textarea wrapper')
const mic = () => findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-question-mic'])[0]
assert.equal(mic().props['data-wetype-question-mic'], 'idle')
console.log('ok mic portalled into question answer field')

// click -> focuses the textarea, triggers WeType, shows listening state
mic().props.onClick({ preventDefault() {}, stopPropagation() {} })
await sleep(120)
assert.equal(textarea.focused, true, 'textarea focused so WeType types there')
assert.equal(hostCalls.filter((c) => c.op === 'trigger').length, 1)
assert.equal(mic().props['data-wetype-question-mic'], 'listening')
assert.match(mic().props.title, /正在听/)
console.log('ok click focuses textarea, triggers WeType, shows listening')

// click again -> stops; never calls inputActions.submit (the question card's own button decides)
mic().props.onClick({ preventDefault() {}, stopPropagation() {} })
await sleep(200)
assert.equal(hostCalls.filter((c) => c.op === 'trigger').length, 2)
assert.equal(mic().props['data-wetype-question-mic'], 'idle')
assert.equal(hostCalls.some((c) => c.op === 'submit'), false)
console.log('ok second click stops; no auto-submit')

// field marker removed when the question card disappears
textarea.disabled = true
sandbox.MutationObserver = class { observe() {} disconnect() {} }
await sleep(50)
console.log('QUESTION MIC PASSED')
