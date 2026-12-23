import fs from 'node:fs'
import path from 'node:path'
import { validateBranchName } from '../shared/branch'
import { isPathWithin, normalizeSlashes } from '../shared/path'
import { runGit, safeLstat, sameDirectory, canonicalizeExisting } from './git'
import type { AgentLike, WorkingDirectoryLike, WorktreesServiceLike } from './types'
import type { LoggerLike } from './types'
import { errorCodeOf, errorMessageOf, errorNameOf, isWindowsPlatform } from './types'
import { applyWorktreeIncludes } from './worktree-include'
import type { WorktreeIncludeReport } from '../shared/protocol'

const ROLLBACK_TIMEOUT_MS = 30_000

export interface CreateAtomicOptions {
  branch: string
  from?: string | null
  fetch?: boolean
  signal?: AbortSignal
  onStage?: (phase: string) => void
  isCancelRequested?: () => boolean
}

export interface RollbackReport {
  clean: boolean
  remaining: string[]
}

export type AtomicResult =
  | { ok: true; worktree: { path: string; branch: string }; originalCwd: string; includeReport?: WorktreeIncludeReport }
  | { ok: false; code: string; message: string; cancelled: boolean; rollback: RollbackReport | null }

export interface AtomicCreatorDeps {
  getWorktrees: () => WorktreesServiceLike | undefined
  getWorkingDirectory: () => WorkingDirectoryLike | undefined
  lifetimeSignal: AbortSignal
  worktreeIncludeEnabled?: () => boolean
  logger?: LoggerLike
}

/**
 * Atomic transaction factory: wraps built-in `worktrees.create` (which creates branch,
 * checkout and calls `workingDirectory.set` last) with pre-existence guards, per-repository
 * serialization, compensating rollback on any failure/cancel, and post-rollback verification.
 */
