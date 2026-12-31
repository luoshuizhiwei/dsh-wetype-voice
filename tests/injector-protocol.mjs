// Protocol and lifecycle tests for lib/injector.js.
// Run with any Node >= 20:  node tests/injector-protocol.mjs
//
// The portable part (allow-list validation, guard tokens) runs everywhere.
// The PowerShell part (PARSE protocol, guard SKIP, helper generations) only
// runs on Windows and never presses a real key: SEND is only ever called with
// an allow-list that cannot match, so the helper answers SKIP before SendInput.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const pkgRoot = process.argv[2] || join(import.meta.dirname, '..')
const { HotkeyInjector, validateAllowProcesses } = await import(pathToFileURL(join(pkgRoot, 'lib', 'injector.js')).href)
const scriptPath = join(pkgRoot, 'lib', 'injector.ps1')
const logs = []
const log = (message) => logs.push(message)

// --- allow-list validation (all platforms) --------------------------------
assert.deepEqual(validateAllowProcesses(['  notepad.exe  ', '', '   ', 'calc.exe']), { ok: true, value: ['notepad.exe', 'calc.exe'] })
assert.deepEqual(validateAllowProcesses([]), { ok: true, value: [] })
assert.equal(validateAllowProcesses('notepad.exe').ok, false)
assert.equal(validateAllowProcesses([42]).ok, false)
for (const bad of [['a|b'], ['a;b'], ['a\rb'], ['a\nb'], ['a\nb.exe'], ['x'.repeat(261)]]) {
  const checked = validateAllowProcesses(bad)
  assert.equal(checked.ok, false, `should reject ${JSON.stringify(bad).slice(0, 40)}`)
  assert.match(checked.error, /allowProcesses/)
}
assert.equal(validateAllowProcesses(['x'.repeat(260)]).ok, true)
assert.equal(validateAllowProcesses(Array.from({ length: 64 }, (_, i) => `p${i}.exe`)).ok, true)
assert.equal(validateAllowProcesses(Array.from({ length: 65 }, (_, i) => `p${i}.exe`)).ok, false)
console.log('ok validateAllowProcesses')

// --- guard tokens (all platforms) -----------------------------------------
const guarded = new HotkeyInjector({ scriptPath, expectedExeName: 'DeepSeek Harness.exe' })
assert.equal(guarded.guardFor('auto', []), 'auto:DeepSeek Harness.exe')
assert.equal(guarded.guardFor(undefined, []), 'auto:DeepSeek Harness.exe')
assert.equal(guarded.guardFor('any', ['ignored.exe']), 'any')
assert.equal(guarded.guardFor('list', []), 'list:')
assert.equal(guarded.guardFor('list', ['  notepad.exe ', '', 'calc.exe']), 'list:notepad.exe;calc.exe')
assert.throws(() => guarded.guardFor('list', ['bad;name']), /allowProcesses/)
assert.throws(() => guarded.guardFor('list', ['bad|name']), /allowProcesses/)
assert.throws(() => guarded.guardFor('list', ['x'.repeat(261)]), /allowProcesses/)
assert.throws(() => guarded.guardFor('list', Array.from({ length: 65 }, (_, i) => `p${i}.exe`)), /allowProcesses/)
const unguarded = new HotkeyInjector({ scriptPath })
assert.equal(unguarded.guardFor(undefined, []), 'any')
assert.equal(unguarded.guardFor('auto', []), 'any')
// Invalid input is rejected before any helper is spawned.
const rejected = await guarded.send({ hotkey: 'f1', guard: 'list', allowProcesses: ['bad;name'] })
assert.equal(rejected.ok, false)
assert.equal(rejected.code, 'ERR')
assert.match(rejected.detail, /allowProcesses/)
const badChord = await guarded.send({ hotkey: 'f1|evil' })
assert.equal(badChord.ok, false)
assert.equal(badChord.code, 'ERR')
console.log('ok guardFor / send validation')

