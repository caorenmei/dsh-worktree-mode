import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { normalizeSlashes } from '../shared/path'
import { parseGitRefs } from '../shared/git-refs'
import type { InspectResult } from '../shared/protocol'
import type { GitResult } from './types'
import { isWindowsPlatform } from './types'

const GIT_PREFIX = ['--no-optional-locks', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
const GIT_READ_TIMEOUT_MS = 10_000
const INSPECT_CACHE_TTL_MS = 3000

export interface GitRunOptions {
  timeoutMs?: number
  signal?: AbortSignal
  raw?: boolean
  maxBuffer?: number
  input?: string
}

/** Clean git environment (no inherited GIT_DIR / GIT_WORK_TREE overrides, never prompt). */
export function cleanGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('GIT_')) continue
    env[k] = v
  }
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_OPTIONAL_LOCKS = '0'
  env.GIT_NO_LAZY_FETCH = '1'
  env.GIT_LFS_SKIP_SMUDGE = '1'
  env.LC_ALL = 'C'
  return env
}

/** Run git with literal argv (no shell); always resolves GitResult. */
export function runGit(args: string[], cwd: string, options: GitRunOptions = {}): Promise<GitResult> {
  const { timeoutMs = GIT_READ_TIMEOUT_MS, signal, raw = false, maxBuffer = 4 * 1024 * 1024, input } = options
  return new Promise<GitResult>((resolve) => {
    let settled = false
    const finish = (res: GitResult): void => {
      if (settled) return
      settled = true
      resolve(res)
    }
    try {
      const child = execFile(
        'git',
        [...GIT_PREFIX, ...args],
        {
          cwd,
          encoding: 'utf8',
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer,
          env: cleanGitEnv(),
          signal,
          killSignal: 'SIGKILL',
        },
        (error, stdout, stderr) => {
          const out = raw ? String(stdout ?? '') : String(stdout ?? '').trim()
          const err = String(stderr ?? '').trim()
          if (!error) return finish({ exitCode: 0, stdout: out, stderr: err })
          const code = typeof error.code === 'number' ? error.code : 1
          finish({ exitCode: code, stdout: out, stderr: err || String(error.message || error) })
        },
      )
      if (child.stdin) {
        child.stdin.on('error', () => { /* ignore EPIPE when git exits early */ })
        if (typeof input === 'string') child.stdin.end(input, 'utf8')
        else child.stdin.end()
      }
    } catch (error) {
      finish({ exitCode: 1, stdout: '', stderr: String((error as { message?: unknown } | null)?.message || error) })
    }
  })
}

export function canonicalizeExisting(p: string): string {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return path.resolve(p)
  }
}

export async function safeLstat(p: string): Promise<unknown | null> {
  try {
    return await fs.promises.lstat(p)
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'ENOENT') return null
    return { error: String((error as { message?: unknown } | null)?.message || error) }
  }
}

export function sameDirectory(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  const ca = normalizeSlashes(canonicalizeExisting(a))
  const cb = normalizeSlashes(canonicalizeExisting(b))
  return isWindowsPlatform() ? ca.toLowerCase() === cb.toLowerCase() : ca === cb
}

export function createRepoInspector(): {
  inspectRepo: (cwd: unknown, options?: { refresh?: boolean }) => Promise<InspectResult>
  listExistingLocalBranchNames: (cwd: string | undefined, signal?: AbortSignal) => Promise<Set<string>>
  clearCache: () => void
} {
  const inspectCache = new Map<string, { at: number; promise: Promise<InspectResult> }>()

  async function inspectRepo(cwd: unknown, options: { refresh?: boolean } = {}): Promise<InspectResult> {
    if (typeof cwd !== 'string' || !cwd || cwd.includes('\u0000') || cwd.length > 4096 || !path.isAbsolute(cwd)) {
      return { isGit: false }
    }
    const now = Date.now()
    const cached = inspectCache.get(cwd)
    if (!options.refresh && cached && now - cached.at < INSPECT_CACHE_TTL_MS) return cached.promise
    const promise = (async (): Promise<InspectResult> => {
      try {
        const st = await fs.promises.stat(cwd)
        if (!st.isDirectory()) return { isGit: false }
      } catch {
        return { isGit: false }
      }
      const top = await runGit(['rev-parse', '--show-toplevel'], cwd)
      if (top.exitCode !== 0 || !top.stdout) return { isGit: false }
      const topLine = top.stdout.split(/\r?\n/u)[0] ?? top.stdout
      const repositoryRoot = canonicalizeExisting(topLine)
      const sym = await runGit(['symbolic-ref', '--quiet', 'HEAD'], repositoryRoot)
      let currentBranch: string | null = null
      let currentRef: string | null = null
      let headLabel = ''
      if (sym.exitCode === 0 && sym.stdout.startsWith('refs/heads/')) {
        currentBranch = sym.stdout.slice('refs/heads/'.length)
        currentRef = `refs/heads/${currentBranch}`
        headLabel = currentBranch
      } else {
        const short = await runGit(['rev-parse', '--short', 'HEAD'], repositoryRoot)
        headLabel = short.exitCode === 0 && short.stdout ? short.stdout : 'HEAD'
      }
      const remRes = await runGit(['remote'], repositoryRoot)
      const remoteNames = remRes.exitCode === 0
        ? remRes.stdout.split(/\r?\n/u).map(s => s.trim()).filter(Boolean)
        : []
      const refsRes = await runGit(
        ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(symref)', 'refs/heads/', 'refs/remotes/'],
        repositoryRoot,
      )
      const parsed = refsRes.exitCode === 0
        ? parseGitRefs(refsRes.stdout, remoteNames)
        : { local: [], remotes: [], defaults: [] }
      return {
        isGit: true,
        repositoryRoot,
        currentBranch,
        currentRef,
        headLabel,
        defaults: parsed.defaults,
        local: parsed.local,
        remotes: parsed.remotes,
      }
    })()
    inspectCache.set(cwd, { at: now, promise })
    return promise
  }

  async function listExistingLocalBranchNames(cwd: string | undefined, signal?: AbortSignal): Promise<Set<string>> {
    if (!cwd) return new Set()
    const res = await runGit(['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], cwd, { signal })
    if (res.exitCode !== 0 || !res.stdout) return new Set()
    return new Set(res.stdout.split(/\r?\n/u).map(s => s.trim()).filter(Boolean))
  }

  return {
    inspectRepo,
    listExistingLocalBranchNames,
    clearCache: () => inspectCache.clear(),
  }
}
