/**
 * Pure, dependency-free helpers shared by the Host plugin and unit tests.
 * No Node or browser globals are required (crypto-free deterministic hashing).
 */

export const MAX_BRANCH_LENGTH = 100

const PROBLEM_ZH = {
  empty: '分支名不能为空',
  'too-long': `分支名过长（不能超过 ${MAX_BRANCH_LENGTH} 个字符）`,
  space: '分支名不能包含空格或空白字符',
  character: '分支名包含 Git 不允许的字符（如 ~ ^ : ? * [ \\ 或控制字符）',
  'leading-dash': '分支名不能以 - 开头',
  'leading-slash': '分支名不能以 / 开头',
  'trailing-slash': '分支名不能以 / 结尾',
  'double-slash': '分支名不能包含连续的 //',
  'double-dot': '分支名不能包含连续的 ..',
  'trailing-dot': '分支名不能以 . 结尾',
  at: '分支名不能单独为 @',
  'at-brace': '分支名不能包含 @{',
  'dot-segment': '分支名每一段都不能以 . 开头',
  'lock-segment': '分支名每一段都不能以 .lock 结尾',
}

const PROBLEM_EN = {
  empty: 'Branch name must not be empty',
  'too-long': `Branch name is too long (max ${MAX_BRANCH_LENGTH} characters)`,
  space: 'Branch name cannot contain whitespace',
  character: 'Branch name contains forbidden Git characters (~ ^ : ? * [ \\ or control characters)',
  'leading-dash': 'Branch name cannot start with -',
  'leading-slash': 'Branch name cannot start with /',
  'trailing-slash': 'Branch name cannot end with /',
  'double-slash': 'Branch name cannot contain //',
  'double-dot': 'Branch name cannot contain ..',
  'trailing-dot': 'Branch name cannot end with .',
  at: 'Branch name cannot be @',
  'at-brace': 'Branch name cannot contain @{',
  'dot-segment': 'A path segment cannot start with .',
  'lock-segment': 'A path segment cannot end with .lock',
}

export function problemText(code, lang = 'zh') {
  const table = lang === 'zh' ? PROBLEM_ZH : PROBLEM_EN
  return table[code] ?? (lang === 'zh' ? '分支名不符合 Git ref 规则' : 'Invalid Git branch name')
}

/** Character class Git forbids anywhere in a ref (same rule set as DSH Forge branch-name.ts). */
const FORBIDDEN = /[\u0000-\u001f\u007f~^:?*[\\]/u

/**
 * Return a branch-name problem code, or null when the name passes Git's ref grammar
 * (plus DSH worktree service's refusal of leading '-' and relativePath checks).
 */
export function branchNameProblem(name) {
  if (typeof name !== 'string' || name.length === 0) return 'empty'
  if (name.length > MAX_BRANCH_LENGTH) return 'too-long'
  if (/\s/u.test(name)) return 'space'
  if (FORBIDDEN.test(name)) return 'character'
  if (name.startsWith('-')) return 'leading-dash'
  if (name.startsWith('/')) return 'leading-slash'
  if (name.endsWith('/')) return 'trailing-slash'
  if (name.includes('//')) return 'double-slash'
  if (name.includes('..')) return 'double-dot'
  if (name.endsWith('.')) return 'trailing-dot'
  if (name === '@') return 'at'
  if (name.includes('@{')) return 'at-brace'
  const segments = name.split('/')
  if (segments.some(segment => segment.length === 0 || segment === '.' || segment === '..')) return 'double-slash'
  if (segments.some(segment => segment.startsWith('.'))) return 'dot-segment'
  if (segments.some(segment => segment.endsWith('.lock'))) return 'lock-segment'
  return null
}

/** Validate an explicit user-typed branch name (never mutates the string). */
export function validateBranchName(name, lang = 'zh') {
  const problem = branchNameProblem(name)
  if (problem !== null) return { ok: false, code: problem, message: problemText(problem, lang) }
  return { ok: true, name }
}

/** WorktreeService relative-path guard (no backslash, colon, '.' or '..' segments). */
export function relativePath(value) {
  return typeof value === 'string'
    && value.length > 0
    && !value.includes('\\')
    && !value.includes(':')
    && value.split('/').every(part => part.length > 0 && part !== '.' && part !== '..')
}

function cleanSlugChars(value, maxLen) {
  const s = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/-{2,}/gu, '-')
    .replace(/^-+|-+$/gu, '')
  const sliced = s.length > maxLen ? s.slice(0, maxLen).replace(/-+$/, '') : s
  return sliced
}

