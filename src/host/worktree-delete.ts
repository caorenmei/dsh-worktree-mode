import fs from 'node:fs'
import path from 'node:path'
import type { MergeState, WorktreeDeleteInspect, WorktreeDeleteResult } from '../shared/protocol'
import { isPathWithin, normalizeSlashes } from '../shared/path'
import { runGit, sameDirectory } from './git'
import type { HoldController } from './hold'
import type {
  AgentLike,
  HostContextLike,
  SessionEventLike,
  SessionQueryLike,
  WorkingDirectoryLike,
  WorktreesServiceLike,
} from './types'
import { errorMessageOf, isRecord, withTimeoutPromise } from './types'

export interface BaseRecord {
  from: string | null
  baseLabel: string
}

interface CreatedWorktreeRec {
  path: string
  branch: string
  baseCommit: string | null
  repositoryRoot: string
}

interface SessionCtx {
  liveAgent: AgentLike | null
  events: SessionEventLike[]
  currentCwd: string | null
  running: boolean
  target: CreatedWorktreeRec | null
}

type InspectOutcome =
  | { ok: true; value: WorktreeDeleteInspect }
  | { ok: false; code: string; message: string }

type DeleteOutcome =
  | { ok: true; value: WorktreeDeleteResult }
  | { ok: false; code: string; message: string }

export function worktreePathKey(p: string): string {
  return normalizeSlashes(path.resolve(p)).toLowerCase()
}

function readSessionEvents(session: AgentLike['session'] | undefined): SessionEventLike[] {
  if (!session) return []
  try {
    if (typeof session.snapshotEvents === 'function') return session.snapshotEvents() ?? []
    if (typeof session.ownEvents === 'function') return session.ownEvents() ?? []
  } catch { /* ignore */ }
  return []
}

function cwdFromEvents(events: SessionEventLike[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e?.type === 'workspace-root/change' && isRecord(e.data) && typeof e.data.cwd === 'string' && e.data.cwd) {
      return e.data.cwd
    }
  }
  return null
}

interface WtListEntry {
  path: string
  branch: string | null
  locked: boolean
}

function parseWorktreeList(stdout: string): WtListEntry[] {
  const blocks = stdout.split(/\r?\n\s*\r?\n/u).filter(b => b.trim().length > 0)
  const out: WtListEntry[] = []
  for (const block of blocks) {
    const lines = block.split(/\r?\n/u).map(l => l.trim()).filter(Boolean)
    let p = ''
    let branch: string | null = null
    let locked = false
    for (const line of lines) {
      if (line.startsWith('worktree ')) p = line.slice('worktree '.length).trim()
      else if (line.startsWith('branch refs/heads/')) branch = line.slice('branch refs/heads/'.length)
      else if (line === 'locked' || line.startsWith('locked ')) locked = true
    }
    if (p) out.push({ path: p, branch, locked })
  }
  return out
}

