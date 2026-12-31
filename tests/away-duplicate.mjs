// Window round-trip duplicate handling (DSH 0.4 / WeType): when the user switches
// to another app window mid-dictation, the browser commits the in-progress
// composition and WeType re-sends the sentence from its start, so the prefix
// already on screen appears twice ("你看看" + "你看看我能不能…").
//
// The component must only act when the user really left the window and the new
// text is exactly the on-screen prefix repeated; then follow the host setting:
//   fix  -> remove one copy and show a notice
//   warn -> leave the draft untouched and show a notice
//   off  -> do nothing
// No window switch -> never touched, even if the text happens to repeat.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { join } from 'node:path'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function createRuntime() {
  const hooks = []; const effects = []; let idx = 0; let renderFn = null; let props = null; let tree = null; let pending = false
  const rerender = () => { if (pending) return; pending = true; setTimeout(() => { pending = false; if (renderFn) render() }, 0) }
  const render = () => {
    idx = 0
    tree = renderFn(props)
    for (let i = 0; i < effects.length; i += 1) {
      const e = effects[i]; if (!e || !e.fn) continue
      const changed = !e.deps || !e.prevDeps || e.deps.length !== e.prevDeps.length || e.deps.some((d, k) => d !== e.prevDeps[k])
      if (changed) { if (typeof e.cleanup === 'function') { try { e.cleanup() } catch {} } e.prevDeps = e.deps; e.cleanup = e.fn() }
    }
    effects.length = hooks.length
  }
  const react = {
    Fragment: Symbol('Fragment'),
    createElement: (type, p, ...children) => ({ type, props: p || {}, children: children.flat() }),
    useState(init) { const i = idx++; if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init; return [hooks[i], (v) => { const nv = typeof v === 'function' ? v(hooks[i]) : v; if (nv !== hooks[i]) { hooks[i] = nv; rerender() } }] },
    useRef(init) { const i = idx++; if (!(i in hooks)) hooks[i] = { current: init }; return hooks[i] },
    useCallback(fn, deps) { const i = idx++; const prev = hooks[i]; if (prev && prev.fn && deps && prev.deps && deps.length === prev.deps.length && deps.every((d, k) => d === prev.deps[k])) return prev.fn; hooks[i] = { fn, deps }; return fn },
    useEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
    useLayoutEffect(fn, deps) { const i = idx++; const prev = effects[i]; effects[i] = { fn, deps, prevDeps: prev ? prev.prevDeps : undefined, cleanup: prev ? prev.cleanup : undefined }; effects.length = Math.max(effects.length, idx) },
  }
  return { react, mount(fn, p) { renderFn = fn; props = p; hooks.length = 0; effects.length = 0; render() }, rerender, get tree() { return tree }, dispose() { renderFn = null } }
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
const document = { getElementById: () => null, createElement: () => styleNode, head: { appendChild() {} } }
let hostReply = null
const windowListeners = new Map()
const sandbox = {
  window: {
    __ModuleLoader__: { load(d) { definition = d } }, innerWidth: 1280, innerHeight: 800,
    addEventListener(type, fn) { if (!windowListeners.has(type)) windowListeners.set(type, []); windowListeners.get(type).push(fn) },
    removeEventListener(type, fn) { const list = windowListeners.get(type); if (list) { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1) } },
  },
  document, console, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, URL,
  fetch: async (url, init) => { const body = JSON.parse(init.body); return { ok: true, text: async () => JSON.stringify(hostReply(body)) } },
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
let setDraftCalls = []
const exports = definition.factory((name) => {
  if (name === 'react') return reactProxy
  if (name === 'react-dom') return { createPortal: (node) => node }
  throw new Error(`unexpected require: ${name}`)
})
const status = (over = {}) => ({ ok: true, op: 'status', hotkey: 'ctrl+win', injectMode: 'scan', guard: 'auto', allowProcesses: [], leadMs: 60, autoSend: false, autoSendDelayMs: 600, awayDup: 'fix', weType: { installed: true, version: '3.0.4.29' }, verified: null, versionChanged: false, ...over })
const fireWindow = (type) => { for (const fn of [...(windowListeners.get(type) || [])]) fn({}) }

