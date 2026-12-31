/**
 * Keeps one PowerShell helper process warm and pumps hotkey commands into it.
 *
 * The helper (injector.ps1) compiles its P/Invoke layer once and then answers
 * one line per command, so a microphone click costs a pipe write instead of a
 * fresh `Add-Type` compile (~1s). A dead helper is transparently respawned.
 *
 * Every helper process belongs to a "generation". Output, stderr, exit and
 * error events from an older generation are ignored, so a helper that was
 * replaced after a timeout or a crash can never clear, kill, or answer for the
 * helper that replaced it. A command that times out poisons its helper: the
 * helper is killed and every pending command fails, so a late response can
 * never be handed to the next command.
 */
import { spawn } from 'node:child_process'

const DEFAULT_TIMEOUT_MS = 8000
const SHELLS = ['pwsh', 'powershell']

export const MAX_ALLOW_PROCESSES = 64
export const MAX_ALLOW_PROCESS_LENGTH = 260

/**
 * Validate an allow-list of foreground process image names. Shared by the host
 * API (setGuard / save / settings) and guardFor so every path agrees.
 * @param {unknown} value
 * @returns {{ok: true, value: string[]} | {ok: false, error: string}}
 */
export function validateAllowProcesses(value) {
  if (!Array.isArray(value)) return { ok: false, error: 'allowProcesses must be an array' }
  if (value.length > MAX_ALLOW_PROCESSES) {
    return { ok: false, error: `allowProcesses allows at most ${MAX_ALLOW_PROCESSES} entries` }
  }
  const list = []
  for (const item of value) {
    if (typeof item !== 'string') return { ok: false, error: 'allowProcesses entries must be strings' }
    const name = item.trim()
    if (name === '') continue
    if (name.length > MAX_ALLOW_PROCESS_LENGTH) {
      return { ok: false, error: `allowProcesses entries must be at most ${MAX_ALLOW_PROCESS_LENGTH} characters` }
    }
    if (/[|;\r\n]/.test(name)) {
      return { ok: false, error: 'allowProcesses entries must not contain | ; or line breaks' }
    }
    list.push(name)
  }
  return { ok: true, value: list }
}

export class HotkeyInjector {
  /**
   * @param {object} options
   * @param {string} options.scriptPath absolute path of injector.ps1
   * @param {string} [options.expectedExeName] image name of the host process, for the auto guard
   * @param {(message: string) => void} [options.log]
   * @param {string[]} [options.shells] PowerShell candidates, tried in order
   * @param {number} [options.timeoutMs] command / READY timeout
   */
  constructor({
    scriptPath,
    expectedExeName = '',
    log = () => {},
    shells = SHELLS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }) {
    this.scriptPath = scriptPath
    this.expectedExeName = expectedExeName
    this.log = log
    this.shells = Array.isArray(shells) && shells.length > 0 ? [...shells] : [...SHELLS]
    this.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS
    this.child = undefined
    this.generation = 0
    this.buffer = ''
    this.pending = []
    this.ready = undefined
    this.readyWaiter = undefined
    this.stderrTail = ''
    this.spawning = undefined
    this.disposed = false
  }

  /** Build the guard token the PS1 helper understands. */
  guardFor(guard, allowProcesses) {
    if (!guard || guard === 'auto') {
      return this.expectedExeName ? `auto:${this.expectedExeName}` : 'any'
    }
    if (guard === 'any') return 'any'
    if (guard === 'list') {
      const source = allowProcesses === undefined || allowProcesses === null ? [] : allowProcesses
      const checked = validateAllowProcesses(source)
      if (!checked.ok) throw new RangeError(checked.error)
      // An empty list stays an empty list: the PS1 helper answers SKIP for it,
      // so a misconfigured guard can never fall back to "auto" (allow all).
      return `list:${checked.value.join(';')}`
    }
    return this.expectedExeName ? `auto:${this.expectedExeName}` : 'any'
  }

  ensure() {
    if (this.disposed) return Promise.reject(new Error('injector disposed'))
    if (this.child) return this.ready
    if (!this.spawning) {
      this.spawning = this.#start().finally(() => { this.spawning = undefined })
    }
    return this.spawning
  }

