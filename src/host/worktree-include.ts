import fs from 'node:fs'
import path from 'node:path'
import type { WorktreeIncludeReport } from '../shared/protocol'
import { isPathWithin } from '../shared/path'
import { runGit } from './git'
import { errorMessageOf, isWindowsPlatform } from './types'

export const WORKTREE_INCLUDE_FILENAME = '.worktreeinclude'

const DEFAULT_MAX_FILES = 1000
const DEFAULT_MAX_TOTAL_BYTES = 100 * 1024 * 1024
const DEFAULT_MAX_RULES_CHARS = 16_000
const CHECK_IGNORE_BATCH = 1000

/**
 * Read `<repositoryRoot>/.worktreeinclude` as a regular non-symlink file and clean lines:
 * strip UTF-8 BOM, trim line whitespace, drop blank lines and `#` comments, preserve order (`!` order-sensitive).
 */
export function readWorktreeIncludeRules(repositoryRoot: string): { exists: boolean; rules: string[]; error?: string } {
  const filePath = path.join(repositoryRoot, WORKTREE_INCLUDE_FILENAME)
  let st: fs.Stats | undefined
  try {
    st = fs.lstatSync(filePath, { throwIfNoEntry: false })
  } catch (e) {
    return { exists: false, rules: [], error: errorMessageOf(e) }
  }
  if (!st || !st.isFile() || st.isSymbolicLink()) return { exists: false, rules: [] }

  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/u, '')
    const rules = raw
      .split(/\r?\n/u)
      .map(line => line.trim())
      .filter(line => line.length > 0 && !line.startsWith('#'))
    return { exists: true, rules }
  } catch (e) {
    return { exists: false, rules: [], error: errorMessageOf(e) }
  }
}

function isSafeRelPath(rel: unknown): rel is string {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 4096) return false
  if (rel.includes('\0') || rel.includes('\\') || rel.startsWith('/')) return false
  if (/^[A-Za-z]:/u.test(rel)) return false
  const norm = path.posix.normalize(rel)
  if (norm === '..' || norm.startsWith('../') || norm === '.') return false
  const parts = norm.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || part === '.git') return false
  }
  return true
}

function realPathNoGitInside(repoReal: string, absPath: string): string | null {
  try {
    const real = fs.realpathSync(absPath)
    if (!isPathWithin(repoReal, real, isWindowsPlatform())) return null
    const rel = path.relative(repoReal, real)
    for (const seg of rel.split(path.sep)) {
      if (seg.toLowerCase() === '.git') return null
    }
    return real
  } catch {
    return null
  }
}

interface PreparedFile {
  rel: string
  srcReal: string
  size: number
  mode: number
}

/**
 * Apply `.worktreeinclude` protocol: copy gitignored, untracked files matching gitignore rules from
 * repositoryRoot into the newly created worktree. Never overwrites existing files/links, never touches
 * tracked files or .git, and enforces batch limits. Any failure only returns report details (never throws).
 */
