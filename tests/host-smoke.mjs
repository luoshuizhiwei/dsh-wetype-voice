// Host-level smoke test for @luoshuizhiwei/dsh-wetype-voice.
// Run with any Node >= 20:  node tests/host-smoke.mjs
// On Windows the real PowerShell injector + installed WeType are exercised too;
// on other platforms (or a machine without WeType) only the portable parts run.
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const mod = await import(pathToFileURL(join(pkgRoot, 'lib', 'index.js')).href)
const cleanups = []
let route
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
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
const overrideFile = join(temp, 'wetype-voice.json')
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
  try {
    let r = await call({ op: 'status' })
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.hotkey, 'lctrl+f1')
    assert.equal(r.json.injectMode, 'scan')
    assert.equal(r.json.guard, 'auto')
    assert.equal(r.json.overrideFile, overrideFile)
    assert.equal(typeof r.json.weType.installed, 'boolean')
    const hasWeType = process.platform === 'win32' && r.json.weType.installed === true
    if (hasWeType) assert.match(r.json.weType.version, /^\d+(\.\d+)+$/) // WeType auto-updates; don't pin a version
    console.log('ok status', JSON.stringify({ hotkey: r.json.hotkey, weType: r.json.weType, hasWeType }))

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
      console.log('skip probe/state/ping (not Windows)')
    }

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
  console.log('HOST SMOKE PASSED')
} finally {
  for (const dispose of cleanups.reverse()) {
    try { await dispose() } catch {}
  }
  if (existsSync(temp)) rmSync(temp, { recursive: true, force: true })
}
