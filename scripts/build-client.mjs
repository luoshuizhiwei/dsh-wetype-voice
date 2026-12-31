// Concatenate src/client/*.js (sorted by filename) into the single browser
// bundle client.js that DSH loads. No bundler or external dependencies.
//
// Also wraps user-facing Chinese string / template literals in T(...) using the
// English table in src/client/05-i18n.js, and fails the build if any Chinese
// UI string has no English translation.
//
// Usage:
//   node scripts/build-client.mjs          # write client.js
//   node scripts/build-client.mjs --check  # fail if client.js is out of date
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : join(import.meta.dirname, '..')
const srcDir = join(root, 'src', 'client')
const outFile = join(root, 'client.js')

const HAN = /[\u3400-\u9fff]/

function escapeJsString(s) {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/\t/g, '\\t')
}

/** Replace Chinese "..." / '...' / `...` literals with T(...) calls (comments & regexes untouched). */
function translateChineseInCode(src) {
  let out = ''
  let i = 0
  let prevChar = ''
  const canStartRegex = () => prevChar === '' || /[=(,:;!&|?{}\[+\-*%<>~^]/.test(prevChar)
  while (i < src.length) {
    const ch = src[i]
    if (ch === '/' && src[i + 1] === '/') {
      const end = src.indexOf('\n', i)
      const stop = end === -1 ? src.length : end
      out += src.slice(i, stop)
      i = stop
      continue
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      const stop = end === -1 ? src.length : end + 2
      out += src.slice(i, stop)
      i = stop
      prevChar = '/'
      continue
    }
    if (ch === '/' && canStartRegex()) {
      let j = i + 1
      let inClass = false
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === '[') inClass = true
        else if (src[j] === ']') inClass = false
        else if (src[j] === '/' && !inClass) { j += 1; break }
        j += 1
      }
      while (j < src.length && /[a-z]/i.test(src[j])) j += 1
      out += src.slice(i, j)
      i = j
      prevChar = '/'
      continue
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1
      while (j < src.length && src[j] !== ch) {
        if (src[j] === '\\') j += 2
        else j += 1
      }
      const inner = src.slice(i + 1, j)
      if (HAN.test(inner)) {
        const key = inner.replace(/\\(["'\\ntr])/g, (_, c) => ({ "'": "'", '"': '"', '\\': '\\', n: '\n', t: '\t', r: '\r' })[c] || c)
        out += `T("${escapeJsString(key)}")`
      } else {
        out += src.slice(i, j + 1)
      }
      i = j + 1
      prevChar = '"'
      continue
    }
    if (ch === '`') {
      let j = i + 1
      let inner = ''
      const args = []
      while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { inner += src[j] + src[j + 1]; j += 2; continue }
        if (src[j] === '$' && src[j + 1] === '{') {
          let depth = 1
          let k = j + 2
          while (k < src.length && depth > 0) {
            if (src[k] === '{') depth += 1
            else if (src[k] === '}') depth -= 1
            if (depth > 0) k += 1
          }
          args.push(src.slice(j + 2, k).trim())
          inner += '{' + (args.length - 1) + '}'
          j = k + 1
          continue
        }
        inner += src[j]
        j += 1
      }
      if (HAN.test(inner)) {
        const key = inner.replace(/\\(["'\\ntr`])/g, (_, c) => ({ "'": "'", '"': '"', '\\': '\\', n: '\n', t: '\t', r: '\r', '`': '`' })[c] || c)
        if (args.length > 0) {
          const canonicalKey = inner
          const argPart = ', ' + args.join(', ')
          out += `T("${escapeJsString(canonicalKey)}"${argPart})`
        } else {
          out += `T("${escapeJsString(key)}")`
        }
      } else {
        out += src.slice(i, j + 1)
      }
      i = j + 1
      prevChar = '`'
      continue
    }
    out += ch
    if (!/\s/.test(ch)) prevChar = ch
    i += 1
  }
  return out
}

// Skip source files that contain non-UI Chinese (comments / regexes / test strings).
const NO_TRANSLATE = new Set(['00-core.js', '10-dom-caret.js', '20-ui-style-dedup.js', '05-i18n.js'])

function transformSource(name, text) {
  if (NO_TRANSLATE.has(name)) return text
  let code = translateChineseInCode(text)
  // Also wrap Chinese-headed concatenation prefixes like "保存失败：" + expr
  // (where the Chinese literal sits right before ` + ` and after `{` or `,`).
  code = code.replace(/([,{:]\s*)"((?:[^"\\]|\\.)*[\u3400-\u9fff](?:[^"\\]|\\.)*)"\s*\+\s*/g, (full, prefix, inner) => {
    if (inner.startsWith('T(')) return full
    return `${prefix}T("${escapeJsString(inner)}") + `
  })
  return code
}

const files = readdirSync(srcDir).filter((name) => name.endsWith('.js')).sort()
if (files.length === 0) {
  console.error('No source files in', srcDir)
  process.exit(1)
}

// Verify every emitted Chinese key has an English entry.
const i18nSource = readFileSync(join(srcDir, '05-i18n.js'), 'utf8')
const knownKeys = new Set()
for (const m of i18nSource.matchAll(/^\t"((?:[^"\\]|\\.)*)":/gm)) {
  knownKeys.add(JSON.parse('"' + m[1] + '"'))
}
const missing = new Set()
for (const name of files) {
  if (name === '05-i18n.js' || name === files[files.length - 1]) continue
  const text = transformSource(name, readFileSync(join(srcDir, name), 'utf8'))
  for (const m of text.matchAll(/\bT\("((?:[^"\\]|\\.)*)"/g)) {
    const key = JSON.parse('"' + m[1] + '"')
    if (!knownKeys.has(key)) missing.add(key)
  }
  const stripped = text.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
  // Flag untranslated Chinese concatenation prefixes that transformSource didn't wrap.
  for (const m of stripped.matchAll(/"([^"\n]*[\u3400-\u9fff][^"\n]*)"\s*\+/g)) {
    const key = JSON.parse('"' + m[1] + '"')
    if (!knownKeys.has(key)) missing.add('UNWRAPPED CONCAT: ' + key)
  }
}
for (const m of readFileSync(join(srcDir, '00-core.js'), 'utf8').matchAll(/^\t\tconst (?:EMPTY_DICTATION\w+|OFFLINE_NOTICE_TEXT) = "([^"]+)"/gm)) {
  if (!knownKeys.has(m[1])) missing.add(m[1])
}
if (missing.size > 0) {
  console.error('Missing English translations in 05-i18n.js for:\n' + [...missing].map((k) => '  - ' + JSON.stringify(k)).join('\n'))
  process.exit(1)
}

// First (00-core.js: module wrapper) and last (exports tail) keep their own
// indentation; middle files live at top level and get indented into the
// factory body here.
const parts = files.map((name, index) => {
  const text = readFileSync(join(srcDir, name), 'utf8').replace(/\r\n/g, '\n')
  const trimmed = text.replace(/\n+$/, '\n')
  if (index === 0) return trimmed
  if (index === files.length - 1) return '\n' + trimmed
  const transformed = transformSource(name, trimmed)
  return transformed.replace(/\n$/, '').split('\n').map((line) => (line === '' ? '' : '\t\t' + line)).join('\n')
})
const bundle = parts.join('\n')

if (process.argv.includes('--check')) {
  const current = readFileSync(outFile, 'utf8').replace(/\r\n/g, '\n')
  if (current !== bundle) {
    console.error('client.js is out of date. Run: node scripts/build-client.mjs')
    process.exit(1)
  }
  console.log('client.js is in sync with src/client (' + files.length + ' files)')
} else {
  writeFileSync(outFile, bundle, 'utf8')
  console.log('Built client.js from ' + files.length + ' files (' + Buffer.byteLength(bundle, 'utf8') + ' bytes)')
}
