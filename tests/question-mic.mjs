// Drive the real QuestionVoiceMic component with a mocked DOM: when an ask-user
// question card is open its answer textarea gets a mic button portalled in, the
// mic focuses that textarea, triggers WeType and never auto-submits the answer.
// Also: no MutationObserver without a target (the 700ms polling stays); when the
// target disappears or is replaced mid-dictation, polling stops, the phase goes
// back to idle, the caret is dropped and the observer follows the new target.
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
function makeTarget() {
  const field = { classList: makeClassList(), isConnected: true }
  const textarea = {
    tagName: 'TEXTAREA', disabled: false, isConnected: true, parentElement: field, value: '',
    focused: false, focus() { this.focused = true }, setSelectionRange() {},
  }
  field.contains = (node) => node === textarea
  return { textarea, field }
}
const portals = []
const observers = []
const intervals = []
let currentFields = []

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
    useCallback(fn, deps) {
      const i = idx++
      const prev = hooks[i]
      if (prev && prev.fn && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => d === prev.deps[k])) return prev.fn
      hooks[i] = { fn, deps }
      return fn
    },
    useEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
    useLayoutEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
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
  querySelectorAll(selector) {
    if (selector === '[data-question-key] textarea') return currentFields.map((t) => t.textarea)
    return []
  },
  querySelector() { return null },
}
let hostListening = false
let forceBusy = false
const hostCalls = []
class MockMutationObserver {
  constructor(cb) { this.cb = cb; this.active = false; this.root = null; observers.push(this) }
  observe(root, options) { this.active = true; this.root = root; this.options = options }
  disconnect() { this.active = false }
}
const sandbox = {
  window: { __ModuleLoader__: { load(d) { definition = d } }, innerWidth: 1280, innerHeight: 800 },
  document, console, setTimeout, clearTimeout, AbortController, URL,
  setInterval: (fn, ms) => { intervals.push({ fn, ms, active: true }); return intervals.length },
  clearInterval: (id) => { const item = intervals[id - 1]; if (item) item.active = false },
  MutationObserver: MockMutationObserver,
  fetch: async (url, init) => {
    const body = JSON.parse(init.body)
    hostCalls.push(body)
    let reply = { ok: false }
    if (body.op === 'status') {
      reply = { ok: true, op: 'status', autoSend: false, autoSendDelayMs: 0, awayDup: 'fix', weType: { installed: true, version: '3.0.4.27' }, verified: null, versionChanged: false }
    } else if (body.op === 'trigger') {
      if (forceBusy) {
        reply = { ok: false, code: 'BUSY', error: 'another operation is in progress (detect)', busyWith: 'detect' }
      } else {
        hostListening = !hostListening
        reply = { ok: true, listening: hostListening, wasListening: !hostListening }
      }
    } else if (body.op === 'stop') {
      hostListening = false
      reply = { ok: true, op: 'stop', stopped: true }
    } else if (body.op === 'state') {
      reply = { ok: true, op: 'state', listening: hostListening }
    }
    return { ok: true, text: async () => JSON.stringify(reply) }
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

exports.apply({ slots: { inject(name, fn) { fn() }, register() { return () => {} } } })
await sleep(30)

const activeObservers = () => observers.filter((o) => o.active)
const pollInterval = () => intervals.find((i) => i.ms === 700 && i.active)
const stateCalls = () => hostCalls.filter((c) => c.op === 'state').length
const fireMutations = () => { for (const o of observers.slice()) if (o.active) o.cb([]) }

runtime.mount(exports.QuestionVoiceMic, {})
await sleep(60)

// 1. No target yet: no observer at all, but the 700ms low-frequency poll exists.
assert.equal(portals.length, 0, 'no mic without a target')
assert.equal(activeObservers().length, 0, 'no MutationObserver before a target exists')
assert.ok(pollInterval(), '700ms low-frequency polling registered')
console.log('ok no target -> no observer, 700ms polling registered')

// 2. Target appears (found by the 700ms poll): marker class, portal, and now an
//    observer bound to the target's nearby container (never document.body).
const target1 = makeTarget()
currentFields = [target1]
pollInterval().fn()
await sleep(60)
assert.ok(target1.field.classList.contains('dsh-wetype-answer-field'), 'answer field marked for positioning')
assert.equal(portals.length, 1, 'mic portalled into the answer field')
assert.equal(portals[0].container, target1.field, 'portal target is the textarea wrapper')
const mic = () => findAll(runtime.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-question-mic'])[0]
assert.equal(mic().props['data-wetype-question-mic'], 'idle')
assert.equal(activeObservers().length, 1, 'observer attached only once a target exists')
assert.equal(activeObservers()[0].root, target1.field, 'observer watches the target container, not document.body')
console.log('ok target found -> observer watches its container; mic portalled')

// click -> focuses the textarea, triggers WeType, shows listening state
mic().props.onClick({ preventDefault() {}, stopPropagation() {} })
await sleep(120)
assert.equal(target1.textarea.focused, true, 'textarea focused so WeType types there')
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

// 3. Target disappears mid-dictation: the host is told to stop, polling stops,
//    phase returns to idle, the marker class is removed and the observer disconnects.
mic().props.onClick({ preventDefault() {}, stopPropagation() {} })
await sleep(80)
assert.equal(mic().props['data-wetype-question-mic'], 'listening')
const stateBeforeGone = stateCalls()
const stopsBeforeGone = hostCalls.filter((c) => c.op === 'stop').length
currentFields = []
fireMutations() // observer fires -> sync is debounced by 120ms
await sleep(220)
assert.equal(hostCalls.filter((c) => c.op === 'stop').length, stopsBeforeGone + 1, 'host stop requested when the answer field disappears mid-dictation')
assert.equal(hostCalls.some((c) => c.op === 'submit'), false, 'no submit is ever sent for the question mic')
assert.equal(target1.field.classList.contains('dsh-wetype-answer-field'), false, 'marker class removed when the card disappears')
assert.equal(activeObservers().length, 0, 'observer disconnected when the target disappears')
assert.equal(mic(), undefined, 'no mic rendered without a target')
await sleep(500)
assert.equal(stateCalls(), stateBeforeGone, 'state polling stopped when the target disappeared')
console.log('ok target disappears -> host stop sent, polling stopped, idle, class/observer cleaned')

// 4. Target comes back: the 700ms poll finds it, the observer re-binds, idle.
const target2 = makeTarget()
currentFields = [target2]
pollInterval().fn()
await sleep(60)
assert.ok(target2.field.classList.contains('dsh-wetype-answer-field'), 'new field marked')
assert.equal(portals[portals.length - 1].container, target2.field, 'portal into the new field')
assert.equal(activeObservers().length, 1, 'observer re-attached to the new target')
assert.equal(activeObservers()[0].root, target2.field, 'observer watches the new target container')
assert.equal(mic().props['data-wetype-question-mic'], 'idle', 'a fresh target starts idle')
console.log('ok target returns -> observer rebinds, starts idle')

// 5. Target REPLACED mid-dictation: old target cleaned, polling stopped, idle,
//    observer/portal follow the new target.
hostListening = false // the closed card ended the host-side dictation
mic().props.onClick({ preventDefault() {}, stopPropagation() {} })
await sleep(80)
assert.equal(mic().props['data-wetype-question-mic'], 'listening')
const stateBeforeSwap = stateCalls()
const stopsBeforeSwap = hostCalls.filter((c) => c.op === 'stop').length
const target3 = makeTarget()
currentFields = [target3]
fireMutations()
await sleep(220)
assert.equal(hostCalls.filter((c) => c.op === 'stop').length, stopsBeforeSwap + 1, 'host stop requested when the answer field is replaced mid-dictation')
assert.equal(target2.field.classList.contains('dsh-wetype-answer-field'), false, 'old field marker removed on replacement')
assert.ok(target3.field.classList.contains('dsh-wetype-answer-field'), 'new field marked on replacement')
assert.equal(portals[portals.length - 1].container, target3.field, 'portal moved to the new field')
assert.equal(mic().props['data-wetype-question-mic'], 'idle', 'replaced target returns to idle')
assert.equal(activeObservers().length, 1, 'exactly one observer bound after replacement')
assert.equal(activeObservers()[0].root, target3.field, 'observer follows the new target container')
await sleep(500)
assert.equal(stateCalls(), stateBeforeSwap, 'state polling stopped after replacement')
console.log('ok target replaced mid-dictation -> host stop sent, polling stopped, idle, observer/portal moved')

// 6. BUSY from the host: the question mic returns to idle quietly — no English
//    error toast, no stale message, no submit.
{
  const stopsBeforeBusy = hostCalls.filter((c) => c.op === 'stop').length
  forceBusy = true
  mic().props.onClick({ preventDefault() {}, stopPropagation() {} })
  await sleep(80)
  assert.equal(mic().props['data-wetype-question-mic'], 'idle', 'BUSY leaves the question mic idle')
  assert.equal(mic().props.title, '语音输入（微信输入法）', 'no error message is kept after BUSY')
  assert.doesNotMatch(mic().props.title, /another operation|BUSY|in progress/)
  assert.equal(findAll(runtime.tree, (n) => n.props && n.props.role === 'alert').length, 0, 'BUSY renders no error toast')
  assert.equal(hostCalls.filter((c) => c.op === 'stop').length, stopsBeforeBusy, 'BUSY does not send stop')
  assert.equal(hostCalls.some((c) => c.op === 'submit'), false, 'BUSY never submits')
  forceBusy = false
  console.log('ok BUSY -> question mic idle, no English error toast, no submit')
}

console.log('QUESTION MIC PASSED')
process.exit(0)
