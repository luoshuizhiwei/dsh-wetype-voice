// Load the browser module in a bare VM and check its identity + registrations.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { join } from 'node:path'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
let definition
const styleNode = { id: '', textContent: '' }
const document = {
  getElementById: (id) => (id === 'dsh-wetype-style' && styleNode.textContent !== '' ? styleNode : null),
  createElement: () => styleNode,
  head: { appendChild() {} },
}
const hostCalls = []
let hostReply = { ok: true, op: 'status', hotkey: 'lctrl+f1', injectMode: 'scan', guard: 'auto', allowProcesses: [], leadMs: 60, autoSend: false, autoSendDelayMs: 600, weType: { installed: true, version: '3.0.4.27' }, verified: null, versionChanged: false }
const windowListeners = new Map()
const sandbox = {
  window: {
    __ModuleLoader__: { load(d) { definition = d } },
    addEventListener(type, fn) { windowListeners.set(type, fn) },
    removeEventListener(type) { windowListeners.delete(type) },
    innerWidth: 1280, innerHeight: 800,
  },
  document,
  console,
  setTimeout,
  clearTimeout,
  AbortController,
  URL,
  fetch: async (url, init) => {
    hostCalls.push(JSON.parse(init.body))
    return { ok: true, text: async () => JSON.stringify(hostReply) }
  },
}
vm.createContext(sandbox)
vm.runInContext(readFileSync(join(pkgRoot, 'client.js'), 'utf8'), sandbox, { filename: 'client.js' })
assert.ok(definition, 'module definition was registered')
assert.equal(definition.id, '@luoshuizhiwei/dsh-wetype-voice')
const reactStub = {
  Fragment: Symbol('Fragment'),
  createElement: () => null,
  useCallback: (fn) => fn,
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
  useState: (value) => [value, () => {}],
}
const exports = definition.factory((name) => {
  if (name === 'react') return reactStub
  if (name === 'react-dom') return { createPortal: (node) => node }
  throw new Error(`unexpected require: ${name}`)
})
assert.equal(exports.name, '@luoshuizhiwei/dsh-wetype-voice')
assert.equal(JSON.stringify(exports.inject), JSON.stringify(['slots']))
assert.equal(exports.SLOT, 'conversation.input.activity')
assert.equal(exports.OVERLAY_SLOT, 'shell.overlay')
assert.equal(exports.CONFIG_SLOT, 'plugins.row.config')
assert.equal(exports.CONFIG_KEY, '@luoshuizhiwei/dsh-wetype-voice#wetype-voice')
assert.equal(exports.ENDPOINT, '/wetype/api')
for (const helper of ['composerEditor', 'allComposerEditors', 'questionField', 'awayDuplicateFix', 'currentSentencePrefix', 'trackCarets', 'saveCaretsNow', 'rememberedCaret']) {
  assert.equal(typeof exports[helper], 'function', `exports.${helper} is a function`)
}

// Pure helpers: sentence-prefix detection and multi-sentence / mid-draft de-duplication.
assert.equal(exports.currentSentencePrefix('第一句。第二句；第三句'), '第三句')
assert.equal(exports.currentSentencePrefix('第一行\n第二行'), '第二行')
assert.equal(exports.currentSentencePrefix('第一句！第二句？第三句!第四句?第五句;第六句'), '第六句')
assert.equal(exports.currentSentencePrefix('First sentence. Second sentence'), 'Second sentence', 'English ". " is a sentence boundary')
assert.equal(exports.currentSentencePrefix('3.14'), '3.14', 'a decimal point is not a sentence boundary')
assert.equal(exports.currentSentencePrefix('The value is 3.14'), 'The value is 3.14', 'a decimal point never splits a sentence')
assert.equal(exports.awayDuplicateFix('', '你看看你看看我能不能在', '你看看', '你看看'), '你看看我能不能在')
assert.equal(exports.awayDuplicateFix('今天天气很好。', '今天天气很好。我们去公我们去公园吧。', '我们去公', '我们去公'), '今天天气很好。我们去公园吧。')
assert.equal(exports.awayDuplicateFix('开头结尾', '开头你好你好吗结尾', '你好', '你好'), '开头你好吗结尾')
assert.equal(exports.awayDuplicateFix('', '你看看我能不能在', '你看看', '你看看'), null, 'normal continuation is not a duplicate')
assert.equal(exports.awayDuplicateFix('开头结尾', '开头你好你好吗', '你好', '你好'), null, 'a draft edited elsewhere is never repaired')
assert.equal(exports.awayDuplicateFix('', '你你', '你', '你'), null, 'a one-character prefix is never guessed away')
console.log('PURE HELPERS PASSED')