export function createWorktreeDeleteController(deps: {
  ctx: HostContextLike
  hold: HoldController
  baseByWorktreePath: Map<string, BaseRecord>
}) {
  const { ctx, hold, baseByWorktreePath } = deps
  const queues = new Map<string, Promise<unknown>>()

  function getLiveAgent(sessionId: string): AgentLike | null {
    const agents = ctx.get('agents') as { get?: (id: string) => AgentLike | undefined } | undefined
    try { return agents?.get?.(sessionId) ?? null } catch { return null }
  }

  async function resolveSessionCtx(sessionId: string): Promise<SessionCtx> {
    const live = getLiveAgent(sessionId)
    let events: SessionEventLike[] = []
    let currentCwd: string | null = null
    let running = false

    if (live?.session) {
      events = readSessionEvents(live.session)
      running = live.status === 'running'
      const wd = ctx.get('workingDirectory') as WorkingDirectoryLike | undefined
      try {
        const got = wd?.get?.(live.session)
        if (typeof got === 'string' && got) currentCwd = got
      } catch { /* fallback to log/header */ }
      if (!currentCwd) currentCwd = cwdFromEvents(events) || live.session.header?.cwd || null
    } else {
      const sq = ctx.get('sessionQuery') as SessionQueryLike | undefined
      if (typeof sq?.readSession !== 'function') return { liveAgent: null, events: [], currentCwd: null, running: false, target: null }
      try {
        const snap = await sq.readSession(sessionId)
        events = Array.isArray(snap?.events) ? snap.events : []
        currentCwd = cwdFromEvents(events) || (snap?.session?.cwd ?? null)
      } catch {
        return { liveAgent: null, events: [], currentCwd: null, running: false, target: null }
      }
    }

    const byPath = new Map<string, CreatedWorktreeRec>()
    for (const e of events) {
      if (e?.type !== 'plugin:worktree/created' || !isRecord(e.data)) continue
      const d = e.data
      if (typeof d.path !== 'string' || !d.path) continue
      if (typeof d.repositoryRoot !== 'string' || !d.repositoryRoot) continue
      const branch = typeof d.branch === 'string' && d.branch ? d.branch : '(detached)'
      const baseCommit = typeof d.baseCommit === 'string' && d.baseCommit ? d.baseCommit : null
      byPath.set(worktreePathKey(d.path), { path: d.path, branch, baseCommit, repositoryRoot: d.repositoryRoot })
    }

    let target: CreatedWorktreeRec | null = null
    if (currentCwd) {
      for (const rec of byPath.values()) {
        if (!isPathWithin(rec.path, currentCwd, true)) continue
        if (!target || normalizeSlashes(rec.path).length >= normalizeSlashes(target.path).length) target = rec
      }
    }

    return { liveAgent: live, events, currentCwd, running, target }
  }

  function assertSafePath(worktreePath: string, repositoryRoot: string): boolean {
    const wtResolved = path.resolve(worktreePath)
    const rootResolved = path.resolve(repositoryRoot)
    if (wtResolved === rootResolved) return false
    return isPathWithin(rootResolved, wtResolved, true)
  }

  async function refExists(ref: string, cwd: string): Promise<boolean> {
    if (!ref.startsWith('refs/heads/') && !ref.startsWith('refs/remotes/')) return false
    const res = await runGit(['rev-parse', '--verify', '--quiet', ref], cwd)
    return res.exitCode === 0
  }

  async function resolveBaseline(rec: CreatedWorktreeRec, repositoryRoot: string): Promise<{ ref: string | null; label: string }> {
    const recorded = baseByWorktreePath.get(worktreePathKey(rec.path))
    if (recorded?.from && (recorded.from.startsWith('refs/heads/') || recorded.from.startsWith('refs/remotes/'))) {
      if (await refExists(recorded.from, repositoryRoot)) {
        const label = recorded.baseLabel && recorded.baseLabel !== 'HEAD'
          ? recorded.baseLabel
          : recorded.from.replace(/^refs\/(?:heads|remotes)\//u, '')
        return { ref: recorded.from, label }
      }
    }

    const cur = await runGit(['branch', '--show-current'], repositoryRoot)
    if (cur.exitCode === 0 && cur.stdout) {
      const ref = `refs/heads/${cur.stdout}`
      if (await refExists(ref, repositoryRoot)) return { ref, label: cur.stdout }
    }

    const fallbacks: Array<{ ref: string; label: string }> = [
      { ref: 'refs/heads/main', label: 'main' },
      { ref: 'refs/heads/master', label: 'master' },
    ]
    for (const item of fallbacks) {
      if (await refExists(item.ref, repositoryRoot)) return item
    }
    const originHead = await runGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], repositoryRoot)
    if (originHead.exitCode === 0 && originHead.stdout.startsWith('origin/')) {
      const ref = `refs/remotes/${originHead.stdout}`
      if (await refExists(ref, repositoryRoot)) return { ref, label: originHead.stdout }
    }
    return { ref: null, label: '(unknown)' }
  }

  async function inspect(sessionId: string): Promise<InspectOutcome> {
    const sctx = await resolveSessionCtx(sessionId)
    if (!sctx.target || !sctx.currentCwd || !isPathWithin(sctx.target.path, sctx.currentCwd, true)) {
      return { ok: false, code: 'worktree-mode/not-worktree', message: '当前会话不在记录的工作树目录中' }
    }
    const rec = sctx.target
    if (!assertSafePath(rec.path, rec.repositoryRoot)) {
      return { ok: false, code: 'worktree-mode/unsafe-path', message: '工作树路径未通过安全校验（不在源仓库内部或等于仓库根）' }
    }
    const repositoryRoot = rec.repositoryRoot
    const worktreePath = rec.path

    const wl = await runGit(['worktree', 'list', '--porcelain'], repositoryRoot)
    if (wl.exitCode !== 0) {
      return { ok: false, code: 'worktree-mode/git-failed', message: wl.stderr || '无法读取 git worktree 列表' }
    }
    const entries = parseWorktreeList(wl.stdout)
    const matching = entries.find(e => sameDirectory(e.path, worktreePath)) || null
    const worktreeRegistered = Boolean(matching)
    const locked = Boolean(matching?.locked)
    const worktreeExists = fs.existsSync(worktreePath)

    const brRef = `refs/heads/${rec.branch}`
    const branchExists = rec.branch !== '(detached)'
      ? (await runGit(['show-ref', '--verify', '--quiet', brRef], repositoryRoot)).exitCode === 0
      : false

    const baseline = await resolveBaseline(rec, repositoryRoot)

    let tip: string | null = null
    let dirtyCount = 0
    if (worktreeExists) {
      const head = await runGit(['rev-parse', 'HEAD'], worktreePath)
      if (head.exitCode === 0 && head.stdout) tip = head.stdout
      const st = await runGit(['status', '--porcelain'], worktreePath)
      if (st.exitCode === 0) dirtyCount = st.stdout.split(/\r?\n/u).filter(line => line.trim().length > 0).length
    }
    if (!tip && branchExists) tip = brRef
    if (!tip && rec.baseCommit) tip = rec.baseCommit

    let mergeState: MergeState = 'unknown'
    let unmergedCount = 0
    if (baseline.ref && tip) {
      const mb = await runGit(['merge-base', '--is-ancestor', tip, baseline.ref], repositoryRoot)
      if (mb.exitCode === 0) {
        mergeState = 'merged'
        unmergedCount = 0
      } else if (mb.exitCode === 1) {
        mergeState = 'unmerged'
        const cnt = await runGit(['rev-list', '--count', `${baseline.ref}..${tip}`], repositoryRoot)
        const parsed = Number.parseInt(cnt.stdout.trim(), 10)
        unmergedCount = cnt.exitCode === 0 && Number.isFinite(parsed) && parsed > 0 ? parsed : 0
      }
    }

    return {
      ok: true,
      value: {
        sessionId,
        branch: rec.branch,
        worktreePath,
        repositoryRoot,
        baselineBranch: baseline.label,
        mergeState,
        unmergedCount,
        dirtyCount,
        branchExists,
        worktreeRegistered,
        worktreeExists,
        locked,
        running: sctx.running,
        liveInWorktree: Boolean(sctx.currentCwd && isPathWithin(worktreePath, sctx.currentCwd, true)),
      },
    }
  }

  async function doDelete(sessionId: string): Promise<DeleteOutcome> {
    // Cancel any stray first-message naming modal on this session before touching its directory.
    if (hold.holds.has(sessionId)) {
      try { await hold.cancelSendRpc(sessionId, undefined) } catch { /* continue */ }
    }

    const initial = await inspect(sessionId)
    if (!initial.ok) return initial
    if (initial.value.locked) {
      return { ok: false, code: 'worktree-mode/worktree-locked', message: '工作树已被 git lock 锁定，请先在 git 中解锁后再删除' }
    }

    const repositoryRoot = initial.value.repositoryRoot
    const worktreePath = initial.value.worktreePath
    if (!assertSafePath(worktreePath, repositoryRoot)) {
      return { ok: false, code: 'worktree-mode/unsafe-path', message: '工作树路径未通过安全校验' }
    }

    // 1. Stop any active turn cleanly so nothing is still writing into the worktree during removal.
    const live = getLiveAgent(sessionId)
    const wd = ctx.get('workingDirectory') as WorkingDirectoryLike | undefined
    if (live) {
      if (live.status === 'running' && typeof live.cancel === 'function') {
        try { live.cancel({ kind: 'user' }) } catch { /* ignore */ }
        if (typeof live.whenIdle === 'function') {
          await Promise.race([live.whenIdle().catch(() => undefined), withTimeoutPromise(10_000)])
        }
      }

      // 2. Move live session cwd out of the worktree BEFORE removing its directory.
      let cwdNow: string | null = null
      try {
        const got = wd?.get?.(live.session)
        if (typeof got === 'string') cwdNow = got
      } catch { /* ignore */ }
      if (!cwdNow) cwdNow = cwdFromEvents(readSessionEvents(live.session))

      if (cwdNow && isPathWithin(worktreePath, cwdNow, true)) {
        const wtSvc = ctx.get('worktrees') as WorktreesServiceLike | undefined
        if (typeof wtSvc?.exit === 'function') {
          try { await wtSvc.exit(live) } catch { /* fall back to workingDirectory.set below */ }
        }
        let after: string | null = null
        try {
          const got = wd?.get?.(live.session)
          if (typeof got === 'string') after = got
        } catch { /* ignore */ }
        if (after && isPathWithin(worktreePath, after, true) && wd && typeof wd.set === 'function') {
          try { await wd.set(live, repositoryRoot) } catch (e) {
            return { ok: false, code: 'worktree-mode/cwd-switch-failed', message: `切回源仓库目录失败：${errorMessageOf(e)}` }
          }
        } else if (!after || isPathWithin(worktreePath, after, true)) {
          if (wd && typeof wd.set === 'function') {
            try { await wd.set(live, repositoryRoot) } catch (e) {
              return { ok: false, code: 'worktree-mode/cwd-switch-failed', message: `切回源仓库目录失败：${errorMessageOf(e)}` }
            }
          }
        }

        let finalCwd: string | null = null
        try {
          const got = wd?.get?.(live.session)
          if (typeof got === 'string') finalCwd = got
        } catch { /* ignore */ }
        if (finalCwd && isPathWithin(worktreePath, finalCwd, true)) {
          return { ok: false, code: 'worktree-mode/cwd-switch-failed', message: '会话当前工作目录仍在待删除工作树内，已中止删除' }
        }
      }
    }

    // 3. Remove worktree checkout and registration, NEVER the branch ref.
    const wlBefore = await runGit(['worktree', 'list', '--porcelain'], repositoryRoot)
    const registeredBefore = wlBefore.exitCode === 0 && parseWorktreeList(wlBefore.stdout).some(e => sameDirectory(e.path, worktreePath))
    if (registeredBefore) {
      const rm = await runGit(['worktree', 'remove', '--force', '--', worktreePath], repositoryRoot, { timeoutMs: 60_000 })
      if (rm.exitCode !== 0) {
        const wlMid = await runGit(['worktree', 'list', '--porcelain'], repositoryRoot)
        const stillListed = wlMid.exitCode === 0 && parseWorktreeList(wlMid.stdout).some(e => sameDirectory(e.path, worktreePath))
        if (stillListed) {
          return { ok: false, code: 'worktree-mode/remove-failed', message: rm.stderr || rm.stdout || 'git worktree remove 失败' }
        }
      }
    }

    await runGit(['worktree', 'prune'], repositoryRoot)
    const wlAfter = await runGit(['worktree', 'list', '--porcelain'], repositoryRoot)
    if (wlAfter.exitCode === 0 && parseWorktreeList(wlAfter.stdout).some(e => sameDirectory(e.path, worktreePath))) {
      return { ok: false, code: 'worktree-mode/remove-failed', message: 'git worktree 登记仍然存在，删除未完成（分支仍保留）' }
    }

    if (fs.existsSync(worktreePath)) {
      if (!assertSafePath(worktreePath, repositoryRoot)) {
        return { ok: false, code: 'worktree-mode/unsafe-path', message: '残余目录未通过安全校验，未清理' }
      }
      try {
        await fs.promises.rm(worktreePath, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 })
      } catch (e) {
        return { ok: false, code: 'worktree-mode/dir-remove-failed', message: `git 登记已清理，但目录仍有残留文件：${errorMessageOf(e)}（分支仍保留）` }
      }
    }

    baseByWorktreePath.delete(worktreePathKey(worktreePath))
    return {
      ok: true,
      value: {
        removed: true,
        worktreePath,
        branch: initial.value.branch,
        branchKept: true,
        mergeState: initial.value.mergeState,
        baselineBranch: initial.value.baselineBranch,
      },
    }
  }

  async function deleteWorktree(sessionId: string): Promise<DeleteOutcome> {
    const sctx = await resolveSessionCtx(sessionId)
    if (!sctx.target) {
      return { ok: false, code: 'worktree-mode/not-worktree', message: '当前会话不在记录的工作树目录中' }
    }
    const rootKey = worktreePathKey(sctx.target.repositoryRoot)
    const prev = queues.get(rootKey) ?? Promise.resolve()
    const runP = prev.catch(() => undefined).then(() => doDelete(sessionId))
    const tail = runP.then(() => undefined, () => undefined)
    queues.set(rootKey, tail)
    void tail.finally(() => { if (queues.get(rootKey) === tail) queues.delete(rootKey) })
    return runP
  }

  return { inspect, deleteWorktree }
}
