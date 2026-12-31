/**
 * @luoshuizhiwei/dsh-wetype-voice — host half (derived from shimiei/dsh-wetype-voice, MIT).
 *
 * The browser half renders a microphone button in the composer and posts to
 * `POST /wetype/api`. This half owns the machine-local part: it presses the
 * WeChat Input Method (WeType) dictation hotkey through a warm PowerShell
 * helper (see injector.js / injector.ps1), so transcription is done by WeType
 * instead of the bundled SenseVoice model.
 *
 * Routes are package-private and same-origin guarded, the same convention
 * dsh-purge uses for its redteam bridge: the profile plugin tree cannot resolve
 * typert/@Remote contributions, so a named webServer route is the smallest
 * stable seam between the two halves.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { HotkeyInjector, validateAllowProcesses } from './injector.js'

export const name = 'wetype-voice'
export const inject = ['webServer']

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT_PATH = join(HERE, 'injector.ps1')
const ROUTE = '/wetype/api'
const MAX_BODY = 8 * 1024

const DEFAULTS = Object.freeze({
  // Observed on this machine's WeType 3.0.4.27: its voice-input shortcut is
  // Left Ctrl+F1 (set in WeType -> 设置 -> 快捷键 -> 语音输入). Newer Windows
  // builds may default to Ctrl+Win; both are in DETECT_CANDIDATES, and the
  // user can record their own chord on the config page or override via
  // $DSH_HOME/wetype-voice.json.
  hotkey: 'lctrl+f1',
  injectMode: 'scan',
  guard: 'auto',
  allowProcesses: Object.freeze([]),
  leadMs: 60,
  overrideFile: '',
  // Opt-in: when on, the browser half submits the composer draft after a
  // dictation that added text. Off by default so nothing is ever sent by accident.
  autoSend: false,
  autoSendDelayMs: 600,
  // What to do when WeType re-sends text that is already in the draft after
  // the user switched to another app window mid-dictation and came back:
  //   fix  = remove the duplicated copy, then tell the user
  //   warn = leave the draft alone, only tell the user
  //   off  = do nothing
  awayDup: 'fix',
  // Play a soft tone when dictation starts and ends (off by default).
  sound: false,
  // Keep the last 20 dictation texts in $DSH_HOME/wetype-voice-history.json so
  // they can be copied again from the config page. Local file only, no network.
  history: true,
  // Host headers accepted in addition to the local ones (localhost, 127.0.0.1,
  // [::1]). Empty by default: only a loopback socket with a local Host header
  // may use the route. Listing a host (e.g. 'voice.example:54740') is an
  // explicit opt-in that also lets a non-loopback client reach the route with
  // that Host. Only the loader config can set it; the override file cannot.
  trustedHosts: Object.freeze([]),
})

// Chords tried by {op:'detect'} on a machine whose WeType binding is unknown.
// lctrl+f1 first: the binding observed on this machine's WeType 3.0.4.27.
// ctrl+win next: the Windows default of newer WeType builds.
const DETECT_CANDIDATES = Object.freeze([
  'lctrl+f1',
  'ctrl+win',
  'ralt+space',
  'rctrl+space',
  'lalt+space',
  'ctrl+space',
  'ctrl+alt+space',
  'rctrl+ralt+space',
  'lctrl+space',
  'shift+space',
])

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

function dshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  return join(homedir(), '.dsh')
}

/** Lenient read for display paths: missing, unreadable or corrupt all mean "no override". */
function readJson(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
    return value
  } catch {
    return undefined
  }
}

/** Strict read for the write path: tells "missing" apart from "unreadable/corrupt". */
function inspectJsonFile(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return { kind: 'missing' }
    return { kind: 'error', error }
  }
  if (text.trim() === '') return { kind: 'missing' }
  try {
    const value = JSON.parse(text)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { kind: 'corrupt', error: new Error('top-level JSON value is not an object') }
    }
    return { kind: 'ok', value }
  } catch (error) {
    return { kind: 'corrupt', error }
  }
}

