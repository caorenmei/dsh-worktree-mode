/** Git branch-name grammar validation shared by Host and browser bundles (pure, zero imports). */

export const MAX_BRANCH_LENGTH = 100

export type BranchProblemCode =
  | 'empty'
  | 'too-long'
  | 'space'
  | 'character'
  | 'leading-dash'
  | 'leading-slash'
  | 'trailing-slash'
  | 'double-slash'
  | 'double-dot'
  | 'trailing-dot'
  | 'at'
  | 'at-brace'
  | 'dot-segment'
  | 'lock-segment'

const PROBLEM_ZH: Record<BranchProblemCode, string> = {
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

const PROBLEM_EN: Record<BranchProblemCode, string> = {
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

export type ValidationResult =
  | { ok: true; name: string }
  | { ok: false; code: BranchProblemCode; message: string }

export function problemText(code: BranchProblemCode, lang: 'zh' | 'en' = 'zh'): string {
  const table = lang === 'zh' ? PROBLEM_ZH : PROBLEM_EN
  return table[code] ?? (lang === 'zh' ? '分支名不符合 Git ref 规则' : 'Invalid Git branch name')
}

/** Character class Git forbids anywhere in a ref (same rule set as DSH Forge branch-name.ts). */
const FORBIDDEN = /[\u0000-\u001f\u007f~^:?*[\\]/u

/**
 * Return a branch-name problem code, or null when the name passes Git's ref grammar
 * (plus DSH worktree service's refusal of leading '-' and relativePath checks).
 */
export function branchNameProblem(name: unknown): BranchProblemCode | null {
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
export function validateBranchName(name: unknown, lang: 'zh' | 'en' = 'zh'): ValidationResult {
  const problem = branchNameProblem(name)
  if (problem !== null) return { ok: false, code: problem, message: problemText(problem, lang) }
  return { ok: true, name: name as string }
}

/** WorktreeService relative-path guard (no backslash, colon, '.' or '..' segments). */
export function relativePath(value: unknown): boolean {
  return typeof value === 'string'
    && value.length > 0
    && !value.includes('\\')
    && !value.includes(':')
    && value.split('/').every(part => part.length > 0 && part !== '.' && part !== '..')
}

export function cleanSlugChars(value: unknown, maxLen: number): string {
  const s = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/-{2,}/gu, '-')
    .replace(/^-+|-+$/gu, '')
  const sliced = s.length > maxLen ? s.slice(0, maxLen).replace(/-+$/, '') : s
  return sliced
}

/** Turn LLM text into a flat, kebab-case branch slug with optional prefix. */
export function sanitizeBranchName(raw: unknown, prefix = ''): string {
  let line = String(raw ?? '').split(/\r?\n/u).map(l => l.trim()).find(l => l.length > 0) ?? ''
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
