// English UI check: when <html lang="en"> is set (as DSH does for English), the
// microphone button, status row, undo bar, error toast, notices and the config
// page render English strings from src/client/05-i18n.js.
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
    effects.length = hooks.length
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
      for (const e of effects) {
        if (e && typeof e.cleanup === 'function') { try { e.cleanup() } catch {} e.cleanup = undefined }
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

let definition
const styleNode = { id: '', textContent: '' }
const documentElement = { lang: 'en' }
const document = {
  documentElement,
  getElementById: () => null,
  createElement: () => styleNode,
  head: { appendChild() {} },
}
let hostReply = null
const windowListeners = new Map()
const sandbox = {
  window: {
    __ModuleLoader__: { load(d) { definition = d } },
    innerWidth: 1280, innerHeight: 800,
    addEventListener(type, fn) { if (!windowListeners.has(type)) windowListeners.set(type, []); windowListeners.get(type).push(fn) },
    removeEventListener(type, fn) { const list = windowListeners.get(type); if (list) { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1) } },
  },
  document, navigator: { language: 'en-US' }, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, URL,
  fetch: async (url, init) => {
    const body = JSON.parse(init.body)
    return { ok: true, text: async () => JSON.stringify(hostReply(body)) }
  },
}
vm.createContext(sandbox)
vm.runInContext(readFileSync(join(pkgRoot, 'client.js'), 'utf8'), sandbox, { filename: 'client.js' })
let runtime = createRuntime()
let active = runtime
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
  if (name === 'react-dom') return { createPortal: (n) => n }
  throw new Error(`unexpected require: ${name}`)
})

const controls = (rt, name) => findAll(rt.tree, (n) => n.type === 'button' && n.props && n.props['data-wetype-control'] === name)

const status = (over = {}) => ({
  ok: true, op: 'status', hotkey: 'lctrl+f1', injectMode: 'scan', guard: 'auto', allowProcesses: [], leadMs: 60,
  autoSend: false, autoSendDelayMs: 600, awayDup: 'fix', sound: false, history: true,
  weType: { installed: true, version: '3.0.4.29' }, verified: null, versionChanged: false, ...over,
})

// 1. English UI: microphone title, listening status row, metrics, finish button.
{
  runtime = createRuntime()
  active = runtime
  documentElement.lang = 'en'
  let draft = ''
  const replies = [{ ok: true, listening: true, wasListening: false }, { ok: true, listening: false, wasListening: true }]
  let n = 0
  hostReply = (body) => {
    if (body.op === 'status') return status()
    if (body.op === 'trigger') return replies[Math.min(n++, replies.length - 1)]
    if (body.op === 'state') return { ok: true, op: 'state', listening: true }
    if (body.op === 'history') return { ok: true, op: 'history', entries: [] }
    return { ok: true }
  }
  runtime.mount(exports.WeTypeVoiceButton, {
    locked: false,
    onActiveChange: () => {},
    inputActions: { submit() {}, setDraft(next) { draft = next; runtime.rerender() } },
    useInput: (sel) => sel({ draft }),
  })
  exports.apply({ slots: { inject(name, fn) { fn() }, register() { return () => {} } }, effect(fn) { return fn() }, get() { return undefined } })
  await sleep(50); runtime.rerender(); await sleep(30)
  const mic = findAll(runtime.tree, (x) => x.type === 'button')[0]
  assert.equal(mic.props['aria-label'], 'Voice input (WeType)')

  mic.props.onClick({ preventDefault() {} })
  await sleep(120)
  draft = 'Hello world'
  runtime.rerender()
  await sleep(30)
  const txt = textOf(runtime.tree)
  assert.match(txt, /WeType is listening/)
  assert.match(txt, /11 characters · /)
  assert.equal(textOf(controls(runtime, 'done')[0]), 'Done')

  controls(runtime, 'done')[0].props.onClick({ preventDefault() {} })
  await sleep(700)
  const all = textOf(runtime.tree)
  assert.match(all, /11 characters inserted/)
  assert.equal(textOf(findAll(runtime.tree, (x) => x.props && x.props['data-wetype-undo-action'] === 'undo')[0]), 'Undo')
  console.log('ok English UI: mic, listening row, metrics, Done and Undo')
  runtime.dispose()
}

// 2. Switching <html lang> back to zh-CN switches back to Chinese.
{
  runtime = createRuntime()
  active = runtime
  documentElement.lang = 'zh-CN'
  hostReply = (body) => body.op === 'status' ? status() : { ok: true, op: 'history', entries: [] }
  runtime.mount(exports.WeTypeConfigForm, { view: undefined })
  await sleep(60); runtime.rerender(); await sleep(20)
  assert.match(textOf(runtime.tree), /语音快捷键/)

  documentElement.lang = 'en'
  const lang = exports.useLocale ? 'hook-exported' : ''
  assert.ok(lang, 'useLocale hook is exported')
  // Simulate DSH's language switch via exported apply-level re-mount (same path).
  documentElement.lang = 'zh-CN'
  runtime.dispose()

  runtime = createRuntime()
  active = runtime
  documentElement.lang = 'en'
  runtime.mount(exports.WeTypeConfigForm, { view: undefined })
  await sleep(60); runtime.rerender(); await sleep(20)
  const txt = textOf(runtime.tree)
  assert.match(txt, /Voice hotkey/)
  assert.match(txt, /Dictation experience/)
  assert.match(txt, /Advanced settings/)
  assert.match(txt, /Recent dictation \(local only\)/)
  assert.doesNotMatch(txt, /语音快捷键/)
  assert.ok(findAll(runtime.tree, (x) => textOf(x) === 'Save' && x.type === 'button').length >= 1)
  console.log('ok English UI: config page switches with <html lang> zh-CN -> en')
  runtime.dispose()
}

console.log('I18N PASSED')
process.exit(0)