// Characters accepted in a hotkey chord. Shared by the write path (setHotkey /
// save) and the override-file check so both agree on what looks like a chord;
// the helper's PARSE command decides whether the key/modifier names exist.
const HOTKEY_CHARS = /^[a-z0-9+'"`;,\-.\/\[\]\\= ]+$/i

// Hand-editable override fields: the same type/range rules the write API
// enforces. A present value that fails its rule is ignored (the loader config
// or built-in default stays) and reported through configWarnings.
const OVERRIDE_RULES = Object.freeze({
  hotkey: {
    test: (value) => typeof value === 'string' && value.trim() !== '' && HOTKEY_CHARS.test(value.trim()),
    normalize: (value) => value.trim().toLowerCase(),
    rule: '应为按键组合',
  },
  injectMode: {
    test: (value) => typeof value === 'string' && ['scan', 'vk'].includes(value),
    rule: '应为 scan 或 vk',
  },
  guard: {
    test: (value) => typeof value === 'string' && ['auto', 'any', 'list'].includes(value),
    rule: '应为 auto、list 或 any',
  },
  leadMs: {
    test: (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 2000,
    normalize: (value) => Math.round(value),
    rule: '应为 0-2000 的数字',
  },
  autoSend: {
    test: (value) => typeof value === 'boolean',
    rule: '应为 true 或 false',
  },
  autoSendDelayMs: {
    test: (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3000,
    normalize: (value) => Math.round(value),
    rule: '应为 0-3000 的数字',
  },
  awayDup: {
    test: (value) => typeof value === 'string' && ['fix', 'warn', 'off'].includes(value),
    rule: '应为 fix、warn 或 off',
  },
  sound: {
    test: (value) => typeof value === 'boolean',
    rule: '应为 true 或 false',
  },
  history: {
    test: (value) => typeof value === 'boolean',
    rule: '应为 true 或 false',
  },
})

/**
 * Split an override object into the values that may be applied and the
 * warnings for the fields that were rejected.
 * @param {Record<string, unknown>} override
 * @returns {{values: Record<string, unknown>, warnings: string[]}}
 */
function validateOverrideFields(override) {
  const values = {}
  const warnings = []
  for (const [key, rule] of Object.entries(OVERRIDE_RULES)) {
    if (!Object.prototype.hasOwnProperty.call(override, key)) continue
    const value = override[key]
    if (!rule.test(value)) {
      warnings.push(`配置项 ${key} 无效（${rule.rule}），已忽略`)
      continue
    }
    values[key] = rule.normalize ? rule.normalize(value) : value
  }
  return { values, warnings }
}

/** Keep local absolute paths out of HTTP response text. */
function redactPaths(text) {
  return String(text ?? '').replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\r\n|'"]+/g, '<path>')
}

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  try {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  } catch {
    // The client went away mid-response; nothing left to tell it.
  }
}

function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    let settled = false
    let total = 0
    const chunks = []
    const cleanup = () => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      req.off('aborted', onAborted)
      req.off('close', onClose)
    }
    const fail = (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(error)
    }
    const succeed = (text) => {
      if (settled) return
      settled = true
      cleanup()
      resolvePromise(text)
    }
    const onData = (chunk) => {
      total += chunk.length
      if (total > MAX_BODY) {
        const error = new Error('request body too large')
        error.status = 413
        error.expose = true
        fail(error)
        // Drain the rest so the 413 response can still be written.
        try { req.resume() } catch { /* ignore */ }
        return
      }
      chunks.push(chunk)
    }
    const onEnd = () => succeed(Buffer.concat(chunks).toString('utf8'))
    const onError = (error) => fail(error)
    const onAborted = () => {
      const error = new Error('request aborted')
      error.status = 400
      error.expose = true
      fail(error)
    }
    const onClose = () => {
      if (req.complete) return
      const error = new Error('request aborted')
      error.status = 400
      error.expose = true
      fail(error)
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
    req.on('close', onClose)
  })
}

/**
 * Locate an installed WeType (微信输入法) and report its newest version directory.
 * A root that exists but holds no version directory (leftover empty folder) must
 * not hide a real installation under one of the later roots.
 */