export async function applyWorktreeIncludes(options: {
  repositoryRoot: string
  worktreePath: string
  maxFiles?: number
  maxTotalBytes?: number
  maxRulesChars?: number
  onWarn?: (msg: string) => void
}): Promise<WorktreeIncludeReport> {
  const {
    repositoryRoot,
    worktreePath,
    maxFiles = DEFAULT_MAX_FILES,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    maxRulesChars = DEFAULT_MAX_RULES_CHARS,
    onWarn,
  } = options

  const report: WorktreeIncludeReport = {
    found: false,
    matched: 0,
    copied: 0,
    skippedExisting: 0,
    skippedUnsafe: 0,
    failed: 0,
    limitExceeded: false,
  }

  try {
    const read = readWorktreeIncludeRules(repositoryRoot)
    report.found = read.exists
    if (read.error) {
      report.error = read.error
      onWarn?.(`[worktree-mode] .worktreeinclude read warning: ${read.error}`)
      return report
    }
    if (!read.exists || read.rules.length === 0) return report

    const rulesChars = read.rules.reduce((acc, r) => acc + r.length + 8, 0)
    if (rulesChars > maxRulesChars) {
      report.limitExceeded = true
      report.error = `rules argument size ${rulesChars} exceeds limit ${maxRulesChars}`
      onWarn?.(`[worktree-mode] .worktreeinclude skipped entirely: ${report.error}`)
      return report
    }

    const lsArgs = ['ls-files', '--others', '--ignored', '-z']
    for (const rule of read.rules) lsArgs.push('-x', rule)
    const ls = await runGit(lsArgs, repositoryRoot, {
      raw: true,
      timeoutMs: 60_000,
      signal: AbortSignal.timeout(60_000),
      maxBuffer: 32 * 1024 * 1024,
    })
    if (ls.exitCode !== 0) {
      report.error = ls.stderr || 'git ls-files failed'
      onWarn?.(`[worktree-mode] .worktreeinclude ls-files failed: ${report.error}`)
      return report
    }

    const rawCandidates = ls.stdout.split('\0').filter(Boolean)
    const safeRelList = Array.from(new Set(rawCandidates.filter(isSafeRelPath))).sort()

    // Intersect with repo's real gitignore rules via `git check-ignore -z --stdin` (accept exit 0 or 1).
    const ignoredSet = new Set<string>()
    for (let i = 0; i < safeRelList.length; i += CHECK_IGNORE_BATCH) {
      const batch = safeRelList.slice(i, i + CHECK_IGNORE_BATCH)
      const ci = await runGit(['check-ignore', '-z', '--stdin'], repositoryRoot, {
        raw: true,
        input: batch.join('\0') + '\0',
        timeoutMs: 60_000,
        signal: AbortSignal.timeout(60_000),
        maxBuffer: 16 * 1024 * 1024,
      })
      if (ci.exitCode === 0 || ci.exitCode === 1) {
        for (const p of ci.stdout.split('\0')) {
          if (p) ignoredSet.add(p)
        }
      } else {
        onWarn?.(`[worktree-mode] .worktreeinclude check-ignore warning: ${ci.stderr || ci.exitCode}`)
      }
    }

    const selected = safeRelList.filter(rel => ignoredSet.has(rel))
    report.matched = selected.length
    if (selected.length === 0) return report

    // Pre-stat & validate all sources BEFORE copying anything (batch atomicity on limits).
    let repoReal = repositoryRoot
    try { repoReal = fs.realpathSync(repositoryRoot) } catch { /* use resolved path */ }

    const prepared: PreparedFile[] = []
    for (const rel of selected) {
      const srcAbs = path.resolve(repositoryRoot, ...rel.split('/'))
      if (!isPathWithin(repositoryRoot, srcAbs, isWindowsPlatform())) {
        report.skippedUnsafe++
        continue
      }
      const lst = fs.lstatSync(srcAbs, { throwIfNoEntry: false })
      if (!lst) {
        report.skippedUnsafe++
        continue
      }
      const srcReal = realPathNoGitInside(repoReal, srcAbs)
      if (!srcReal) {
        report.skippedUnsafe++
        continue
      }
      const realSt = fs.statSync(srcReal, { throwIfNoEntry: false })
      if (!realSt || !realSt.isFile()) {
        report.skippedUnsafe++
        continue
      }
      prepared.push({ rel, srcReal, size: realSt.size, mode: lst.mode })
    }

    const totalBytes = prepared.reduce((acc, f) => acc + f.size, 0)
    if (prepared.length > maxFiles || totalBytes > maxTotalBytes) {
      report.limitExceeded = true
      report.error = `limits exceeded (${prepared.length} files, ${totalBytes} bytes > ${maxFiles} files / ${maxTotalBytes} bytes)`
      onWarn?.(`[worktree-mode] .worktreeinclude skipped entirely (batch limit): ${report.error}`)
      return report
    }

    const destRoot = path.resolve(worktreePath)
    for (const item of prepared) {
      try {
        const segments = item.rel.split('/')
        let cur = destRoot
        let unsafeParent = false
        for (let s = 0; s < segments.length - 1; s++) {
          cur = path.join(cur, segments[s] as string)
          const st = fs.lstatSync(cur, { throwIfNoEntry: false })
          if (st) {
            if (st.isSymbolicLink() || !st.isDirectory()) {
              unsafeParent = true
              break
            }
          } else {
            fs.mkdirSync(cur)
          }
        }
        if (unsafeParent) {
          report.skippedUnsafe++
          continue
        }

        const dstAbs = path.join(cur, segments[segments.length - 1] as string)
        if (!isPathWithin(destRoot, dstAbs, isWindowsPlatform())) {
          report.skippedUnsafe++
          continue
        }
        if (fs.lstatSync(dstAbs, { throwIfNoEntry: false })) {
          report.skippedExisting++
          continue
        }

        try {
          fs.copyFileSync(item.srcReal, dstAbs, fs.constants.COPYFILE_EXCL)
          try { fs.chmodSync(dstAbs, item.mode & 0o777) } catch { /* mode preserve best-effort */ }
          report.copied++
        } catch (e) {
          if ((e as { code?: string } | null)?.code === 'EEXIST') report.skippedExisting++
          else report.failed++
        }
      } catch (e) {
        report.failed++
        onWarn?.(`[worktree-mode] .worktreeinclude copy file warning (${item.rel}): ${errorMessageOf(e)}`)
      }
    }

    if (report.failed > 0) onWarn?.(`[worktree-mode] .worktreeinclude completed with ${report.failed} failed file(s): copied=${report.copied}`)
    return report
  } catch (e) {
    report.error = errorMessageOf(e)
    onWarn?.(`[worktree-mode] .worktreeinclude error (worktree creation unaffected): ${report.error}`)
    return report
  }
}