// --- PowerShell protocol (Windows only) -----------------------------------
if (process.platform !== 'win32') {
  console.log('skip PowerShell protocol tests (not Windows)')
} else {
  // 1) The real helper: PARSE never calls SendInput.
  const injector = new HotkeyInjector({ scriptPath, log })
  try {
    const f1 = await injector.parse('f1')
    assert.equal(f1.ok, true, `PARSE|f1 -> ${f1.detail}`)
    assert.equal(f1.detail, 'OK|f1')
    const chord = await injector.parse('ctrl+win')
    assert.equal(chord.ok, true, `PARSE|ctrl+win -> ${chord.detail}`)
    assert.equal(chord.detail, 'OK|ctrl+win')
    const left = await injector.parse('lctrl+f1')
    assert.equal(left.ok, true, `PARSE|lctrl+f1 -> ${left.detail}`)
    const bogus = await injector.parse('ctrl+bogus')
    assert.equal(bogus.ok, false)
    assert.equal(bogus.code, 'ERR')
    assert.match(bogus.detail, /unknown key 'bogus'/)
    const hyper = await injector.parse('hyper+space')
    assert.equal(hyper.ok, false)
    assert.equal(hyper.code, 'ERR')
    assert.match(hyper.detail, /unknown modifier 'hyper'/)
    const empty = await injector.parse('')
    assert.equal(empty.ok, false)
    assert.equal(empty.code, 'ERR')
    console.log('ok PARSE f1 / ctrl+win / ctrl+bogus / hyper+space')

    // SEND with an allow-list that cannot match must answer SKIP and never
    // reach SendInput. An empty list stays "list:" and also SKIPs (never auto).
    const skipped = await injector.send({ hotkey: 'f1', guard: 'list', allowProcesses: ['dsh-wetype-voice-test-not-running.exe'], leadMs: 0 })
    assert.equal(skipped.ok, false, `SEND list guard -> ${skipped.detail}`)
    assert.equal(skipped.code, 'SKIP')
    const emptyList = await injector.send({ hotkey: 'f1', guard: 'list', allowProcesses: [], leadMs: 0 })
    assert.equal(emptyList.ok, false, `SEND empty list -> ${emptyList.detail}`)
    assert.equal(emptyList.code, 'SKIP')
    console.log('ok SEND guard SKIP (no key pressed)')

    assert.equal(await injector.ping(), 'READY|1')
    const st = await injector.state('语音')
    assert.equal(st.ok, true, `STATE -> ${st.detail}`)
    assert.equal(typeof st.listening, 'boolean')
    console.log('ok ping / state')
  } finally {
    injector.dispose()
  }

  // 2) A fake helper to exercise generations, timeouts and dispose without
  //    touching the real injector.
  const temp = mkdtempSync(join(tmpdir(), 'wetype-injector-test-'))
  const fake = join(temp, 'fake-injector.ps1')
  writeFileSync(fake, [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    'function Write-Line { param([string] $Text) [Console]::Out.WriteLine($Text); [Console]::Out.Flush() }',
    "Write-Line 'READY|1'",
    'while ($true) {',
    '  $line = [Console]::In.ReadLine()',
    '  if ($null -eq $line) { break }',
    '  $line = $line.Trim()',
    "  if ($line -eq '') { continue }",
    "  if ($line -eq 'QUIT') { Write-Line 'BYE'; break }",
    "  if ($line -eq 'PING') { Write-Line 'READY|1'; continue }",
    "  if ($line -eq 'PARSE|slow') { Start-Sleep -Milliseconds 700; Write-Line 'OK|slow'; continue }",
    "  if ($line -eq 'PARSE|hang') { Start-Sleep -Seconds 30; Write-Line 'OK|hang'; continue }",
    "  if ($line -eq 'PARSE|die') { exit 7 }",
    "  if ($line -like 'PARSE|*') { Write-Line ('OK|' + $line.Substring(6)); continue }",
    "  Write-Line ('ERR|unknown ' + $line)",
    '}',
  ].join('\n'), 'utf8')
  try {
    // Missing shell falls back to the next candidate (pwsh -> powershell).
    const fast = new HotkeyInjector({
      scriptPath: fake,
      log,
      // Cold Windows PowerShell startup can take longer than a second on a
      // busy CI runner; use a generous READY timeout for the fallback check.
      timeoutMs: 15000,
      shells: ['definitely-not-a-real-shell-xyz', 'powershell'],
    })
    try {
      const first = await fast.parse('f1')
      assert.equal(first.ok, true, `fallback shell -> ${first.detail}`)
      assert.equal(first.detail, 'OK|f1')
      // Now make the same helper enforce the short timeout used by the
      // timeout/generation assertions below.
      fast.timeoutMs = 400

      // A timeout kills the helper and fails every pending command.
      const slow = fast.parse('slow')
      const queued = fast.parse('f2')
      const [slowResult, queuedResult] = await Promise.all([slow, queued])
      assert.equal(slowResult.ok, false)
      assert.match(slowResult.detail, /timeout after 400ms/)
      assert.equal(queuedResult.ok, false, `queued command must fail with the helper: ${queuedResult.detail}`)
      assert.match(queuedResult.detail, /timeout after 400ms/)

      // The next command gets its own helper and its own answer, never the
      // late "OK|slow" from the killed generation.
      // Cold PowerShell startup after a kill also needs more than 400 ms.
      fast.timeoutMs = 4000
      const next = await fast.parse('f3')
      assert.equal(next.ok, true, `after timeout -> ${next.detail}`)
      assert.equal(next.detail, 'OK|f3')
      await new Promise((done) => setTimeout(done, 900))
      const afterExit = await fast.parse('f4')
      assert.equal(afterExit.ok, true, `after old exit -> ${afterExit.detail}`)
      assert.equal(afterExit.detail, 'OK|f4')
      assert.equal(await fast.ping(), 'READY|1')
      console.log('ok timeout resets helper, fails pending, no late-response reuse')

      // A helper that dies fails pending commands and is respawned on demand.
      const died = await fast.parse('die')
      assert.equal(died.ok, false, `dying helper -> ${died.detail}`)
      assert.match(died.detail, /injector exited/)
      const revived = await fast.parse('f5')
      assert.equal(revived.ok, true, `after exit -> ${revived.detail}`)
      assert.equal(revived.detail, 'OK|f5')
      console.log('ok exit fails pending and respawns')
    } finally {
      fast.dispose()
    }

    // dispose fails pending commands and refuses new ones.
    const disposable = new HotkeyInjector({ scriptPath: fake, log, timeoutMs: 5000, shells: ['powershell'] })
    assert.equal(await disposable.ping(), 'READY|1')
    const hanging = disposable.parse('hang')
    await new Promise((done) => setTimeout(done, 150))
    disposable.dispose()
    const failed = await hanging
    assert.equal(failed.ok, false, `dispose -> ${failed.detail}`)
    assert.match(failed.detail, /disposed/)
    const afterDispose = await disposable.send({ hotkey: 'f1' })
    assert.equal(afterDispose.ok, false)
    assert.match(afterDispose.detail, /disposed/)
    console.log('ok dispose fails pending and refuses commands')
  } finally {
    // dispose() gives the helper a short grace period to exit; Windows keeps
    // the temp directory locked until then. Wait and retry the cleanup.
    await new Promise((done) => setTimeout(done, 600))
    rmSync(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
  }
}

console.log('INJECTOR PROTOCOL PASSED')