/** Turn LLM text into a flat, kebab-case branch slug with optional prefix. */
export function sanitizeBranchName(raw, prefix = '') {
  let line = String(raw ?? '').split(/\r?\n/u).map(l => l.trim()).find(l => l.length > 0) ?? ''
  // Strip markdown fences, list bullets, numbering, emphasis, headings, surrounding quotes.
  line = line
    .replace(/^#{1,6}\s*/u, '')
    .replace(/^(?:[-+•]|\d+[.)、])\s*/u, '')
    .replace(/[*`]/gu, '')
    .trim()
    .replace(/^['"“”‘’`]+|['"“”‘’`]+$/gu, '')
    .trim()
  const core = cleanSlugChars(line, 40)
  const p = cleanSlugChars(prefix, 20)
  let combined = p ? (core ? `${p}-${core}` : p) : core
  if (combined.length > 40) combined = combined.slice(0, 40).replace(/-+$/, '')
  if (branchNameProblem(combined) !== null || !relativePath(combined)) return ''
  return combined
}

/** Parse a model response into raw string candidates (JSON array preferred, newline fallback). */
export function extractCandidateStrings(rawText) {
  const text = String(rawText ?? '').trim()
  if (!text) return []
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1))
      if (Array.isArray(parsed)) return parsed.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean)
    } catch {
      // fall through to line parsing
    }
  }
  return text.split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('```'))
}

/** Deterministic FNV-1a hex used only to generate collision-free fallback suffixes. */
function hashHex(input) {
  let h = 0x811c9dc5
  const str = String(input)
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'please', 'can', 'you', 'help', 'me',
  'to', 'in', 'on', 'of', 'a', 'an', 'it', 'is', 'are', 'my', 'we', 'our', 'use', 'using', 'make',
])

/** Build a short ASCII task base slug from arbitrary text. */
export function deriveTaskBase(text) {
  const words = String(text ?? '').toLowerCase().match(/[a-z][a-z0-9]{1,16}/gu) ?? []
  const kept = words.filter(w => !STOP_WORDS.has(w)).slice(0, 3)
  return (kept.join('-') || 'task').slice(0, 26).replace(/-+$/, '') || 'task'
}

function withPrefix(base, prefix) {
  const cleanBase = cleanSlugChars(base, 34)
  const p = cleanSlugChars(prefix, 20)
  const full = p ? (cleanBase ? `${p}-${cleanBase}` : p) : cleanBase
  return full.slice(0, 40).replace(/-+$/, '')
}

/**
 * Complete sanitized candidate slugs (already prefixed) with deterministic fallbacks
 * so the returned array has exactly `count` unique, Git-valid branch names that do
 * not collide with `existingNames` (checked case-insensitively for Windows pools).
 */
export function completeCandidates(foundSlugs, seedText, existingNames, count = 4, prefix = '') {
  const target = Math.max(1, Math.floor(count) || 4)
  const existingLower = new Set([...existingNames].map(n => String(n).toLowerCase()))
  const usedLower = new Set()
  const out = []

  const tryAdd = (name) => {
    if (out.length >= target || typeof name !== 'string') return
    if (branchNameProblem(name) !== null || !relativePath(name)) return
    const lower = name.toLowerCase()
    if (existingLower.has(lower) || usedLower.has(lower)) return
    usedLower.add(lower)
    out.push(name)
  }

  for (const slug of foundSlugs || []) tryAdd(slug)

  if (out.length < target) {
    const base = withPrefix(deriveTaskBase(seedText), prefix)
    const variantSeeds = [base]
    for (let n = 2; n <= 12; n++) variantSeeds.push(`${base}-${n}`)
    variantSeeds.push(withPrefix(`wt-${base}`, ''))
    for (const candidate of variantSeeds) tryAdd(candidate)
  }

  for (let attempt = 0; out.length < target && attempt < 2000; attempt++) {
    const hex = hashHex(`${seedText}:${prefix}:${attempt}`).slice(0, 6)
    tryAdd(withPrefix(`wt-${hex}`, ''))
  }
  return out
}

/** Sanitize raw LLM strings and produce a complete, collision-free candidate list. */
export function prepareCandidates(rawModelText, { prefix = '', count = 4, existingNames = [], seedText = '' } = {}) {
  const rawStrings = extractCandidateStrings(rawModelText)
  const slugs = []
  for (const raw of rawStrings) {
    const slug = sanitizeBranchName(raw, prefix)
    if (slug) slugs.push(slug)
  }
  const completed = completeCandidates(slugs, seedText, existingNames, count, prefix)
  return { candidates: completed, rawCount: slugs.length, parsedCount: rawStrings.length }
}