export function probeWeType() {
  // WeType installs per-machine by default but also offers a per-user install,
  // so probe every location it is known to use.
  const roots = [
    join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Tencent', 'WeType'),
    join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tencent', 'WeType'),
    join(process.env['ProgramW6432'] || 'C:\\Program Files', 'Tencent', 'WeType'),
    join(process.env['LOCALAPPDATA'] || join(homedir(), 'AppData', 'Local'), 'Tencent', 'WeType'),
  ].filter((root, index, all) => all.indexOf(root) === index)
  for (const root of roots) {
    if (!existsSync(root)) continue
    let entries = []
    try {
      entries = readdirSync(root, { withFileTypes: true })
    } catch {
      continue
    }
    const versions = entries
      .filter((entry) => entry.isDirectory() && /^\d+(\.\d+)+$/.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => {
        const left = a.split('.').map(Number)
        const right = b.split('.').map(Number)
        for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
          const diff = (right[i] || 0) - (left[i] || 0)
          if (diff !== 0) return diff
        }
        return 0
      })
    if (versions.length === 0) continue
    return { installed: true, root, version: versions[0] }
  }
  return { installed: false, root: null, version: null }
}

/**
 * @param ctx cordis plugin context (webServer is guaranteed by `inject`).
 * @param config loader config from cordis.patch.yml.
 */