export function createAtomicCreator(deps: AtomicCreatorDeps): (agent: AgentLike, options: CreateAtomicOptions) => Promise<AtomicResult> {
  const caseInsensitive = isWindowsPlatform()
  const repoLocks = new Map<string, Promise<void>>()

  function withRepoLock<T>(key: string, body: () => Promise<T>): Promise<T> {
    const prev = repoLocks.get(key) || Promise.resolve()
    const run = prev.then(body, body)
    const tail = run.then(() => undefined, () => undefined)
    repoLocks.set(key, tail)
    void tail.then(() => {
      if (repoLocks.get(key) === tail) repoLocks.delete(key)
    })
    return run
  }

  return async function createWorktreeAtomic(agent, options) {
    const { branch, from = null, fetch = false, signal, onStage, isCancelRequested } = options
    const invalid = validateBranchName(branch, 'zh')
    if (!invalid.ok) {
      return { ok: false, code: invalid.code, message: invalid.message, cancelled: false, rollback: null }
    }

    const worktrees = deps.getWorktrees()
    if (!worktrees || typeof worktrees.create !== 'function') {
      return { ok: false, code: 'WORKTREE_UNAVAILABLE', message: '内置 worktrees 服务不可用', cancelled: false, rollback: null }
    }
    const workingDirectory = deps.getWorkingDirectory()
    if (!workingDirectory || typeof workingDirectory.set !== 'function') {
      return { ok: false, code: 'CWD_SERVICE_UNAVAILABLE', message: '内置 workingDirectory 服务不可用', cancelled: false, rollback: null }
    }

    const session = agent.session
    const startCwd = workingDirectory.get(session) || session?.header?.cwd
    if (typeof startCwd !== 'string' || !startCwd) {
      return { ok: false, code: 'NO_CWD', message: '无法确定会话当前工作目录', cancelled: false, rollback: null }
    }

    return withRepoLock(startCwd, async () => {
      let lockKey = startCwd
      const commonRes = await runGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], startCwd, { signal })
      if (commonRes.exitCode === 0 && commonRes.stdout) {
        const commonLine = commonRes.stdout.split(/\r?\n/u)[0] ?? commonRes.stdout
        lockKey = canonicalizeExisting(path.isAbsolute(commonLine) ? commonLine : path.resolve(startCwd, commonLine))
      }

      return withRepoLock(lockKey, async (): Promise<AtomicResult> => {
        const opSignal = signal ? AbortSignal.any([signal, deps.lifetimeSignal]) : deps.lifetimeSignal
        const originalCwd = workingDirectory.get(session) || startCwd
        const preChecked = { value: false }

        const failEarly = (code: string, message: string): AtomicResult => ({
          ok: false, code, message, cancelled: code === 'CANCELLED', rollback: null,
        })

        // 1. Pre-flight assertions: prove branch & target directory do not pre-exist.
        if (opSignal.aborted || isCancelRequested?.()) {
          return failEarly('CANCELLED', '创建已取消')
        }
        const poolDirCfg = String(worktrees.config?.directory || '.agents/worktrees')
        const topRes = await runGit(['rev-parse', '--show-toplevel'], originalCwd, { signal: opSignal })
        if (topRes.exitCode !== 0 || !topRes.stdout) {
          return failEarly('NOT_GIT_REPO', '当前工作区不是 Git 仓库，无法创建工作树')
        }
        const topLine = topRes.stdout.split(/\r?\n/u)[0] ?? topRes.stdout
        const topLevel = canonicalizeExisting(topLine)
        const poolPath = path.resolve(topLevel, poolDirCfg)
        const targetPath = path.resolve(poolPath, branch)
        if (!isPathWithin(poolPath, targetPath, caseInsensitive) || targetPath === poolPath) {
          return failEarly('INVALID_BRANCH_PATH', '分支名解析出的工作树路径超出允许的池目录范围')
        }

        const showRef = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], topLevel, { signal: opSignal })
        if (showRef.exitCode === 0) {
          return failEarly('WORKTREE_ALREADY_EXISTS', `分支 ${branch} 已存在，请换一个分支名`)
        }
        if (opSignal.aborted || isCancelRequested?.()) return failEarly('CANCELLED', '创建已取消')

        const existingDir = await safeLstat(targetPath)
        if (existingDir !== null) {
          return failEarly('WORKTREE_ALREADY_EXISTS', `目标工作树目录已存在（${targetPath}），请换一个分支名`)
        }

        const wtList = await runGit(['worktree', 'list', '--porcelain'], topLevel, { signal: opSignal })
        if (wtList.exitCode === 0) {
          for (const line of wtList.stdout.split(/\r?\n/u)) {
            if (!line.startsWith('worktree ')) continue
            const wtPath = normalizeSlashes(canonicalizeExisting(line.slice('worktree '.length)))
            const want = normalizeSlashes(targetPath)
            const equal = caseInsensitive ? wtPath.toLowerCase() === want.toLowerCase() : wtPath === want
            if (equal) {
              return failEarly('WORKTREE_ALREADY_EXISTS', `目标路径已有 worktree 登记（${targetPath}），请先执行 git worktree prune 或换一个分支名`)
            }
          }
        }

        // Only after both branch and path are proven absent is rollback allowed to delete them.
        preChecked.value = true

        const rollback = async (): Promise<RollbackReport> => {
          const remaining: string[] = []
          // Fresh timeout signal so rollback still runs even when caller/user aborted opSignal.
          const rbSignal = AbortSignal.timeout(ROLLBACK_TIMEOUT_MS)

          // R1. Restore session working directory FIRST (releases file locks & restores sandbox root).
          try {
            const cur = workingDirectory.get(session)
            if (cur && !sameDirectory(cur, originalCwd)) {
              await workingDirectory.set(agent, originalCwd, rbSignal)
            }
          } catch (error) {
            remaining.push(`恢复工作目录失败：${errorMessageOf(error)}`)
          }

          // R2/R3. Remove checkout and branch (only because preChecked proved they did not pre-exist).
          if (preChecked.value) {
            await runGit(['worktree', 'remove', '--force', '--', targetPath], topLevel, { timeoutMs: 20_000, signal: rbSignal })
            try {
              if (await safeLstat(targetPath) !== null) {
                await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
              }
            } catch (error) {
              remaining.push(`删除工作树目录失败（${targetPath}）：${errorMessageOf(error)}`)
            }
            await runGit(['worktree', 'prune', '--expire=now'], topLevel, { timeoutMs: 15_000, signal: rbSignal })
            await runGit(['branch', '-D', '--', branch], topLevel, { timeoutMs: 15_000, signal: rbSignal })
          }

          // R4. Verify rollback outcome.
          const curAfter = workingDirectory.get(session)
          if (!curAfter || !sameDirectory(curAfter, originalCwd)) {
            remaining.push('会话工作目录尚未确认恢复原路径')
          }
          if (preChecked.value && (await safeLstat(targetPath)) !== null) {
            remaining.push(`目录仍残留：${targetPath}`)
          }
          if (preChecked.value) {
            const refAfter = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], topLevel, { signal: rbSignal })
            if (refAfter.exitCode === 0) remaining.push(`分支仍残留：${branch}`)
          }
          return { clean: remaining.length === 0, remaining }
        }

        let committed: { worktree: { path: string; branch: string }; sourceRoot: string } | null = null
        try {
          opSignal.throwIfAborted()
          onStage?.('prepare')
          const req: { name: string; from?: string; fetch?: boolean } = {
            name: branch,
            ...(from ? { from } : {}),
            ...(fetch ? { fetch: true } : {}),
          }
          const created = await worktrees.create(agent, req, opSignal, (phase) => {
            try { onStage?.(phase) } catch { /* callbacks never break creation */ }
          })

          // Post-condition checks: branch exists, checkout exists, session live cwd moved inside it.
          const curCwd = workingDirectory.get(session)
          const dirStat = await safeLstat(targetPath)
          const refCheck = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], topLevel, { signal: opSignal })
          const createdPath = created?.path || targetPath
          const cwdSwitched = typeof curCwd === 'string' && isPathWithin(createdPath, curCwd, caseInsensitive)

          if (isCancelRequested?.() || opSignal.aborted) {
            throw Object.assign(new Error('用户取消了工作树创建'), { code: 'WORKTREE_CANCELLED' })
          }
          if (!created || typeof created.path !== 'string') {
            throw Object.assign(new Error('worktrees 服务返回结果缺少路径'), { code: 'WORKTREE_RESULT_INVALID' })
          }
          if (!cwdSwitched || dirStat === null || refCheck.exitCode !== 0) {
            throw Object.assign(
              new Error('工作树分支、目录或会话工作目录切换未全部完成（原子性校验未通过）'),
              { code: 'WORKTREE_ATOMIC_INCOMPLETE' },
            )
          }
          committed = {
            worktree: { path: created.path || targetPath, branch: created.branch || branch },
            sourceRoot: created.repositoryRoot && typeof created.repositoryRoot === 'string' ? created.repositoryRoot : topLevel,
          }
        } catch (error) {
          const cancelled = isCancelRequested?.() === true
            || opSignal.aborted
            || errorCodeOf(error) === 'WORKTREE_CANCELLED'
            || errorNameOf(error) === 'AbortError'
            || errorCodeOf(error) === 'ABORT_ERR'
          let rb: RollbackReport
          try {
            rb = await rollback()
          } catch (rbError) {
            rb = { clean: false, remaining: [`回滚执行异常：${errorMessageOf(rbError)}`] }
          }
          const baseMessage = errorMessageOf(error)
          const code = errorCodeOf(error) ?? 'WORKTREE_CREATE_FAILED'
          const message = cancelled
            ? `已取消工作树创建。${rb.clean ? '已完整回滚，原工作目录未受影响。' : `回滚存在未完成项：${rb.remaining.join('；')}`}`
            : `工作树创建失败：${baseMessage}。${rb.clean ? '已自动完整回滚（新建的分支与目录已清理，会话仍在原工作目录）。' : `已恢复原工作目录，但部分残留清理未完成：${rb.remaining.join('；')}`}`
          return { ok: false, code, message, cancelled, rollback: rb }
        }

        if (!committed) {
          return { ok: false, code: 'WORKTREE_CREATE_FAILED', message: '工作树创建未返回结果', cancelled: false, rollback: null }
        }

        // .worktreeinclude post-commit local file seeding: NEVER rolls back an already-committed worktree.
        let includeReport: WorktreeIncludeReport | undefined
        const enabled = deps.worktreeIncludeEnabled ? deps.worktreeIncludeEnabled() : true
        if (enabled) {
          try { onStage?.('include') } catch { /* ignore */ }
          try {
            includeReport = await applyWorktreeIncludes({
              repositoryRoot: committed.sourceRoot,
              worktreePath: committed.worktree.path,
              onWarn: msg => deps.logger?.warn?.(msg),
            })
            deps.logger?.info?.(
              `[worktree-mode] .worktreeinclude for ${committed.worktree.branch}: found=${includeReport.found} copied=${includeReport.copied} skippedExisting=${includeReport.skippedExisting} skippedUnsafe=${includeReport.skippedUnsafe} failed=${includeReport.failed} limitExceeded=${includeReport.limitExceeded}`,
            )
          } catch (includeErr) {
            const msg = errorMessageOf(includeErr)
            includeReport = { found: true, matched: 0, copied: 0, skippedExisting: 0, skippedUnsafe: 0, failed: 0, limitExceeded: false, error: msg }
            deps.logger?.warn?.(`[worktree-mode] .worktreeinclude unexpected error (ignored): ${msg}`)
          }
        }

        return {
          ok: true,
          worktree: committed.worktree,
          originalCwd,
          ...(includeReport ? { includeReport } : {}),
        }
      })
    })
  }
}