async function mount({ awayDup = 'fix', autoSend = false, initialDraft = '' } = {}) {
  runtime = createRuntime(); active = runtime
  setDraftCalls = []
  let draft = initialDraft
  const replies = [{ ok: true, listening: true, wasListening: false }, { ok: true, listening: false, wasListening: true }]
  let n = 0
  hostReply = (body) => {
    if (body.op === 'status') return status({ awayDup, autoSend })
    if (body.op === 'trigger') return replies[Math.min(n++, replies.length - 1)]
    if (body.op === 'state') return { ok: true, op: 'state', listening: false }
    return { ok: false }
  }
  const props = {
    locked: false, onActiveChange: () => {},
    inputActions: { submit() {}, setDraft(next) { setDraftCalls.push(next); draft = next; runtime.rerender() } },
    useInput: (selector) => selector({ draft }),
  }
  runtime.mount(exports.WeTypeVoiceButton, props)
  exports.apply({ slots: { inject(name, fn) { fn() }, register() { return () => {} } }, effect(fn) { return fn() }, get(service) { return service === 'shortcuts' ? { register() { return () => {} } } : undefined } })
  await sleep(30); runtime.rerender(); await sleep(20)
  return {
    runtime,
    setDraft(next) { draft = next; runtime.rerender() },
    get draft() { return draft },
    click() { findAll(runtime.tree, (x) => x.type === 'button' && x.props && typeof x.props.onClick === 'function')[0].props.onClick({ preventDefault() {} }) },
    done() { findAll(runtime.tree, (x) => x.type === 'button' && x.props && x.props['data-wetype-control'] === 'done')[0].props.onClick({ preventDefault() {} }) },
    notice() { return findAll(runtime.tree, (x) => x.props && x.props['data-wetype-notice']).map((x) => textOf(x)).join('') },
    dispose() { runtime.dispose() },
  }
}

