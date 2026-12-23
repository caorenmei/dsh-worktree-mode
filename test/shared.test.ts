import { describe, expect, it } from 'vitest'
import {
  MAX_BRANCH_LENGTH,
  branchNameProblem,
  problemText,
  relativePath,
  sanitizeBranchName,
  validateBranchName,
} from '../src/shared/branch'
import {
  completeCandidates,
  deriveTaskBase,
  extractCandidateStrings,
  prepareCandidates,
} from '../src/shared/candidates'
import { parseGitRefs } from '../src/shared/git-refs'
import { isPathWithin, normalizeSlashes } from '../src/shared/path'
import { worktreeBadgeKeyOf } from '../src/shared/badge'

describe('branch name validation', () => {
  it('accepts valid git branch names', () => {
    for (const good of ['main', 'feat/login-fix', 'fix_1.2', 'a', 'feature/x-y-z-123']) {
      expect(branchNameProblem(good), good).toBeNull()
      expect(validateBranchName(good, 'en')).toEqual({ ok: true, name: good })
    }
  })

  it('rejects invalid git names with specific codes', () => {
    const cases: Array<[unknown, string]> = [
      ['', 'empty'],
      [undefined, 'empty'],
      ['a'.repeat(MAX_BRANCH_LENGTH + 1), 'too-long'],
      ['has space', 'space'],
      ['bad~name', 'character'],
      ['bad:name', 'character'],
      ['-lead', 'leading-dash'],
      ['/lead', 'leading-slash'],
      ['trail/', 'trailing-slash'],
      ['a//b', 'double-slash'],
      ['a..b', 'double-dot'],
      ['trail.', 'trailing-dot'],
      ['@', 'at'],
      ['a@{b', 'at-brace'],
      ['.hidden/x', 'dot-segment'],
      ['foo.lock/bar', 'lock-segment'],
      ['a.lock', 'lock-segment'],
    ]
    for (const [input, code] of cases) {
      expect(branchNameProblem(input)).toBe(code)
      const res = validateBranchName(input, 'zh')
      expect(res.ok).toBe(false)
      if (!res.ok) {
        expect(res.code).toBe(code)
        expect(res.message.length).toBeGreaterThan(0)
      }
    }
  })

  it('provides both Chinese and English problem messages', () => {
    expect(problemText('empty', 'zh')).toContain('空')
    expect(problemText('empty', 'en')).toContain('empty')
  })

  it('enforces worktree relative path rules', () => {
    expect(relativePath('pool/worktree')).toBe(true)
    expect(relativePath('../escape')).toBe(false)
    expect(relativePath('a\\b')).toBe(false)
    expect(relativePath('C:/drive')).toBe(false)
    expect(relativePath('.')).toBe(false)
    expect(relativePath('')).toBe(false)
  })

  it('sanitizes LLM output into kebab-case slugs', () => {
    expect(sanitizeBranchName('- **Fix Login Retry**\nextra')).toBe('fix-login-retry')
    expect(sanitizeBranchName('1. "Add user profile"')).toBe('add-user-profile')
    expect(sanitizeBranchName('修复登录问题')).toBe('')
    expect(sanitizeBranchName('clean branch', 'wt')).toBe('wt-clean-branch')
    expect(sanitizeBranchName('x'.repeat(80)).length).toBeLessThanOrEqual(40)
  })
})

