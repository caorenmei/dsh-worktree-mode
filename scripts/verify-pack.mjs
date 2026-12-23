import { execSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Static command literal (no interpolated input); runs cleanly via shell on Windows and POSIX without DEP0190.
let raw
try {
  raw = execSync('npm pack --dry-run --json --ignore-scripts', {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
} catch (error) {
  console.error('npm pack --dry-run failed:', error?.stderr ? String(error.stderr) : error)
  process.exit(1)
}

const parsed = JSON.parse(raw)
const entry = Array.isArray(parsed) ? parsed[0] : null
const files = new Set((entry?.files ?? []).map(f => f.path))

const required = [
  'lib/index.js',
  'lib/index.d.ts',
  'lib/client.js',
  'cordis.patch.yml',
  'icon.svg',
  'locale/en.json',
  'locale/zh.json',
  'LICENSE',
  'README.md',
  'README.zh-CN.md',
]

let failed = false
for (const rel of required) {
  if (!files.has(rel)) {
    console.error('FAIL: missing from npm pack:', rel)
    failed = true
  }
}
for (const f of files) {
  if (f.startsWith('test/') || f.startsWith('node_modules/') || f.startsWith('scripts/')) {
    console.error('FAIL: unexpected non-runtime file in npm pack:', f)
    failed = true
  }
}

if (failed) {
  console.error('verify-pack: failed')
  process.exit(1)
}
console.log(`verify-pack: PASS (${files.size} packed files verified, tests/node_modules excluded)`)
