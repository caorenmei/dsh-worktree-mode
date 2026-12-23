import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

function assert(condition, message) {
  if (!condition) {
    failures.push(message)
    console.error('FAIL:', message)
  } else {
    console.log('PASS:', message)
  }
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8')
}

function mustExist(rel) {
  const full = path.join(root, rel)
  assert(fs.existsSync(full) && fs.statSync(full).isFile(), `exists: ${rel}`)
  return fs.existsSync(full)
}

mustExist('lib/index.js')
mustExist('lib/index.d.ts')
mustExist('lib/client.js')

const pkg = JSON.parse(read('package.json'))
assert(pkg.private !== true, 'package.json is publishable (no private: true)')
assert(pkg.name === '@caorenmei/dsh-worktree-mode', `package name preserved (${pkg.name})`)
assert(pkg.version === '0.5.0', `package version is 0.5.0 (${pkg.version})`)
assert(pkg.exports?.['.']?.default === pkg.main, 'exports["."].default matches main')
assert(pkg.exports?.['.']?.types === pkg.types, 'exports["."].types matches types')
assert(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] points to lib/client.js')
assert(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch declared')
assert(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform is web')

for (const rel of ['cordis.patch.yml', 'icon.svg', 'LICENSE', 'README.md', 'README.zh-CN.md', 'locale/zh.json', 'locale/en.json']) {
  mustExist(rel)
}
for (const loc of ['locale/zh.json', 'locale/en.json']) {
  const data = JSON.parse(read(loc))
  assert(Boolean(data?.meta?.title && data?.meta?.description), `${loc} has meta.title and meta.description`)
}
assert(read('icon.svg').includes('<svg'), 'icon.svg contains an <svg> root')

const clientCode = read('lib/client.js')
assert(clientCode.includes('window.__ModuleLoader__.load'), 'client bundle registers via window.__ModuleLoader__.load')
assert(clientCode.includes(`"${pkg.name}"`) || clientCode.includes(`'${pkg.name}'`), 'client module id matches package name')

const requireMatches = [...clientCode.matchAll(/require\(\s*["']([^"']+)["']\s*\)/gu)].map(m => m[1])
const requireSet = new Set(requireMatches)
const allowedClientRequire = new Set(['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client'])
assert(requireSet.size > 0, `client bundle calls require() (${[...requireSet].join(', ')})`)
for (const spec of requireSet) {
  assert(allowedClientRequire.has(spec), `client external is baseline module-table entry: ${spec}`)
}
assert(!clientCode.includes('node:'), 'client bundle has no node: imports')
assert(!clientCode.includes('data-wtm-switch-local') && !clientCode.includes('wtm-staged-bar'), 'client bundle no longer renders the bottom switch-to-local bar')
assert(clientCode.includes('worktree-mode.delete-worktree') && clientCode.includes('inspect-worktree-delete') && clientCode.includes('delete-worktree'), 'client bundle registers worktree delete menu and calls its endpoints')
assert(clientCode.includes('wtm-row-icon-local'), 'client bundle renders aligned local folder icon on non-worktree rows')

const hostCode = read('lib/index.js')
const importSpecifiers = [...hostCode.matchAll(/(?:from\s+|import\s*\()\s*["']([^"']+)["']/gu)].map(m => m[1])
for (const spec of new Set(importSpecifiers)) {
  assert(spec.startsWith('node:') || spec === '@deepseek-ai/schemastery', `host runtime import is node builtin or schemastery: ${spec}`)
}

const hostModule = await import(pathToFileURL(path.join(root, 'lib', 'index.js')).href)
assert(typeof hostModule.apply === 'function', 'lib/index.js exports apply()')
assert(typeof hostModule.name === 'string' && hostModule.name.length > 0, 'lib/index.js exports name')
assert(Array.isArray(hostModule.inject), 'lib/index.js exports inject array')
assert(hostCode.includes('inspect-worktree-delete') && hostCode.includes('delete-worktree'), 'host bundle implements inspect-worktree-delete and delete-worktree endpoints')
assert(hostModule.Config && typeof hostModule.Config === 'function', 'lib/index.js exports Config schema')

const defaults = hostModule.Config({})
assert(
  defaults.candidateCount === 4
    && defaults.branchPrefix === ''
    && defaults.timeoutMs === 20_000
    && defaults.maxInputChars === 4000
    && defaults.fetchRemote === false,
  'Config schema produces expected defaults',
)
assert(defaults.worktreeInclude === true, 'Config schema defaults worktreeInclude to true')
const custom = hostModule.Config({ candidateCount: 6, fetchRemote: true, provider: 'p', model: 'm', worktreeInclude: false })
assert(custom.candidateCount === 6 && custom.fetchRemote === true && custom.provider === 'p' && custom.model === 'm' && custom.worktreeInclude === false, 'Config schema accepts custom values including worktreeInclude:false')

if (failures.length > 0) {
  console.error(`verify-build: ${failures.length} check(s) failed`)
  process.exitCode = 1
} else {
  console.log('verify-build: ALL CHECKS PASSED')
}
