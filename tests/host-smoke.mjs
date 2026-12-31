// Host-level smoke test for @luoshuizhiwei/dsh-wetype-voice.
// Run with any Node >= 20:  node tests/host-smoke.mjs
// On Windows the real PowerShell injector + installed WeType are exercised too;
// on other platforms (or a machine without WeType) only the portable parts run.
// The injector is only ever asked to press a chord under a guard that cannot
// match the foreground process, so the helper answers SKIP and no real key is
// sent to the user's foreground window.
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const mod = await import(pathToFileURL(join(pkgRoot, 'lib', 'index.js')).href)
const cleanups = []
const logs = []
let route
const ctx = {
  logger: { info(message) { logs.push(String(message)) }, warn() {}, error() {} },
  webServer: {
    register(options) {
      route = options
      return () => {}
    },
  },
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') cleanups.push(dispose)
    return dispose
  },
}

const temp = mkdtempSync(join(tmpdir(), 'dsh-wetype-voice-test-'))
// Nested on purpose: the first save must create the parent directories.
const overrideFile = join(temp, 'nested', 'config', 'wetype-voice.json')
const NOT_RUNNING = 'dsh-wetype-voice-test-not-running.exe'
try {
  mod.apply(ctx, { overrideFile })
  assert.equal(route.path, '/wetype/api')
  assert.equal(route.kind, 'exact')
  assert.equal(route.auth, 'anonymous')
  assert.equal(typeof route.handler, 'function')

  const server = http.createServer((req, res) => route.handler(req, res))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const call = async (body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}/wetype/api`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    let json
    try { json = await response.json() } catch { json = undefined }
    return { status: response.status, json }
  }
  const rawCallTo = (targetPort, body, headers) => new Promise((resolve, reject) => {
    const payload = JSON.stringify(body)
    const req = http.request({
      host: '127.0.0.1',
      port: targetPort,
      path: '/wetype/api',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload), ...headers },
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        let json
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { json = undefined }
        resolve({ status: res.statusCode, json })
      })
    })
    req.on('error', reject)
    req.end(payload)
  })
  const rawCall = (body, headers) => rawCallTo(port, body, headers)
  try {
    let r = await call({ op: 'status' })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.hotkey, 'lctrl+f1')
    assert.equal(r.json.injectMode, 'scan')
    assert.equal(r.json.guard, 'auto')
    assert.equal(r.json.overrideFile, overrideFile)
    assert.equal(r.json.busy, null)
    assert.deepEqual(r.json.configWarnings, [])
    assert.equal(typeof r.json.weType.installed, 'boolean')
    const hasWeType = process.platform === 'win32' && r.json.weType.installed === true
    if (hasWeType) assert.match(r.json.weType.version, /^\d+(\.\d+)+$/) // WeType auto-updates; don't pin a version
    console.log('ok status', JSON.stringify({ hotkey: r.json.hotkey, weType: r.json.weType, hasWeType }))

    // --- probeWeType: an existing but empty root must not hide a later one ---
    {
      const envKeys = ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'LOCALAPPDATA']
      const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
      const probeRoot = join(temp, 'probe')
      const emptyRoot = join(probeRoot, 'empty')
      const realRoot = join(probeRoot, 'real')
      const otherEmpty = join(probeRoot, 'other-empty')
      mkdirSync(join(emptyRoot, 'Tencent', 'WeType'), { recursive: true })
      mkdirSync(join(otherEmpty, 'Tencent', 'WeType'), { recursive: true })
      mkdirSync(join(realRoot, 'Tencent', 'WeType', '3.0.4.27'), { recursive: true })
      mkdirSync(join(realRoot, 'Tencent', 'WeType', '3.0.10.1'), { recursive: true })
      try {
        process.env.ProgramFiles = emptyRoot
        process.env['ProgramFiles(x86)'] = emptyRoot
        process.env.ProgramW6432 = realRoot
        process.env.LOCALAPPDATA = otherEmpty
        const found = mod.probeWeType()
        assert.equal(found.installed, true)
        assert.equal(found.root, join(realRoot, 'Tencent', 'WeType'))
        assert.equal(found.version, '3.0.10.1') // numeric sort, not string sort
        process.env.ProgramW6432 = otherEmpty
        process.env.LOCALAPPDATA = emptyRoot
        const missing = mod.probeWeType()
        assert.equal(missing.installed, false)
        assert.equal(missing.root, null)
        assert.equal(missing.version, null)
      } finally {
        for (const key of envKeys) {
          if (saved[key] === undefined) delete process.env[key]
          else process.env[key] = saved[key]
        }
      }
      console.log('ok probeWeType skips empty roots and sorts versions numerically')
    }

    // --- Windows-only: real PowerShell injector + installed WeType --------
    if (process.platform === 'win32') {
      r = await call({ op: 'probe' })
      assert.equal(r.json.ok, true)
      assert.equal(r.json.weType.installed, hasWeType)
      console.log('ok probe', r.json.weType.version)

      r = await call({ op: 'state' })
      assert.equal(r.json.ok, true)
      assert.equal(typeof r.json.listening, 'boolean')
      console.log('ok state', JSON.stringify({ listening: r.json.listening }))

      r = await call({ op: 'ping' })
      assert.equal(r.json.ok, true)
      console.log('ok ping', r.json.detail)
    } else {
      // state() must pass the helper's failure through as ok:false + error,
      // so the client can tell "not listening" from "could not ask".
      r = await call({ op: 'state' })
      assert.equal(r.status, 400)
      assert.equal(r.json.ok, false)
      assert.equal(typeof r.json.error, 'string')
      assert.equal(r.json.listening, false)
      console.log('ok state failure surfaced as ok:false (not Windows)')
      console.log('skip probe/state/ping (not Windows)')
    }

    // detect must reject oversized candidates before touching the injector.
    r = await call({ op: 'detect', candidates: ['x'.repeat(65)] })
    assert.equal(r.status, 400)
    assert.equal(r.json.ok, false)
    assert.match(r.json.error, /no valid candidate/)
    console.log('ok detect rejects invalid candidates without sending')

    r = await call({ op: 'save', hotkey: 'ralt+space', injectMode: 'scan', guard: 'auto', allowProcesses: [], leadMs: 60 })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(JSON.parse(readFileSync(overrideFile, 'utf8')).hotkey, 'ralt+space')
    r = await call({ op: 'status' })
    assert.equal(r.json.hotkey, 'ralt+space')
    console.log('ok save/override -> ralt+space')

    r = await call({ op: 'save', hotkey: 'ctrl+win', injectMode: 'scan', guard: 'auto', allowProcesses: [], leadMs: 60 })
    assert.equal(r.json.ok, true)
    r = await call({ op: 'status' })
    assert.equal(r.json.hotkey, 'ctrl+win')
    console.log('ok save -> ctrl+win')

    // Cross-site browser request (Origin present) must be rejected even from loopback.
    r = await call({ op: 'status' }, { origin: 'https://evil.example' })
    assert.equal(r.status, 403)
    assert.equal(r.json.ok, false)
    console.log('ok cross-origin rejected')

    // Opaque origin from a sandboxed page must be rejected.
    r = await call({ op: 'status' }, { origin: 'null' })
    assert.equal(r.status, 403)
    console.log('ok opaque origin rejected')

    // Same-origin browser request is allowed.
    r = await call({ op: 'status' }, { origin: `http://127.0.0.1:${port}` })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    console.log('ok same-origin accepted')

    // A cross-site Referer without Origin is rejected.
    r = await call({ op: 'status' }, { referer: 'https://evil.example/page' })
    assert.equal(r.status, 403)
    console.log('ok cross-site referer rejected')

    // A remote Host header (DNS rebinding) is rejected even when Origin matches it.
    r = await rawCall({ op: 'status' }, { host: 'evil.example', origin: 'http://evil.example' })
    assert.equal(r.status, 403)
    assert.equal(r.json.ok, false)
    r = await rawCall({ op: 'status' }, { host: '192.168.1.10:1234' })
    assert.equal(r.status, 403)
    r = await rawCall({ op: 'status' }, { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    console.log('ok non-local Host rejected, local Host accepted')

    // "both" was removed: sending the same chord twice would toggle WeType off again.
    r = await call({ op: 'save', hotkey: 'lctrl+f1', injectMode: 'both', guard: 'auto', allowProcesses: [], leadMs: 60 })
    assert.equal(r.status, 400)
    assert.equal(r.json.ok, false)
    console.log('ok injectMode both rejected')

    // Unknown op returns a 400 payload, not a crash.
    r = await call({ op: 'nope' })
    assert.equal(r.status, 400)
    assert.equal(r.json.ok, false)
    console.log('ok unknown op')

    // Invalid JSON gets a generic 400 that leaks no filesystem path.
    {
      const response = await fetch(`http://127.0.0.1:${port}/wetype/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      })
      assert.equal(response.status, 400)
      const json = await response.json()
      assert.equal(json.ok, false)
      assert.equal(json.error, 'invalid JSON body')
      assert.ok(!json.error.includes(temp) && !/[A-Za-z]:\\/.test(json.error))
      console.log('ok invalid JSON body')
    }

    // Oversized body is rejected with 413 and the route keeps working.
    {
      const response = await fetch(`http://127.0.0.1:${port}/wetype/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op: 'status', pad: 'x'.repeat(9000) }),
      })
      assert.equal(response.status, 413)
      const json = await response.json()
      assert.equal(json.ok, false)
      assert.equal(json.error, 'request body too large')
      console.log('ok oversized body rejected')
    }

    // A client that aborts mid-body must not take the route down.
    {
      await new Promise((resolve) => {
        const req = http.request({
          host: '127.0.0.1',
          port,
          path: '/wetype/api',
          method: 'POST',
          headers: { 'content-type': 'application/json', 'content-length': 1000 },
        }, () => resolve())
        req.on('error', () => resolve())
        req.write('{"op":"sta')
        setTimeout(() => { req.destroy(); resolve() }, 50)
      })
      await new Promise((resolve) => setTimeout(resolve, 150))
      r = await call({ op: 'status' })
      assert.equal(r.status, 200)
      assert.equal(r.json.ok, true)
      console.log('ok aborted request does not break the route')
    }

    // --- round 3: auto-send settings + verified/versionChanged ------------
    r = await call({ op: 'status' })
    assert.equal(r.json.autoSend, false)
    assert.equal(r.json.autoSendDelayMs, 600)
    assert.equal(r.json.versionChanged, false)
    if (hasWeType) assert.ok(r.json.verified && r.json.verified.version === r.json.weType.version)
    console.log('ok round3 defaults', JSON.stringify({ autoSend: r.json.autoSend, autoSendDelayMs: r.json.autoSendDelayMs, verified: r.json.verified && r.json.verified.version }))

    r = await call({ op: 'save', autoSend: true, autoSendDelayMs: 500 })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    r = await call({ op: 'status' })
    assert.equal(r.json.autoSend, true)
    assert.equal(r.json.autoSendDelayMs, 500)
    console.log('ok autoSend saved')

    r = await call({ op: 'save', autoSendDelayMs: 9999 })
    assert.equal(r.status, 400)
    r = await call({ op: 'save', autoSend: 'yes' })
    assert.equal(r.status, 400)
    r = await call({ op: 'save', autoSendDelayMs: -1 })
    assert.equal(r.status, 400)
    console.log('ok autoSend validation')

    // awayDup: how to handle WeType re-sending text after a window round-trip.
    r = await call({ op: 'status' })
    assert.equal(r.json.awayDup, 'fix')
    r = await call({ op: 'save', awayDup: 'warn' })
    assert.equal(r.json.ok, true)
    r = await call({ op: 'status' })
    assert.equal(r.json.awayDup, 'warn')
    r = await call({ op: 'save', awayDup: 'nope' })
    assert.equal(r.status, 400)
    assert.equal(r.json.ok, false)
    r = await call({ op: 'save', awayDup: 'off' })
    assert.equal(r.json.ok, true)
    r = await call({ op: 'save', awayDup: 'fix' })
    assert.equal(r.json.ok, true)
    console.log('ok awayDup default/save/validation')

    // sound / history: defaults, validation, and the local-only history ops.
    {
      r = await call({ op: 'status' })
      assert.equal(r.json.sound, false, 'sound is off by default')
      assert.equal(r.json.history, true, 'local history is on by default')
      r = await call({ op: 'save', sound: true })
      assert.equal(r.json.ok, true)
      r = await call({ op: 'status' })
      assert.equal(r.json.sound, true)
      r = await call({ op: 'save', sound: 'yes' })
      assert.equal(r.status, 400)
      assert.equal(r.json.ok, false)
      r = await call({ op: 'save', sound: false })
      assert.equal(r.json.ok, true)
      r = await call({ op: 'save', history: 'nope' })
      assert.equal(r.status, 400)

      r = await call({ op: 'history' })
      assert.equal(r.json.ok, true)
      assert.deepEqual(r.json.entries, [])
      r = await call({ op: 'historyAdd', text: '第一条听写' })
      assert.equal(r.json.ok, true)
      assert.equal(r.json.entries.length, 1)
      assert.equal(r.json.entries[0].text, '第一条听写')
      assert.equal(r.json.entries[0].chars, 5)
      r = await call({ op: 'historyAdd', text: '第二条听写' })
      assert.equal(r.json.entries[0].text, '第二条听写')
      r = await call({ op: 'historyAdd', text: '第二条听写' })
      assert.equal(r.json.entries.length, 2, 'consecutive duplicate is not recorded twice')
      r = await call({ op: 'historyAdd', text: '' })
      assert.equal(r.status, 400)
      for (let i = 0; i < 25; i += 1) await call({ op: 'historyAdd', text: `第 ${i} 条` })
      r = await call({ op: 'history' })
      assert.equal(r.json.entries.length, 20, 'history keeps at most 20 entries')
      assert.equal(r.json.entries[0].text, '第 24 条', 'newest entry first')
      assert.ok(existsSync(join(temp, 'nested', 'config', 'wetype-voice-history.json')), 'history is stored next to the settings file')

      r = await call({ op: 'save', history: false })
      assert.equal(r.json.ok, true)
      r = await call({ op: 'historyAdd', text: '关了以后' })
      assert.equal(r.json.skipped, true, 'historyAdd is skipped when history is off')
      r = await call({ op: 'history' })
      assert.equal(r.json.entries.length, 20, 'existing entries stay readable when history is off')
      r = await call({ op: 'historyClear' })
      assert.equal(r.json.ok, true)
      assert.deepEqual(r.json.entries, [])
      r = await call({ op: 'history' })
      assert.deepEqual(r.json.entries, [])
      r = await call({ op: 'save', history: true })
      assert.equal(r.json.ok, true)
      console.log('ok sound/history defaults, validation and local history ops')
    }

    // --- round 4: the helper validates a hotkey chord before it is written --
    if (process.platform === 'win32') {
      const before = readFileSync(overrideFile, 'utf8')
      r = await call({ op: 'save', hotkey: 'ctrl+bogus' })
      assert.equal(r.status, 400)
      assert.equal(r.json.ok, false)
      assert.match(r.json.error, /^invalid hotkey: /)
      assert.match(r.json.error, /unknown key 'bogus'/)
      assert.equal(readFileSync(overrideFile, 'utf8'), before, 'invalid hotkey must not touch the file')
      r = await call({ op: 'setHotkey', hotkey: 'hyper+space' })
      assert.equal(r.status, 400)
      assert.equal(r.json.ok, false)
      assert.match(r.json.error, /^invalid hotkey: /)
      assert.match(r.json.error, /unknown modifier 'hyper'/)
      assert.equal(readFileSync(overrideFile, 'utf8'), before, 'invalid hotkey must not touch the file')
      // A valid chord still saves; PARSE never presses a key.
      r = await call({ op: 'setHotkey', hotkey: 'ralt+space' })
      assert.equal(r.status, 200)
      assert.equal(r.json.ok, true)
      assert.equal(JSON.parse(readFileSync(overrideFile, 'utf8')).hotkey, 'ralt+space')
      assert.equal((await call({ op: 'status' })).json.hotkey, 'ralt+space')
      console.log('ok invalid hotkey rejected before writing (PARSE, no key pressed)')
    } else {
      console.log('skip invalid hotkey PARSE check (not Windows)')
    }

    // --- allowProcesses validation shared by save / setGuard / settings ---
    for (const bad of [['a|b'], ['a;b'], ['a\nb'], ['a\rb'], ['x'.repeat(261)]]) {
      r = await call({ op: 'save', guard: 'auto', allowProcesses: bad })
      assert.equal(r.status, 400, `save should reject ${JSON.stringify(bad).slice(0, 40)}`)
      assert.equal(r.json.ok, false)
      assert.match(r.json.error, /allowProcesses/)
    }
    r = await call({ op: 'save', guard: 'auto', allowProcesses: Array.from({ length: 65 }, (_, i) => `p${i}.exe`) })
    assert.equal(r.status, 400)
    r = await call({ op: 'save', guard: 'auto', allowProcesses: Array.from({ length: 64 }, (_, i) => `p${i}.exe`) })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.settings.allowProcesses.length, 64)
    r = await call({ op: 'save', guard: 'auto', allowProcesses: ['  notepad.exe  ', '', 'calc.exe'] })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.settings.allowProcesses, ['notepad.exe', 'calc.exe'])
    console.log('ok allowProcesses validation (chars / length / count / trim)')

    // guard=list with an empty list is rejected, never widened to auto.
    r = await call({ op: 'save', guard: 'list', allowProcesses: [] })
    assert.equal(r.status, 400)
    assert.match(r.json.error, /allowProcesses/)
    r = await call({ op: 'save', guard: 'list', allowProcesses: ['  notepad.exe '] })
    assert.equal(r.status, 200)
    r = await call({ op: 'status' })
    assert.equal(r.json.guard, 'list')
    assert.deepEqual(r.json.allowProcesses, ['notepad.exe'])
    r = await call({ op: 'setGuard', guard: 'list', allowProcesses: [] })
    assert.equal(r.status, 400)
    r = await call({ op: 'setGuard', guard: 'list', allowProcesses: ['bad|name'] })
    assert.equal(r.status, 400)
    r = await call({ op: 'setGuard', guard: 'list', allowProcesses: ['  notepad.exe ', 'calc.exe'] })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json.allowProcesses, ['notepad.exe', 'calc.exe'])
    r = await call({ op: 'setGuard', guard: 'auto' })
    assert.equal(r.status, 200)
    assert.equal(r.json.guard, 'auto')
    console.log('ok guard=list requires a non-empty allow-list')

    // A hand-edited invalid allow-list is ignored by settings() and never
    // reaches the injector (guard=list + [] stays "list:", which SKIPs).
    {
      const doc = JSON.parse(readFileSync(overrideFile, 'utf8'))
      doc.guard = 'list'
      doc.allowProcesses = ['bad;name', 'a|b']
      writeFileSync(overrideFile, JSON.stringify(doc, null, 2), 'utf8')
      r = await call({ op: 'status' })
      assert.equal(r.status, 200)
      assert.equal(r.json.ok, true)
      assert.deepEqual(r.json.allowProcesses, [])
      r = await call({ op: 'save', guard: 'auto', allowProcesses: [] })
      assert.equal(r.json.ok, true)
      console.log('ok settings() ignores an invalid allow-list in the override file')
    }

    // --- single-flight trigger / start / stop ------------------------------
    r = await call({ op: 'save', guard: 'list', allowProcesses: [NOT_RUNNING] })
    assert.equal(r.json.ok, true)
    const triggersBefore = (await call({ op: 'status' })).json.triggers
    const burst = await Promise.all([0, 1, 2, 3].map(() => call({ op: 'trigger' })))
    const busyCount = burst.filter((item) => item.status === 409).length
    for (const item of burst) {
      if (item.status === 409) {
        assert.equal(item.json.ok, false)
        assert.equal(item.json.code, 'BUSY')
      } else {
        assert.equal(item.status, 400)
        assert.equal(item.json.ok, false)
        assert.ok(['SKIP', 'ERR'].includes(item.json.code), `unexpected code ${item.json.code}`)
      }
    }
    if (process.platform === 'win32') {
      assert.ok(busyCount >= 1, `expected a 409 BUSY, got ${burst.map((item) => item.status).join(',')}`)
    }
    assert.equal((await call({ op: 'status' })).json.triggers, triggersBefore)
    console.log('ok concurrent trigger -> BUSY', burst.map((item) => item.status).join(','))

    // detect shares the same single-flight lock as trigger.
    const pair = await Promise.all([call({ op: 'trigger' }), call({ op: 'detect' })])
    for (const item of pair) {
      if (item.status === 409) {
        assert.equal(item.json.ok, false)
        assert.equal(item.json.code, 'BUSY')
      } else {
        assert.equal(item.status, 400)
        assert.equal(item.json.ok, false)
      }
    }
    if (process.platform === 'win32') {
      assert.ok(
        pair.some((item) => item.status === 409 && item.json.code === 'BUSY'),
        `expected trigger/detect to exclude each other: ${pair.map((item) => item.status).join(',')}`,
      )
    }
    console.log('ok trigger/detect are mutually exclusive', pair.map((item) => item.status).join(','))

    // stop when nothing is listening: no-op success, no chord pressed.
    r = await call({ op: 'stop' })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.noop, true)
    assert.equal(r.json.wasListening, false)
    assert.equal(r.json.listening, false)
    console.log('ok stop while not listening is a no-op')

    // start when not listening does press the chord; the impossible allow-list
    // makes the helper answer SKIP, so no real key reaches the foreground.
    r = await call({ op: 'start' })
    assert.equal(r.status, 400)
    assert.equal(r.json.ok, false)
    assert.equal(r.json.code, process.platform === 'win32' ? 'SKIP' : 'ERR')
    assert.equal(r.json.wasListening, false)
    console.log('ok start presses the chord (guard SKIP, no key sent)')

    r = await call({ op: 'save', guard: 'auto', allowProcesses: [] })
    assert.equal(r.json.ok, true)

    // --- corrupt override is preserved, then replaced atomically ----------
    {
      const garbage = '{ this is not json'
      writeFileSync(overrideFile, garbage, 'utf8')
      // status still answers (falls back to defaults) instead of crashing.
      r = await call({ op: 'status' })
      assert.equal(r.status, 200)
      assert.equal(r.json.ok, true)
      assert.equal(r.json.hotkey, 'lctrl+f1')
      // The corrupt file is reported instead of silently falling back.
      assert.ok(Array.isArray(r.json.configWarnings))
      assert.ok(r.json.configWarnings.some((w) => w.includes('损坏')), `expected a corrupt-config warning: ${JSON.stringify(r.json.configWarnings)}`)
      const loggedCorrupt = logs.filter((line) => line.includes('损坏')).length
      assert.equal(loggedCorrupt, 1, `corrupt-config warning should be logged once, got ${loggedCorrupt}`)
      r = await call({ op: 'status' })
      assert.equal(logs.filter((line) => line.includes('损坏')).length, loggedCorrupt, 'polling status must not re-log the warning')
      assert.ok(r.json.configWarnings.some((w) => w.includes('损坏')))
      r = await call({ op: 'save', hotkey: 'ctrl+win' })
      assert.equal(r.status, 200)
      assert.equal(r.json.ok, true)
      const doc = JSON.parse(readFileSync(overrideFile, 'utf8'))
      assert.equal(doc.hotkey, 'ctrl+win')
      if (hasWeType) {
        // patch + verified land in the same single write.
        assert.ok(doc.verified && doc.verified.hotkey === 'ctrl+win')
        assert.match(doc.verified.version, /^\d+(\.\d+)+$/)
      }
      const files = readdirSync(dirname(overrideFile))
      const backups = files.filter((name) => name.includes('.corrupt-'))
      assert.equal(backups.length, 1, `expected one corrupt backup, got ${files.join(', ')}`)
      assert.equal(readFileSync(join(dirname(overrideFile), backups[0]), 'utf8'), garbage)
      assert.equal(files.filter((name) => name.includes('.tmp-')).length, 0, 'no temp files left behind')
      assert.deepEqual((await call({ op: 'status' })).json.configWarnings, [])
      console.log('ok corrupt override preserved as .corrupt-* and rewritten atomically')
    }

    // --- round 4: invalid hand-edited fields are ignored and reported ------
    {
      const doc = JSON.parse(readFileSync(overrideFile, 'utf8'))
      Object.assign(doc, { hotkey: 123, injectMode: 42, guard: 'nope', leadMs: 999999, autoSendDelayMs: 'fast', awayDup: 'bad' })
      writeFileSync(overrideFile, JSON.stringify(doc, null, 2), 'utf8')
      r = await call({ op: 'status' })
      assert.equal(r.status, 200)
      assert.equal(r.json.ok, true)
      assert.equal(r.json.hotkey, 'lctrl+f1')
      assert.equal(r.json.injectMode, 'scan')
      assert.equal(r.json.guard, 'auto')
      assert.equal(r.json.leadMs, 60)
      assert.equal(r.json.autoSendDelayMs, 600)
      assert.equal(r.json.awayDup, 'fix')
      assert.ok(Array.isArray(r.json.configWarnings))
      for (const key of ['hotkey', 'injectMode', 'guard', 'leadMs', 'autoSendDelayMs', 'awayDup']) {
        assert.ok(r.json.configWarnings.some((w) => w.includes(key)), `expected a warning for ${key}: ${JSON.stringify(r.json.configWarnings)}`)
      }
      assert.equal(r.json.configWarnings.length, 6)
      // Polling status must not repeat the same warnings in the log.
      const loggedLead = logs.filter((line) => line.includes('配置项 leadMs')).length
      assert.equal(loggedLead, 1, `config warning should be logged once, got ${loggedLead}`)
      r = await call({ op: 'status' })
      assert.equal(logs.filter((line) => line.includes('配置项 leadMs')).length, loggedLead, 'polling status must not re-log the warning')
      assert.equal(r.json.configWarnings.length, 6)

      // A save patches only its own fields: the bad hand edits stay ignored.
      r = await call({ op: 'save', awayDup: 'warn' })
      assert.equal(r.status, 200)
      assert.equal(r.json.ok, true)
      r = await call({ op: 'status' })
      assert.equal(r.json.awayDup, 'warn')
      assert.equal(r.json.leadMs, 60)
      assert.ok(r.json.configWarnings.some((w) => w.includes('leadMs')))

      // A clean config produces no warnings.
      writeFileSync(overrideFile, JSON.stringify({
        hotkey: 'ctrl+win',
        injectMode: 'scan',
        guard: 'auto',
        allowProcesses: [],
        leadMs: 60,
        autoSend: false,
        autoSendDelayMs: 600,
        awayDup: 'fix',
      }, null, 2), 'utf8')
      r = await call({ op: 'status' })
      assert.equal(r.status, 200)
      assert.equal(r.json.hotkey, 'ctrl+win')
      assert.deepEqual(r.json.configWarnings, [])
      console.log('ok invalid override fields ignored + reported, clean config has no warnings')
    }

    if (hasWeType) {
      // Simulate WeType having auto-updated: the stored verified version is older.
      const savedDoc = JSON.parse(readFileSync(overrideFile, 'utf8'))
      savedDoc.verified = { version: '3.0.0.1', hotkey: savedDoc.hotkey, at: '2026-12-18T00:00:00.000Z' }
      writeFileSync(overrideFile, JSON.stringify(savedDoc, null, 2), 'utf8')
      r = await call({ op: 'status' })
      assert.equal(r.json.versionChanged, true)
      assert.equal(r.json.verified.version, '3.0.0.1')
      console.log('ok versionChanged detected', r.json.verified.version, '->', r.json.weType.version)

      // Saving again (manual confirmation) clears the flag.
      r = await call({ op: 'save', autoSend: false, autoSendDelayMs: 600 })
      assert.equal(r.json.ok, true)
      r = await call({ op: 'status' })
      assert.equal(r.json.versionChanged, false)
      assert.equal(r.json.verified.version, r.json.weType.version)
      assert.equal(r.json.autoSend, false)
      console.log('ok save clears versionChanged')
    } else {
      console.log('skip versionChanged (WeType not installed)')
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }

  // --- round 4: trustedHosts opt-in for a named remote host ----------------
  {
    const trusted = { route: undefined }
    const trustedCtx = {
      logger: { info() {}, warn() {}, error() {} },
      webServer: {
        register(options) {
          trusted.route = options
          return () => {}
        },
      },
      effect(fn) {
        const dispose = fn()
        if (typeof dispose === 'function') cleanups.push(dispose)
        return dispose
      },
    }
    mod.apply(trustedCtx, { overrideFile: join(temp, 'trusted', 'wetype-voice.json'), trustedHosts: ['voice.example:54740'] })
    const trustedServer = http.createServer((req, res) => trusted.route.handler(req, res))
    await new Promise((resolve) => trustedServer.listen(0, '127.0.0.1', resolve))
    const trustedPort = trustedServer.address().port
    try {
      // The listed Host is accepted, but only as a same-origin request.
      let res = await rawCallTo(trustedPort, { op: 'status' }, { host: 'voice.example:54740', origin: 'http://voice.example:54740' })
      assert.equal(res.status, 200)
      assert.equal(res.json.ok, true)
      // A Host that is not listed is still rejected even with a matching Origin.
      res = await rawCallTo(trustedPort, { op: 'status' }, { host: 'evil.example', origin: 'http://evil.example' })
      assert.equal(res.status, 403)
      assert.equal(res.json.ok, false)
      // A trusted Host with a foreign Origin is still cross-origin.
      res = await rawCallTo(trustedPort, { op: 'status' }, { host: 'voice.example:54740', origin: 'http://evil.example' })
      assert.equal(res.status, 403)
      assert.equal(res.json.error, 'cross-origin request rejected')
      // Local Host keeps working without being listed.
      res = await rawCallTo(trustedPort, { op: 'status' }, { host: `127.0.0.1:${trustedPort}` })
      assert.equal(res.status, 200)
      console.log('ok trustedHosts: listed host accepted same-origin, other hosts still 403')
    } finally {
      await new Promise((resolve) => trustedServer.close(resolve))
    }
  }
  console.log('HOST SMOKE PASSED')
} finally {
  for (const dispose of cleanups.reverse()) {
    try { await dispose() } catch {}
  }
  if (existsSync(temp)) rmSync(temp, { recursive: true, force: true })
}