/**
 * Parse `git for-each-ref --format=%(refname)%00%(symref) refs/heads/ refs/remotes/`.
 * Symref entries (such as refs/remotes/origin/HEAD) become defaults, not branch rows.
 */
export function parseGitRefs(stdout, remoteNames = []) {
  const remotesOriginal = [...remoteNames].filter(Boolean)
  const remotesByLength = [...remotesOriginal].sort((a, b) => b.length - a.length)
  const local = []
  const defaults = []
  const byRemote = new Map()
  const defaultSeen = new Set()

  const matchRemote = (ref) => {
    const body = ref.slice('refs/remotes/'.length)
    for (const name of remotesByLength) {
      if (body.startsWith(name + '/')) return { name, shortBranch: body.slice(name.length + 1) }
    }
    const slash = body.indexOf('/')
    if (slash > 0) return { name: body.slice(0, slash), shortBranch: body.slice(slash + 1) }
    return { name: '', shortBranch: body }
  }

  for (const line of String(stdout ?? '').split(/\r?\n/u)) {
    if (!line) continue
    const [ref, symref = ''] = line.split('\u0000')
    if (!ref) continue
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice('refs/heads/'.length)
      if (name) local.push({ ref, name })
      continue
    }
    if (ref.startsWith('refs/remotes/')) {
      const { name: remote, shortBranch } = matchRemote(ref)
      if (symref.startsWith('refs/remotes/')) {
        // Symbolic remote HEAD -> points at the remote's default branch (refs/remotes/<remote>/<branch>).
        const targetBody = symref.slice('refs/remotes/'.length)
        const targetKey = symref
        if (!defaultSeen.has(targetKey) && remote) {
          defaultSeen.add(targetKey)
          defaults.push({ ref: symref, name: targetBody, remote })
        }
        continue
      }
      if (!remote || !shortBranch) continue
      if (!byRemote.has(remote)) byRemote.set(remote, [])
      byRemote.get(remote).push({ ref, name: ref.slice('refs/remotes/'.length) })
    }
  }

  const orderedRemoteNames = []
  for (const r of remotesOriginal) {
    if (byRemote.has(r) && !orderedRemoteNames.includes(r)) orderedRemoteNames.push(r)
  }
  for (const r of byRemote.keys()) {
    if (!orderedRemoteNames.includes(r)) orderedRemoteNames.push(r)
  }

  const remotes = orderedRemoteNames.map(name => ({ name, branches: byRemote.get(name) }))
  return { local, remotes, defaults }
}

/** Normalize slashes and trim trailing separators for path containment comparisons. */
export function normalizeSlashes(p) {
  if (typeof p !== 'string') return ''
  const normalized = p.replace(/\\/gu, '/')
  if (normalized === '/') return normalized
  return normalized.replace(/\/+$/u, '')
}

/** Whether `child` equals or lies inside `parent`. */
export function isPathWithin(parent, child, caseInsensitive = false) {
  const p = normalizeSlashes(parent)
  const c = normalizeSlashes(child)
  if (!p || !c) return false
  if (caseInsensitive) {
    const pl = p.toLowerCase()
    const cl = c.toLowerCase()
    return cl === pl || cl.startsWith(pl + '/')
  }
  return c === p || c.startsWith(p + '/')
}

/**
 * Pure selector for the sidebar session-row worktree icon, reading summary projectionValues.
 * Uses only passive summary data (worktree projection + live workingDirectory projection).
 * Returns a stable primitive `key` so React slot selectors avoid reference churn.
 */
export function selectWorktreeBadge(pv) {
  const rawList = Array.isArray(pv?.worktree) ? pv.worktree : []
  const entries = rawList
    .map(item => (item && typeof item === 'object' && item.worktree && typeof item.worktree === 'object' ? item.worktree : item))
    .filter(w => w && typeof w.path === 'string' && w.path.length > 0)
  if (entries.length === 0) return null

  const cwd = typeof pv?.workingDirectory === 'string' && pv.workingDirectory.length > 0 ? pv.workingDirectory : null
  let chosen = null
  if (cwd !== null) {
    for (const w of entries) {
      if (!isPathWithin(w.path, cwd, true)) continue
      if (!chosen || normalizeSlashes(w.path).length >= normalizeSlashes(chosen.path).length) chosen = w
    }
    if (!chosen) return null
  } else {
    chosen = entries[entries.length - 1]
  }

  const branch = typeof chosen.branch === 'string' && chosen.branch ? chosen.branch : '(detached)'
  const path = chosen.path
  return { key: `${branch}\n${path}`, branch, path }
}