  async #start() {
    const failure = []
    for (const shell of this.shells) {
      if (this.disposed) throw new Error('injector disposed')
      try {
        await this.#spawnShell(shell)
        return
      } catch (error) {
        failure.push(`${shell}: ${error && error.message ? error.message : String(error)}`)
      }
    }
    throw new Error(`no PowerShell available (${failure.join('; ')})`)
  }

  #spawnShell(shell) {
    return new Promise((resolve, reject) => {
      const generation = ++this.generation
      let child
      try {
        child = spawn(shell, [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          this.scriptPath,
        ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      } catch (error) {
        reject(error)
        return
      }

      const isCurrent = () => this.generation === generation && this.child === child
      let resolveReady
      let rejectReady
      const ready = new Promise((res, rej) => {
        resolveReady = res
        rejectReady = rej
      })
      const waiter = {
        settled: false,
        timer: undefined,
        resolve: () => {
          if (waiter.settled) return
          waiter.settled = true
          clearTimeout(waiter.timer)
          resolveReady()
        },
        reject: (error) => {
          if (waiter.settled) return
          waiter.settled = true
          clearTimeout(waiter.timer)
          rejectReady(error)
        },
      }

      this.child = child
      this.buffer = ''
      this.stderrTail = ''
      this.ready = ready
      this.readyWaiter = waiter

      waiter.timer = setTimeout(() => {
        if (!isCurrent()) return
        const tail = this.stderrTail.trim()
        this.#reset(generation, new Error(`${shell} did not report READY${tail ? ` (${tail})` : ''}`))
      }, this.timeoutMs)

      child.stdin.on('error', (error) => {
        if (!isCurrent()) return
        this.log(`injector stdin error: ${error && error.message ? error.message : String(error)}`)
      })
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        if (!isCurrent()) return
        this.#onData(generation, chunk)
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => {
        if (!isCurrent()) return
        this.stderrTail = (this.stderrTail + chunk).slice(-4000)
      })
      child.on('error', (error) => {
        if (!isCurrent()) return
        this.#reset(generation, error)
      })
      child.on('exit', (code, signal) => {
        if (!isCurrent()) return
        const tail = this.stderrTail.trim()
        this.log(`injector exited (code ${code}${signal ? `, signal ${signal}` : ''})${tail ? `: ${tail}` : ''}`)
        this.#reset(generation, new Error(`injector exited (code ${code})`))
      })

      ready.then(() => resolve(), (error) => reject(error))
    })
  }

  /**
   * Drop the current helper: invalidate its generation first so any event it
   * still emits is ignored, then fail its readiness and every pending command.
   */
  #reset(generation, error) {
    if (generation !== this.generation) return
    const child = this.child
    this.generation += 1
    this.child = undefined
    this.buffer = ''
    this.stderrTail = ''
    this.ready = undefined
    const waiter = this.readyWaiter
    this.readyWaiter = undefined
    if (waiter) waiter.reject(error)
    this.#failPending(error)
    if (child) {
      try { child.stdin.end() } catch { /* ignore */ }
      try { child.kill() } catch { /* ignore */ }
    }
  }

  #failPending(error) {
    const message = error && error.message ? error.message : String(error)
    while (this.pending.length > 0) {
      const waiter = this.pending.shift()
      clearTimeout(waiter.timer)
      waiter.resolve(`ERR|${message}`)
    }
  }

  #onData(generation, chunk) {
    if (generation !== this.generation) return
    this.buffer += chunk
    let index = this.buffer.indexOf('\n')
    while (index >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '')
      this.buffer = this.buffer.slice(index + 1)
      this.#onLine(generation, line)
      if (generation !== this.generation) return
      index = this.buffer.indexOf('\n')
    }
  }

  #onLine(generation, line) {
    if (generation !== this.generation) return
    // READY is both the startup banner and the answer to PING; only the first
    // one (while the helper is still booting) resolves the readiness promise.
    const readyWaiter = this.readyWaiter
    if (line.startsWith('READY') && readyWaiter && !readyWaiter.settled) {
      readyWaiter.resolve()
      return
    }
    const waiter = this.pending.shift()
    if (!waiter) return
    clearTimeout(waiter.timer)
    waiter.resolve(line)
  }

  async #command(line, timeoutMs = this.timeoutMs) {
    await this.ensure()
    const child = this.child
    const generation = this.generation
    if (!child || !child.stdin || !child.stdin.writable) throw new Error('injector stdin closed')
    return await new Promise((resolve) => {
      let settled = false
      const waiter = {
        timer: undefined,
        resolve: (value) => {
          if (settled) return
          settled = true
          clearTimeout(waiter.timer)
          const index = this.pending.indexOf(waiter)
          if (index >= 0) this.pending.splice(index, 1)
          resolve(value)
        },
      }
      waiter.timer = setTimeout(() => {
        if (settled) return
        const error = new Error(`timeout after ${timeoutMs}ms`)
        // Kill the helper and fail every pending command: a response that
        // arrives after the deadline must never be matched to a later command.
        if (this.generation === generation) this.#reset(generation, error)
        waiter.resolve(`ERR|${error.message}`)
      }, timeoutMs)
      this.pending.push(waiter)
      try {
        child.stdin.write(`${line}\n`, (error) => {
          if (error) waiter.resolve(`ERR|${error.message}`)
        })
      } catch (error) {
        waiter.resolve(`ERR|${error && error.message ? error.message : String(error)}`)
      }
    })
  }

  /**
   * Press one hotkey chord.
   * @param {object} request
   * @param {string} request.hotkey e.g. 'ctrl+alt+space'
   * @param {string} [request.guard] 'auto' | 'list' | 'any'
   * @param {string[]} [request.allowProcesses]
   * @param {number} [request.leadMs]
   * @param {string} [request.mode] 'scan' | 'vk'
   * @returns {Promise<{ok: boolean, detail: string, code: string}>}
   */
  async send({ hotkey, guard, allowProcesses, leadMs = 60, mode = 'scan' }) {
    const safe = String(hotkey || '').trim().toLowerCase()
    if (safe === '' || /[|\r\n]/.test(safe)) {
      return { ok: false, code: 'ERR', detail: `invalid hotkey '${hotkey}'`, results: [] }
    }
    let guardToken
    try {
      guardToken = this.guardFor(guard, allowProcesses)
    } catch (error) {
      return { ok: false, code: 'ERR', detail: error && error.message ? error.message : String(error), results: [] }
    }
    // WeType's shortcut is a toggle: never send the same chord twice in one call.
    const one = mode === 'vk' ? 'vk' : 'scan'
    let line
    try {
      line = await this.#command(`SEND|${safe}|${guardToken}|${Number(leadMs) || 0}|${one}`)
    } catch (error) {
      return { ok: false, code: 'ERR', detail: error && error.message ? error.message : String(error), results: [] }
    }
    const code = line.split('|')[0]
    if (code !== 'OK') return { ok: false, code, detail: line.slice(code.length + 1), results: [line] }
    return { ok: true, code, detail: line, results: [line] }
  }

  /**
   * Validate a hotkey chord in the helper without pressing any key.
   * @param {string} hotkey e.g. 'ctrl+win'
   * @returns {Promise<{ok: boolean, code: string, detail: string, results: string[]}>}
   */
  async parse(hotkey) {
    const safe = String(hotkey || '').trim().toLowerCase()
    if (safe === '' || /[|\r\n]/.test(safe)) {
      return { ok: false, code: 'ERR', detail: `invalid hotkey '${hotkey}'`, results: [] }
    }
    let line
    try {
      line = await this.#command(`PARSE|${safe}`)
    } catch (error) {
      return { ok: false, code: 'ERR', detail: error && error.message ? error.message : String(error), results: [] }
    }
    const code = line.split('|')[0]
    if (code !== 'OK') return { ok: false, code, detail: line.slice(code.length + 1), results: [line] }
    return { ok: true, code, detail: line, results: [line] }
  }

  /** Round-trip check that the helper is alive. */
  async ping() {
    try {
      return await this.#command('PING')
    } catch (error) {
      return `ERR|${error && error.message ? error.message : String(error)}`
    }
  }

  /**
   * Whether WeType's dictation surface is visible right now.
   * @param {string} [titleNeedle] window-title fragment of the voice window
   * @returns {Promise<{ok: boolean, listening: boolean, detail: string}>}
   */
  async state(titleNeedle = '语音') {
    const needle = String(titleNeedle).replace(/[|\r\n]/g, '')
    // Windows PowerShell decodes redirected stdin with the OEM code page, so a
    // non-ASCII title fragment sent as "STATE|语音" arrives garbled and never
    // matches. The helper defaults to its own built-in "语音" when no argument
    // is given; only pass an argument for custom non-default needles.
    let line
    try {
      line = await this.#command(needle === '语音' ? 'STATE' : `STATE|${needle}`)
    } catch (error) {
      return { ok: false, listening: false, detail: `ERR|${error && error.message ? error.message : String(error)}` }
    }
    const parts = line.split('|')
    if (parts[0] !== 'OK') return { ok: false, listening: false, detail: line }
    return { ok: true, listening: parts[1] === 'visible', detail: line }
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    const child = this.child
    const waiter = this.readyWaiter
    // Invalidate the generation so nothing the helper still emits can reach a
    // future helper (there is none after dispose, but timers may still fire).
    this.generation += 1
    this.child = undefined
    this.buffer = ''
    this.stderrTail = ''
    this.ready = undefined
    this.readyWaiter = undefined
    const error = new Error('injector disposed')
    if (waiter) waiter.reject(error)
    this.#failPending(error)
    if (!child) return
    try { child.stdin.write('QUIT\n') } catch { /* ignore */ }
    try { child.stdin.end() } catch { /* ignore */ }
    // Kept referenced on purpose: the process must not exit before the helper
    // is actually gone (an unref'd timer can leave an orphaned PowerShell).
    setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
    }, 300)
  }
}
