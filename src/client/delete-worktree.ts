import type { RpcCaller, WorktreeDeleteInspect, WorktreeDeleteResult } from '../shared/protocol'
import { selectSessionWorktreeTarget } from '../shared/worktree-target'
import type { ContextMenusLike, MenuActionLike, SlotSessionSummary, StoreLike, Translator } from './types'

export interface DeleteModalState {
  open: boolean
  sessionId: string
  loading: boolean
  info: WorktreeDeleteInspect | null
  deleting: boolean
  worktreeDeleted: boolean
  error: string | null
}

export function initialDeleteModalState(): DeleteModalState {
  return { open: false, sessionId: '', loading: false, info: null, deleting: false, worktreeDeleted: false, error: null }
}

export function createDeleteWorktreeStore(): StoreLike<DeleteModalState> & { set: (next: DeleteModalState) => void } {
  let snapshot = initialDeleteModalState()
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    set(next) {
      snapshot = next
      for (const fn of [...listeners]) fn()
    },
  }
}

export type DeleteFlowResult =
  | { stage: 'failed-before-delete'; message: string }
  | { stage: 'worktree-deleted-archive-failed'; message: string }
  | { stage: 'done'; value: WorktreeDeleteResult }

/**
 * Execute confirmed deletion in strict order:
 *  1. Host deletes worktree directory & registration and moves live cwd back to source repo (branch never deleted).
 *  2. Client archives the session through the official workspace controller (stopActivity: true).
 * If worktree deletion fails, archiving is NOT called. If worktree already deleted on a prior retry, skip step 1.
 */
export async function executeDeleteAndArchive(options: {
  sessionId: string
  rpc: RpcCaller
  archiveSession: (sessionId: string) => Promise<unknown>
  skipWorktreeDelete?: boolean
}): Promise<DeleteFlowResult> {
  const { sessionId, rpc, archiveSession, skipWorktreeDelete } = options

  if (!skipWorktreeDelete) {
    try {
      const res = await rpc('delete-worktree', { sessionId })
      if (!res || !res.ok) {
        const message = (res && !res.ok && res.error?.message) ? res.error.message : '删除工作树失败'
        return { stage: 'failed-before-delete', message }
      }
    } catch (e) {
      return { stage: 'failed-before-delete', message: String((e as { message?: unknown })?.message || e) }
    }
  }

  try {
    await archiveSession(sessionId)
  } catch (e) {
    const detail = String((e as { message?: unknown })?.message || e)
    return { stage: 'worktree-deleted-archive-failed', message: detail }
  }

  return {
    stage: 'done',
    value: {
      removed: !skipWorktreeDelete,
      worktreePath: '',
      branch: '',
      branchKept: true,
      mergeState: 'unknown',
      baselineBranch: '',
    },
  }
}

/** Pure helper to decide whether a session menu target should see the Delete Worktree item (synchronous). */
export function sessionHasDeletableWorktree(summary: SlotSessionSummary | undefined): boolean {
  if (!summary) return false
  return selectSessionWorktreeTarget(summary.projectionValues) !== null
}

export function createSessionMenuContribution(deps: {
  getSummary: (sessionId: string) => SlotSessionSummary | undefined
  onOpen: (sessionId: string) => void
  tFallback: Translator
}): { id: string; target: 'session'; order: number; resolve: (target: { sessionId: string; displayTitle?: string }) => readonly MenuActionLike[] } {
  const { getSummary, onOpen, tFallback } = deps
  return {
    id: 'worktree-mode.delete-worktree',
    target: 'session',
    order: 65,
    resolve(target) {
      if (!target || !target.sessionId) return []
      let summary: SlotSessionSummary | undefined
      try { summary = getSummary(target.sessionId) } catch { summary = undefined }
      if (!sessionHasDeletableWorktree(summary)) return []
      return [
        {
          id: 'delete-worktree',
          label: tFallback('menuDeleteWorktree'),
          danger: true,
          separatorBefore: true,
          failureLabel: tFallback('deleteWorktreeFailed'),
          run: () => { onOpen(target.sessionId) },
        },
      ]
    },
  }
}

export function archiveViaWorkspaceController(ctxGet: (name: string) => unknown): (sessionId: string) => Promise<unknown> {
  return async (sessionId: string): Promise<unknown> => {
    const uiWs = ctxGet('uiWorkspace') as { archiveSession?: (id: string, opts?: { stopActivity?: boolean }) => Promise<unknown> } | undefined
    if (uiWs && typeof uiWs.archiveSession === 'function') {
      return uiWs.archiveSession(sessionId, { stopActivity: true })
    }
    const ws = ctxGet('workspaces') as { archiveSession?: (id: string, opts?: { stopActivity?: boolean }) => Promise<unknown> } | undefined
    if (ws && typeof ws.archiveSession === 'function') {
      return ws.archiveSession(sessionId, { stopActivity: true })
    }
    throw new Error('工作区归档服务不可用')
  }
}

export type { ContextMenusLike }