describe('candidate extraction and completion', () => {
  it('extracts JSON arrays inside markdown fences and falls back to lines', () => {
    expect(extractCandidateStrings('Here:\n```json\n["one","two","three"]\n```\nDone')).toEqual(['one', 'two', 'three'])
    expect(extractCandidateStrings('not json\nsecond line')).toEqual(['not json', 'second line'])
    expect(extractCandidateStrings('```\na-b\nc-d\n```')).toEqual(['a-b', 'c-d'])
    expect(extractCandidateStrings('')).toEqual([])
  })

  it('derives a task slug with stopwords removed', () => {
    expect(deriveTaskBase('Please fix the login timeout for me')).toBe('fix-login-timeout')
    expect(deriveTaskBase('中文任务描述')).toBe('task')
  })

  it('completes candidates without colliding with existing names case-insensitively', () => {
    const out = completeCandidates(['fix-login', 'fix-login'], 'fix login page', ['FIX-LOGIN'], 4, 'wt')
    expect(out.length).toBe(4)
    expect(new Set(out.map(s => s.toLowerCase())).size).toBe(4)
    expect(out.every(name => branchNameProblem(name) === null)).toBe(true)
    expect(out.every(name => name.toLowerCase() !== 'fix-login')).toBe(true)
    expect(out.some(name => name.startsWith('wt-'))).toBe(true)
  })

  it('prepares sanitized candidates with accurate counters', () => {
    const res = prepareCandidates('["Fix Login!", "fix-login", "bad name"]', { prefix: 'feat', count: 3, seedText: 'login' })
    expect(res.parsedCount).toBe(3)
    expect(res.candidates.length).toBe(3)
    expect(res.candidates[0]).toBe('feat-fix-login')
    expect(res.rawCount).toBeGreaterThanOrEqual(1)
  })
})

describe('git refs parsing and paths', () => {
  it('parses local refs, remote default symrefs and overlapping remote prefixes', () => {
    const stdout = [
      'refs/heads/main\u0000',
      'refs/heads/develop\u0000',
      'refs/remotes/origin-team/feature\u0000',
      'refs/remotes/origin-team/HEAD\u0000refs/remotes/origin-team/main',
      'refs/remotes/origin/feature\u0000',
      'refs/remotes/origin/HEAD\u0000refs/remotes/origin/main',
    ].join('\n')
    const parsed = parseGitRefs(stdout, ['origin', 'origin-team'])
    expect(parsed.local.map(x => x.name)).toEqual(['main', 'develop'])
    expect(parsed.defaults.map(d => d.remote)).toEqual(['origin-team', 'origin'])
    expect(parsed.defaults[0]).toMatchObject({ ref: 'refs/remotes/origin-team/main', name: 'origin-team/main', remote: 'origin-team' })
    // Group order preserves git remote order (remotesOriginal order)
    expect(parsed.remotes.map(r => r.name)).toEqual(['origin', 'origin-team'])
    const originTeam = parsed.remotes.find(r => r.name === 'origin-team')
    expect(originTeam?.branches.map(b => b.name)).toEqual(['origin-team/feature'])
    const origin = parsed.remotes.find(r => r.name === 'origin')
    expect(origin?.branches.map(b => b.name)).toEqual(['origin/feature'])
  })

  it('normalizes path containment checks across separators and case', () => {
    expect(normalizeSlashes('C:\\repo\\pool\\')).toBe('C:/repo/pool')
    expect(normalizeSlashes('/')).toBe('/')
    expect(isPathWithin('C:\\repo\\pool', 'c:/repo/pool/branch/file.txt', true)).toBe(true)
    expect(isPathWithin('C:\\repo\\pool', 'c:/repo/pool', true)).toBe(true)
    expect(isPathWithin('C:\\repo\\pool', 'c:/repo/pool2', true)).toBe(false)
    expect(isPathWithin('C:\\Repo', 'c:/repo/x', false)).toBe(false)
  })

  it('selects the worktree badge matching the live working directory', () => {
    const pv = {
      worktree: [
        { worktree: { path: '/repo/.agents/worktrees/a', branch: 'a' }, owned: true },
        { worktree: { path: '/repo/.agents/worktrees/b', branch: 'b' }, owned: true },
      ],
      workingDirectory: '/repo/.agents/worktrees/b/src',
    }
    expect(worktreeBadgeKeyOf(pv)).toBe('b\n/repo/.agents/worktrees/b')
    expect(worktreeBadgeKeyOf({ ...pv, workingDirectory: '/other/path' })).toBeNull()
    expect(worktreeBadgeKeyOf({ worktree: pv.worktree })).toBe('b\n/repo/.agents/worktrees/b')
    expect(worktreeBadgeKeyOf({})).toBeNull()
  })
})