export function apply(ctx, config) {
  const base = { ...DEFAULTS, ...(config || {}) }
  const overrideFile = base.overrideFile && String(base.overrideFile).trim() !== ''
    ? resolve(String(base.overrideFile))
    : join(dshHome(), 'wetype-voice.json')
  // Host headers that may use the route besides localhost / 127.0.0.1 / [::1].
  // Loader config only (never the writable override file): remote access is a
  // deliberate configuration, not something a hand edit can switch on.
  const trustedHosts = new Set(
    (Array.isArray(base.trustedHosts) ? base.trustedHosts : [])
      .filter((entry) => typeof entry === 'string')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry !== ''),
  )

  const log = (message) => {
    try {
      ctx.logger?.info?.(`[wetype-voice] ${message}`)
    } catch { /* logging is best effort */ }
  }

  const injector = new HotkeyInjector({
    scriptPath: SCRIPT_PATH,
    expectedExeName: (() => {
      try {
        return process.execPath.split(/[\\/]/).pop() || ''
      } catch {
        return ''
      }
    })(),
    log,
  })

  // ---------------------------------------------------------------------
  // Override file: one writer, atomic replace, corrupt files preserved.
  // ---------------------------------------------------------------------

  const quarantineOverride = () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backup = `${overrideFile}.corrupt-${stamp}`
    try {
      renameSync(overrideFile, backup)
      log(`override file was not valid JSON; preserved it as ${backup}`)
      return true
    } catch (error) {
      log(`override file is not valid JSON and could not be moved aside: ${error && error.message ? error.message : String(error)}`)
      return false
    }
  }

  const readOverrideForWrite = () => {
    const result = inspectJsonFile(overrideFile)
    if (result.kind === 'ok') return result.value
    if (result.kind === 'corrupt') {
      log(`override file is not valid JSON (${result.error.message}); preserving it before writing`)
      quarantineOverride()
    } else if (result.kind === 'error') {
      log(`override file could not be read: ${result.error.message}`)
    }
    return {}
  }

  const writeOverrideFile = (value) => {
    mkdirSync(dirname(overrideFile), { recursive: true })
    const tmp = `${overrideFile}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    let fd
    try {
      fd = openSync(tmp, 'w')
      writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      renameSync(tmp, overrideFile)
    } catch (error) {
      if (fd !== undefined) { try { closeSync(fd) } catch { /* ignore */ } }
      try { unlinkSync(tmp) } catch { /* ignore */ }
      throw error
    }
  }

  /** Read-modify-write the override file in one atomic replace. */
  const writeOverride = (patch) => {
    const current = readOverrideForWrite()
    const next = { ...current, ...patch }
    writeOverrideFile(next)
    return next
  }

  // ---------------------------------------------------------------------
  // Local dictation history: the last few texts, in a file next to the
  // settings file. Never sent anywhere; a corrupt file simply reads as empty.
  // ---------------------------------------------------------------------
  const historyFile = join(dirname(overrideFile), 'wetype-voice-history.json')
  const HISTORY_LIMIT = 20
  const HISTORY_TEXT_LIMIT = 1200
  const readHistory = () => {
    const result = inspectJsonFile(historyFile)
    if (result.kind !== 'ok' || !result.value || !Array.isArray(result.value.entries)) return []
    return result.value.entries
      .filter((entry) => entry && typeof entry.text === 'string' && entry.text !== '')
      .slice(0, HISTORY_LIMIT)
      .map((entry) => ({
        at: typeof entry.at === 'string' ? entry.at : '',
        text: entry.text.slice(0, HISTORY_TEXT_LIMIT),
        chars: typeof entry.chars === 'number' && Number.isFinite(entry.chars) ? entry.chars : Array.from(entry.text).length,
      }))
  }
  const writeHistory = (entries) => {
    mkdirSync(dirname(historyFile), { recursive: true })
    const tmp = `${historyFile}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    let fd
    try {
      fd = openSync(tmp, 'w')
      writeFileSync(fd, `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, 'utf8')
      fsyncSync(fd)
      closeSync(fd)
      fd = undefined
      renameSync(tmp, historyFile)
    } catch (error) {
      if (fd !== undefined) { try { closeSync(fd) } catch { /* ignore */ } }
      try { unlinkSync(tmp) } catch { /* ignore */ }
      throw error
    }
  }

  /**
   * Effective settings: loader config plus the restart-free override file.
   * A hand-edited value with the wrong type or out of range is ignored (the
   * loader value or built-in default stays) and reported in configWarnings, so
   * a broken config file is visible in `status` instead of silently changing
   * behaviour.
   */
  let lastConfigLog = ''
  const settings = () => {
    const inspected = inspectJsonFile(overrideFile)
    const warnings = []
    let override = {}
    if (inspected.kind === 'ok') override = inspected.value
    else if (inspected.kind === 'corrupt') warnings.push('配置文件损坏，已使用默认值')
    else if (inspected.kind === 'error') warnings.push('配置文件无法读取，已使用默认值')
    const checked = validateOverrideFields(override)
    warnings.push(...checked.warnings)
    const merged = { ...base, ...checked.values }
    const baseAllow = base.allowProcesses === undefined ? [] : base.allowProcesses
    const allow = validateAllowProcesses(override.allowProcesses === undefined ? baseAllow : override.allowProcesses)
    if (allow.ok) {
      merged.allowProcesses = allow.value
    } else {
      warnings.push(`配置项 allowProcesses 无效（${allow.error}），已忽略`)
      const fallback = validateAllowProcesses(baseAllow)
      merged.allowProcesses = fallback.ok ? fallback.value : []
    }
    merged.overrideFile = overrideFile
    merged.expectedExeName = injector.expectedExeName
    merged.configWarnings = warnings
    // status is polled: log each distinct set of config problems only once.
    const signature = warnings.join('\n')
    if (signature !== lastConfigLog) {
      lastConfigLog = signature
      for (const warning of warnings) log(warning)
    }
    return merged
  }

  const state = {
    lastResult: null,
    lastAt: null,
    triggers: 0,
  }

  /** Name of the operation currently holding the injector, or null. */
  let busy = null

  const busyResponse = (op) => ({
    ok: false,
    op,
    code: 'BUSY',
    error: `another operation is in progress (${busy})`,
    busyWith: busy,
  })

  /** Single-flight: trigger/start/stop/detect never overlap each other. */
  const locked = async (op, run) => {
    if (busy) return busyResponse(op)
    busy = op
    try {
      return await run()
    } finally {
      busy = null
    }
  }

  /**
   * Ask the helper (PARSE, never SendInput) whether every key and modifier of
   * a chord exists, so a typo such as `ctrl+bogus` is rejected when it is
   * saved instead of failing on the first trigger. WeType and the helper are
   * Windows-only; on other hosts the syntactic check in the caller remains
   * the only gate.
   * @returns {Promise<{ok: true} | {ok: false, error: string}>}
   */
  const validateHotkey = async (hotkey) => {
    if (process.platform !== 'win32') return { ok: true }
    const parsed = await injector.parse(hotkey)
    if (parsed.ok) return { ok: true }
    return { ok: false, error: `invalid hotkey: ${redactPaths(parsed.detail)}` }
  }

  const voiceListening = async () => {
    try {
      const voice = await injector.state('语音')
      return voice.ok === true && voice.listening === true
    } catch {
      return false
    }
  }

  const trigger = async (knownWasListening) => {
    const active = settings()
    const wasListening = knownWasListening === undefined ? await voiceListening() : knownWasListening
    const result = await injector.send({
      hotkey: active.hotkey,
      guard: active.guard,
      allowProcesses: active.allowProcesses,
      leadMs: Number(active.leadMs) || 0,
      mode: active.injectMode,
    })
    state.lastResult = { ...result, detail: redactPaths(result.detail) }
    state.lastAt = new Date().toISOString()
    if (result.ok) state.triggers += 1
    log(`trigger ${result.ok ? 'ok' : `failed (${result.code}: ${result.detail})`}`)
    if (!result.ok) return { ...result, listening: wasListening, wasListening }
    // Confirm the key actually did something: WeType shows its hidden
    // "语音输入" window while listening. Poll briefly so a wrong binding is
    // reported instead of silently pretending to listen.
    let listening = wasListening
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await sleep(150)
      listening = await voiceListening()
      if (listening !== wasListening) break
    }
    if (listening === wasListening) {
      log(`hotkey ${active.hotkey} was sent but the WeType 语音输入 window did not change state`)
    } else {
      rememberVerified(active)
    }
    return { ...result, listening, wasListening }
  }

  /**
   * Remember which WeType build + binding was last seen working, so a later
   * auto-update or a rebound shortcut can be flagged instead of failing silently.
   * Recording is a nicety: a read-only config directory must never turn a
   * successful hotkey into a failed trigger.
   */
  const rememberVerified = (active) => {
    const version = probeWeType().version
    if (!version) return
    try {
      const current = readJson(overrideFile) || {}
      const prev = current.verified
      if (prev && prev.version === version && prev.hotkey === active.hotkey) return
      writeOverride({ verified: { version, hotkey: active.hotkey, at: new Date().toISOString() } })
    } catch (error) {
      log(`could not record verified WeType version: ${error && error.message ? error.message : String(error)}`)
    }
  }

  // Walk a ladder of candidate chords until one opens WeType's dictation
  // window, so a fresh machine does not need its binding configured by hand.
  const detectHotkey = async (request) => {
    const op = 'detect'
    const active = settings()
    const requested = Array.isArray(request?.candidates) && request.candidates.length > 0
      ? request.candidates.map((item) => String(item).toLowerCase())
      : [...DETECT_CANDIDATES]
    const candidates = requested
      .map((item) => item.trim())
      .filter((item) => item !== '' && item.length <= 64)
      .slice(0, 16)
    if (candidates.length === 0) {
      return { ok: false, op, error: 'no valid candidate hotkeys', tried: [], candidates: [] }
    }
    // The helper is a toggle: probing while WeType is already listening would
    // turn the correct candidate off (miss) and let a wrong candidate look like
    // a hit. Require a known-idle baseline before trying anything.
    if (await voiceListening()) {
      return {
        ok: false,
        op,
        code: 'BUSY',
        error: 'WeType is already listening; stop dictation before probing',
        tried: [],
        candidates,
      }
    }
    const args = {
      guard: active.guard,
      allowProcesses: active.allowProcesses,
      leadMs: Number(active.leadMs) || 0,
      mode: active.injectMode,
    }
    const tried = []
    for (const candidate of candidates) {
      const sent = await injector.send({ ...args, hotkey: candidate })
      if (!sent.ok) {
        tried.push({ hotkey: candidate, result: sent.code, detail: redactPaths(sent.detail) })
        // A guard rejection repeats identically for every candidate.
        if (sent.code === 'SKIP') break
        continue
      }
      let hit = false
      for (let attempt = 0; attempt < 8; attempt += 1) {
        await sleep(150)
        const voice = await injector.state('语音')
        if (voice.ok === true && voice.listening === true) {
          hit = true
          break
        }
      }
      tried.push({ hotkey: candidate, result: hit ? 'hit' : 'miss' })
      if (!hit) continue
      await injector.send({ ...args, hotkey: candidate }) // toggle dictation back off
      let persisted = false
      if (request?.persist === true) {
        try {
          writeOverride({ hotkey: candidate })
          persisted = true
        } catch (error) {
          log(`could not persist detected hotkey: ${error && error.message ? error.message : String(error)}`)
        }
        if (persisted) rememberVerified(settings())
      }
      return {
        ok: true,
        op,
        hotkey: candidate,
        persisted,
        overrideFile: persisted ? overrideFile : undefined,
        tried,
      }
    }
    return {
      ok: false,
      op,
      error: 'no candidate chord opened the WeType 语音输入 window',
      hint: '把 DSH 窗口切到前台并保持焦点，或先在微信输入法设置里确认「启动语音输入」的绑定',
      tried,
      candidates,
    }
  }

  const handle = async (request) => {
    const op = typeof request?.op === 'string' ? request.op : 'status'
    switch (op) {
      case 'status': {
        const active = settings()
        const weType = probeWeType()
        const verified = readJson(overrideFile)?.verified ?? null
        const versionChanged = Boolean(verified && verified.version && weType.version && verified.version !== weType.version)
        return {
          ok: true,
          op,
          hotkey: active.hotkey,
          injectMode: active.injectMode,
          guard: active.guard,
          allowProcesses: active.allowProcesses,
          leadMs: active.leadMs,
          autoSend: active.autoSend === true,
          autoSendDelayMs: active.autoSendDelayMs,
          awayDup: active.awayDup,
          sound: active.sound === true,
          history: active.history !== false,
          overrideFile,
          expectedExeName: active.expectedExeName,
          configWarnings: active.configWarnings,
          scriptPath: SCRIPT_PATH,
          weType,
          verified,
          versionChanged,
          busy,
          lastResult: state.lastResult,
          lastAt: state.lastAt,
          triggers: state.triggers,
        }
      }
      case 'trigger':
      case 'start':
      case 'stop': {
        return await locked(op, async () => {
          let result
          if (op === 'trigger') {
            result = await trigger()
          } else {
            const wasListening = await voiceListening()
            if (op === 'start' && wasListening) {
              // Already dictating: start must not toggle it back off.
              result = { ok: true, code: 'OK', detail: 'already listening', listening: true, wasListening: true, noop: true }
            } else if (op === 'stop' && !wasListening) {
              // Not dictating: stop must not toggle it on.
              result = { ok: true, code: 'OK', detail: 'not listening', listening: false, wasListening: false, noop: true }
            } else {
              result = await trigger(wasListening)
            }
          }
          return {
            ok: result.ok === true,
            op,
            code: result.code,
            detail: redactPaths(result.detail),
            hotkey: settings().hotkey,
            listening: result.listening === true,
            wasListening: result.wasListening === true,
            ...(result.noop === true ? { noop: true } : {}),
          }
        })
      }
      case 'ping': {
        const line = await injector.ping()
        return { ok: line.startsWith('READY'), op, detail: redactPaths(line) }
      }
      case 'state': {
        const voice = await injector.state(typeof request.titleNeedle === 'string' ? request.titleNeedle : '语音')
        const detail = redactPaths(voice.detail)
        return {
          ok: voice.ok === true,
          op,
          listening: voice.listening === true,
          detail,
          ...(voice.ok === true ? {} : { error: detail }),
        }
      }
      case 'setHotkey': {
        const hotkey = String(request.hotkey || '').trim()
        if (hotkey === '') return { ok: false, op, error: 'hotkey is required' }
        if (!HOTKEY_CHARS.test(hotkey)) return { ok: false, op, error: 'hotkey has unsupported characters' }
        const normalized = hotkey.toLowerCase()
        // Validate before writing: an unusable chord must never reach the file.
        const valid = await validateHotkey(normalized)
        if (!valid.ok) return { ok: false, op, error: valid.error }
        try {
          writeOverride({ hotkey: normalized })
        } catch (error) {
          log(`could not save hotkey: ${error && error.message ? error.message : String(error)}`)
          return { ok: false, op, error: 'could not write settings file' }
        }
        return { ok: true, op, hotkey: normalized, overrideFile }
      }
      case 'setGuard': {
        const guard = String(request.guard || '').trim()
        if (!['auto', 'any', 'list'].includes(guard)) return { ok: false, op, error: 'guard must be auto, list or any' }
        const patch = { guard }
        if (request.allowProcesses !== undefined) {
          const checked = validateAllowProcesses(request.allowProcesses)
          if (!checked.ok) return { ok: false, op, error: checked.error }
          patch.allowProcesses = checked.value
        }
        if (guard === 'list') {
          const list = patch.allowProcesses ?? settings().allowProcesses
          if (list.length === 0) return { ok: false, op, error: 'guard list requires at least one process in allowProcesses' }
        }
        try {
          writeOverride(patch)
        } catch (error) {
          log(`could not save guard: ${error && error.message ? error.message : String(error)}`)
          return { ok: false, op, error: 'could not write settings file' }
        }
        return { ok: true, op, guard, allowProcesses: patch.allowProcesses ?? settings().allowProcesses }
      }
      case 'detect':
        return await locked(op, () => detectHotkey(request))
      // Bulk save used by the plugin panel form: validate everything first, then
      // write once so a rejected field cannot leave a half-applied config.
      case 'save': {
        const patch = {}
        const body = request || {}
        if (typeof body.hotkey === 'string' && body.hotkey.trim() !== '') {
          const hotkey = body.hotkey.trim().toLowerCase()
          if (!HOTKEY_CHARS.test(hotkey)) {
            return { ok: false, op, error: 'hotkey has unsupported characters' }
          }
          // Validate before writing: an unusable chord must never reach the file.
          const valid = await validateHotkey(hotkey)
          if (!valid.ok) return { ok: false, op, error: valid.error }
          patch.hotkey = hotkey
        }
        if (body.injectMode !== undefined) {
          const mode = String(body.injectMode)
          if (!['scan', 'vk'].includes(mode)) return { ok: false, op, error: 'injectMode must be scan or vk' }
          patch.injectMode = mode
        }
        if (body.guard !== undefined) {
          const guard = String(body.guard)
          if (!['auto', 'any', 'list'].includes(guard)) return { ok: false, op, error: 'guard must be auto, list or any' }
          patch.guard = guard
        }
        if (body.allowProcesses !== undefined) {
          if (!Array.isArray(body.allowProcesses)) return { ok: false, op, error: 'allowProcesses must be an array' }
          const checked = validateAllowProcesses(body.allowProcesses)
          if (!checked.ok) return { ok: false, op, error: checked.error }
          patch.allowProcesses = checked.value
        }
        if (body.guard !== undefined || body.allowProcesses !== undefined) {
          const effectiveGuard = patch.guard ?? settings().guard
          if (effectiveGuard === 'list') {
            const list = patch.allowProcesses ?? settings().allowProcesses
            if (list.length === 0) return { ok: false, op, error: 'guard list requires at least one process in allowProcesses' }
          }
        }
        if (body.leadMs !== undefined) {
          const leadMs = Number(body.leadMs)
          if (!Number.isFinite(leadMs) || leadMs < 0 || leadMs > 2000) return { ok: false, op, error: 'leadMs must be 0-2000' }
          patch.leadMs = Math.round(leadMs)
        }
        if (body.autoSend !== undefined) {
          if (typeof body.autoSend !== 'boolean') return { ok: false, op, error: 'autoSend must be a boolean' }
          patch.autoSend = body.autoSend
        }
        if (body.autoSendDelayMs !== undefined) {
          const delay = Number(body.autoSendDelayMs)
          if (!Number.isFinite(delay) || delay < 0 || delay > 3000) return { ok: false, op, error: 'autoSendDelayMs must be 0-3000' }
          patch.autoSendDelayMs = Math.round(delay)
        }
        if (body.awayDup !== undefined) {
          const mode = String(body.awayDup)
          if (!['fix', 'warn', 'off'].includes(mode)) return { ok: false, op, error: 'awayDup must be fix, warn or off' }
          patch.awayDup = mode
        }
        if (body.sound !== undefined) {
          if (typeof body.sound !== 'boolean') return { ok: false, op, error: 'sound must be a boolean' }
          patch.sound = body.sound
        }
        if (body.history !== undefined) {
          if (typeof body.history !== 'boolean') return { ok: false, op, error: 'history must be a boolean' }
          patch.history = body.history
        }
        if (Object.keys(patch).length === 0) return { ok: false, op, error: 'nothing to save' }
        // A manual save is an explicit confirmation of the binding: clear the
        // "WeType was updated" flag and remember this version as verified — in
        // the same single atomic write as the rest of the patch.
        const weType = probeWeType()
        if (weType.version) {
          patch.verified = { version: weType.version, hotkey: patch.hotkey ?? settings().hotkey, at: new Date().toISOString() }
        }
        try {
          writeOverride(patch)
        } catch (error) {
          log(`could not save settings: ${error && error.message ? error.message : String(error)}`)
          return { ok: false, op, error: 'could not write settings file' }
        }
        return { ok: true, op, saved: patch, settings: settings() }
      }
      case 'probe': {
        return { ok: true, op, weType: probeWeType() }
      }
      case 'history': {
        return { ok: true, op, entries: readHistory() }
      }
      case 'historyAdd': {
        if (settings().history !== true) return { ok: true, op, skipped: true, entries: [] }
        const text = typeof request.text === 'string' ? request.text.trim() : ''
        if (text === '') return { ok: false, op, error: 'text is required' }
        const entries = readHistory()
        if (entries.length > 0 && entries[0].text === text) return { ok: true, op, entries }
        const next = [{ at: new Date().toISOString(), text: text.slice(0, HISTORY_TEXT_LIMIT), chars: Array.from(text).length }, ...entries].slice(0, HISTORY_LIMIT)
        try {
          writeHistory(next)
        } catch (error) {
          log(`could not write history: ${error && error.message ? error.message : String(error)}`)
          return { ok: false, op, error: 'could not write history file' }
        }
        return { ok: true, op, entries: next }
      }
      case 'historyClear': {
        try {
          writeHistory([])
        } catch (error) {
          log(`could not clear history: ${error && error.message ? error.message : String(error)}`)
          return { ok: false, op, error: 'could not write history file' }
        }
        return { ok: true, op, entries: [] }
      }
      default:
        return { ok: false, op, error: `unknown op '${op}'` }
    }
  }

  // Never let this optional plugin take the whole profile down: a failed route
  // registration only means the microphone button reports a transport error.
  let disposeRoute
  try {
    disposeRoute = ctx.webServer.register({
      kind: 'exact',
      path: ROUTE,
      // 0.3.0-rc.2 made routes require a peer by default. This handler keeps its
      // own loopback / same-origin guard below, so it can be explicitly anonymous.
      auth: 'anonymous',
      handler: async (req, res) => {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'POST only' })
          return
        }
        // This route is explicitly anonymous so the DSH page can use it in 0.3;
        // keep a stricter guard of our own. Unless the Host is listed in
        // config.trustedHosts, the socket peer must be loopback and the Host
        // header must name the local machine (a DNS-rebinding page can send a
        // matching Origin for a remote Host, so both checks are required).
        const remote = req.socket && req.socket.remoteAddress ? String(req.socket.remoteAddress) : ''
        const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
        const host = typeof req.headers.host === 'string' ? req.headers.host : ''
        const hostLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
        // config.trustedHosts is an explicit opt-in: a listed host may use the
        // route even over a non-loopback socket. Without it only a loopback
        // socket with a local Host header is accepted.
        const hostTrusted = host !== '' && trustedHosts.has(host.toLowerCase())
        if (!hostTrusted && (!loopback || !hostLocal)) {
          sendJson(res, 403, { ok: false, error: 'local request required' })
          return
        }
        // A browser request (Origin or Referer present) must be same-origin; a
        // direct local tool request with neither header is accepted from loopback.
        const origin = req.headers.origin
        const referer = req.headers.referer
        let originOk = false
        if (origin !== undefined) {
          if (typeof origin === 'string' && origin !== '' && origin !== 'null') {
            if (/^app:/i.test(origin)) originOk = true
            else {
              try {
                originOk = new URL(origin).host.toLowerCase() === host.toLowerCase()
              } catch {
                originOk = false
              }
            }
          }
        } else if (typeof referer === 'string' && referer !== '') {
          try {
            originOk = new URL(referer).host.toLowerCase() === host.toLowerCase()
          } catch {
            originOk = false
          }
        } else {
          originOk = true
        }
        if (!originOk) {
          sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' })
          return
        }
        try {
          const raw = await readBody(req)
          let request
          try {
            request = raw.trim() === '' ? {} : JSON.parse(raw)
          } catch {
            sendJson(res, 400, { ok: false, error: 'invalid JSON body' })
            return
          }
          if (request === null || typeof request !== 'object' || Array.isArray(request)) {
            sendJson(res, 400, { ok: false, error: 'request body must be a JSON object' })
            return
          }
          const payload = await handle(request)
          const status = payload.ok === false ? (payload.code === 'BUSY' ? 409 : 400) : 200
          sendJson(res, status, payload)
        } catch (error) {
          // Keep internal details (paths, stacks) out of HTTP responses; log them.
          log(`request failed: ${error && error.stack ? error.stack : String(error)}`)
          const expose = error && error.expose === true
          const status = error && Number.isInteger(error.status) ? error.status : 400
          sendJson(res, status, { ok: false, error: expose ? error.message : 'request failed' })
        }
      },
    })
  } catch (error) {
    log(`route registration failed: ${error && error.message ? error.message : String(error)}`)
    return
  }

  ctx.effect(() => {
    log(`route ${ROUTE} ready (hotkey ${settings().hotkey}, guard ${settings().guard})`)
    return () => {
      injector.dispose()
      disposeRoute()
    }
  })
}