const registrations = []
const shortcutCalls = []
let navigationTargets = []
const ctx = {
  slots: {
    inject(name, fn) { fn() },
    register(options, component) { registrations.push({ options, component }); return () => {} },
  },
  effect(fn) { return fn() },
  get(service) {
    if (service === 'shortcuts') return { register(command) { shortcutCalls.push(command); return () => {} } }
    if (service === 'pluginNavigation') return { openBundle(name) { navigationTargets.push(name) } }
    return undefined
  },
}
exports.apply(ctx)
await new Promise((resolve) => setTimeout(resolve, 20))

assert.equal(registrations.length, 3)
assert.equal(registrations[0].options.name, 'conversation.input.activity')
assert.equal(registrations[0].options.id, 'wetype-voice')
assert.equal(typeof registrations[0].component, 'function')
assert.equal(registrations[1].options.name, 'plugins.row.config')
assert.equal(registrations[1].options.key, '@luoshuizhiwei/dsh-wetype-voice#wetype-voice')
assert.equal(typeof registrations[1].component, 'function')
assert.equal(registrations[2].options.name, 'shell.overlay')
assert.equal(registrations[2].options.id, 'wetype-voice-question')
assert.equal(typeof registrations[2].component, 'function')
console.log('CLIENT LOAD PASSED', JSON.stringify(registrations.map((r) => r.options)))

// Shortcut command: id, defaults, handled resolve -> triggers host.
assert.equal(shortcutCalls.length, 1)
const cmd = shortcutCalls[0]
assert.equal(cmd.id, '@luoshuizhiwei/dsh-wetype-voice.dictate')
assert.equal(cmd.defaults['desktop:windows'].code, 'KeyD')
assert.equal(cmd.defaults['desktop:windows'].modifiers.join('+'), 'primary+shift')
assert.equal(cmd.defaults['web:windows'].code, 'KeyD')
assert.equal(cmd.resolve({}).status, 'handled')
const before = hostCalls.length
cmd.resolve({}).run()
// The shortcut waits ~350ms so the user's Ctrl/Shift key-ups arrive before
// WeType's own chord is injected; the host trigger is therefore deferred.
await new Promise((resolve) => setTimeout(resolve, 500))
assert.equal(hostCalls.length, before + 1)
assert.equal(hostCalls[hostCalls.length - 1].op, 'trigger')
// Debounce: a second immediate run must not trigger twice.
cmd.resolve({}).run()
await new Promise((resolve) => setTimeout(resolve, 500))
assert.equal(hostCalls.length, before + 1)
console.log('SHORTCUT PASSED', cmd.id)

// DOM fallback: Ctrl+Shift+D keydown (after debounce window) triggers too.
assert.equal(typeof windowListeners.get('keydown'), 'function')
await new Promise((resolve) => setTimeout(resolve, 700))
const beforeDom = hostCalls.length
let prevented = false
windowListeners.get('keydown')({ ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, code: 'KeyD', repeat: false, preventDefault() { prevented = true }, stopPropagation() {} })
await new Promise((resolve) => setTimeout(resolve, 500))
assert.equal(prevented, true)
assert.equal(hostCalls.length, beforeDom + 1)
assert.equal(hostCalls[hostCalls.length - 1].op, 'trigger')
console.log('DOM FALLBACK PASSED')

// Host meta was loaded at apply time (status call).
assert.ok(hostCalls.some((c) => c.op === 'status'), 'apply loads host status')
console.log('META LOAD PASSED')

// No shortcuts service -> apply still registers slots without throwing.
let regs2 = 0
exports.apply({ slots: { inject(n, f) { f() }, register() { regs2++; return () => {} } } })
assert.equal(regs2, 3)
console.log('NO-SHORTCUTS FALLBACK PASSED')

// No pluginNavigation -> right click is a no-op (openPluginConfig default).
assert.equal(typeof exports.WeTypeVoiceButton, 'function')
console.log('CLIENT ALL PASSED')