// A: fix mode — repeat the on-screen prefix after a real window round-trip -> remove one copy.
{
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('你看看'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('你看看你看看我能不能在'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, ['你看看我能不能在'], 'fix mode removes exactly one copy of the repeated prefix')
  assert.equal(t.draft, '你看看我能不能在')
  assert.match(t.notice(), /已自动去掉/, 'a notice explains what happened')
  console.log('ok window round-trip duplicate -> fixed, notice shown')
  t.dispose()
}

// B: warn mode — same text, but the draft must stay exactly as WeType left it.
{
  const t = await mount({ awayDup: 'warn' })
  t.click(); await sleep(80)
  t.setDraft('你看看'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('你看看你看看我能不能在'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, [], 'warn mode never edits the draft')
  assert.equal(t.draft, '你看看你看看我能不能在')
  assert.match(t.notice(), /只提示/, 'notice says it was only a warning')
  console.log('ok window round-trip duplicate -> warn only, draft untouched')
  t.dispose()
}

// C: no window round-trip — repeated-looking text is the user's own speech; leave it alone.
{
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('你看看你看看我能不能在'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, [], 'no repair without a real window round-trip')
  assert.equal(t.draft, '你看看你看看我能不能在')
  assert.equal(t.notice(), '', 'no notice either')
  console.log('ok no window switch -> repeated-looking text is left alone')
  t.dispose()
}

// D: real round-trip but normal continuation (no repeat) -> nothing to do.
{
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('你看看'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('你看看我能不能在'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, [], 'normal dictation after a round-trip is not altered')
  assert.equal(t.notice(), '')
  console.log('ok round-trip without duplication -> untouched')
  t.dispose()
}

// E: mode off -> no notice, no edit.
{
  const t = await mount({ awayDup: 'off' })
  t.click(); await sleep(80)
  t.setDraft('你看看'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('你看看你看看我能不能在'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, [])
  assert.equal(t.notice(), '')
  console.log('ok mode off -> untouched, silent')
  t.dispose()
}

// F: multi-sentence dictation — only the current sentence prefix (after the last
//    sentence boundary) is repeated; earlier sentences stay, one copy is removed.
{
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('今天天气很好。'); await sleep(40)
  t.setDraft('今天天气很好。我们去公'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('今天天气很好。我们去公我们去公园吧。'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, ['今天天气很好。我们去公园吧。'], 'only the repeated current-sentence prefix is removed')
  assert.equal(t.draft, '今天天气很好。我们去公园吧。')
  assert.match(t.notice(), /已自动去掉/, 'notice shown for the multi-sentence repair')
  console.log('ok multi-sentence dictation -> current-sentence prefix de-duplicated, earlier sentences kept')
  t.dispose()
}

// G: dictation inserted in the MIDDLE of an existing draft — the diff finds the
//    inserted span; the repeated sentence prefix is removed once, suffix kept.
{
  const t = await mount({ awayDup: 'fix', initialDraft: '开头结尾' })
  t.click(); await sleep(80)
  t.setDraft('开头你好结尾'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('开头你好你好吗结尾'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, ['开头你好吗结尾'], 'mid-draft insertion is diffed and de-duplicated in place')
  assert.equal(t.draft, '开头你好吗结尾')
  assert.match(t.notice(), /已自动去掉/)
  console.log('ok mid-draft insertion -> inserted span found by diff, duplicate removed, suffix kept')
  t.dispose()
}

// H: sentence boundaries include ；; !? and line breaks; an English full stop
//    only counts when followed by whitespace or the end of the text (so 3.14
//    and v0.2.7 are never split).
{
  assert.equal(exports.currentSentencePrefix('第一句！第二句；第三句'), '第三句')
  assert.equal(exports.currentSentencePrefix('第一行\n第二行'), '第二行')
  assert.equal(exports.currentSentencePrefix('前半句，后半句'), '前半句，后半句')
  assert.equal(exports.currentSentencePrefix('结束。'), '')
  assert.equal(exports.currentSentencePrefix('First sentence. Second sentence'), 'Second sentence')
  assert.equal(exports.currentSentencePrefix('First sentence.'), '')
  assert.equal(exports.currentSentencePrefix('The value is 3.14 and change'), 'The value is 3.14 and change')
  assert.equal(exports.currentSentencePrefix('3.14'), '3.14')
  assert.equal(exports.currentSentencePrefix('Version v0.2.7 is out. Next one'), 'Next one')
  console.log('ok current-sentence prefix splits on 。！？!?；; and line breaks; English "." only at a word boundary')
}

// I: safety — a single-character prefix is never guessed away.
{
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('你'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('你你'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, [], 'single-character prefix is below the 2-char safety floor')
  assert.equal(t.draft, '你你')
  assert.equal(t.notice(), '', 'no notice for an ignored short prefix')
  console.log('ok single-character prefix is left alone')
  t.dispose()
}

// J: safety — if the draft was edited elsewhere (deletion), never "repair" it.
{
  const t = await mount({ awayDup: 'fix', initialDraft: '开头结尾' })
  t.click(); await sleep(80)
  t.setDraft('开头你好结尾'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('开头你好你好吗'); await sleep(20) // user deleted the old suffix
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, [], 'a draft that was not only inserted into is never rewritten')
  assert.equal(t.draft, '开头你好你好吗')
  assert.equal(t.notice(), '')
  console.log('ok draft edited/deleted elsewhere is never repaired')
  t.dispose()
}

// K: English dictation — ". " is a sentence boundary, so only the repeated
//    current sentence ("Second sentence") is removed, not the whole paragraph.
{
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('First sentence. Second sentence'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('First sentence. Second sentenceSecond sentence and more'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, ['First sentence. Second sentence and more'], 'English sentence boundary: only the repeated current sentence is removed')
  assert.equal(t.draft, 'First sentence. Second sentence and more')
  assert.match(t.notice(), /已自动去掉/)
  console.log('ok English ". " boundary -> repeated second sentence de-duplicated')
  t.dispose()
}

// L: a decimal point is not a sentence boundary: "3.14" stays inside the current
//    sentence prefix, so the whole prefix is what gets de-duplicated.
{
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('The value is 3.14'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('The value is 3.14The value is 3.14 and more'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, ['The value is 3.14 and more'], 'decimal point does not split the sentence prefix')
  assert.equal(t.draft, 'The value is 3.14 and more')
  console.log('ok decimal point "3.14" does not split the sentence prefix')
  t.dispose()
}

// M: WeType closes the sentence when the window loses focus ("有没有注意到？")
//    and re-sends it without that mark ("有没有注意到解耦啊？"). The duplicate
//    must still be recognised (real case 2026-12-31 23:00).
{
  assert.equal(exports.dictatedSentencePrefix('有没有注意到？'), '有没有注意到', 'a closed sentence keeps its content as the prefix')
  assert.equal(exports.dictatedSentencePrefix('结束。'), '结束', 'the closing mark is ignored when reading the dictated sentence')
  assert.equal(exports.awayDuplicateFix('', '有没有注意到？有没有注意到解耦啊？', '有没有注意到？', '有没有注意到'), '有没有注意到解耦啊？', 'trailing mark on the committed copy is not part of the repeated sentence')
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('有没有注意到'); await sleep(40)
  fireWindow('blur'); await sleep(30)
  t.setDraft('有没有注意到？'); await sleep(180)
  fireWindow('focus'); await sleep(120)
  t.setDraft('有没有注意到？有没有注意到解耦啊？'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, ['有没有注意到解耦啊？'], 'sentence-final punctuation on the committed copy does not hide the duplicate')
  assert.equal(t.draft, '有没有注意到解耦啊？')
  assert.match(t.notice(), /已自动去掉/)
  console.log('ok sentence-final punctuation on committed copy -> duplicate still removed')
  t.dispose()
}

// N: the closing mark arrives after the capture, between the committed copy
//    and the re-sent sentence ("有没有注意到" + "？" + "有没有注意到…").
{
  assert.equal(exports.awayDuplicateFix('', '有没有注意到？有没有注意到解耦啊？', '有没有注意到', '有没有注意到'), '有没有注意到解耦啊？', 'mark inserted between capture and re-sent sentence is tolerated')
  const t = await mount({ awayDup: 'fix' })
  t.click(); await sleep(80)
  t.setDraft('有没有注意到'); await sleep(40)
  fireWindow('blur'); await sleep(200)
  fireWindow('focus'); await sleep(120)
  t.setDraft('有没有注意到？有没有注意到解耦啊？'); await sleep(20)
  t.done(); await sleep(500)
  assert.deepEqual(setDraftCalls, ['有没有注意到解耦啊？'], 'a mark inserted between the capture and the re-sent sentence is tolerated')
  assert.equal(t.draft, '有没有注意到解耦啊？')
  assert.match(t.notice(), /已自动去掉/)
  console.log('ok closing mark arrives after capture -> duplicate still removed')
  t.dispose()
}

console.log('AWAY DUPLICATE PASSED')
process.exit(0)
