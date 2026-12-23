import { isPathWithin, normalizeSlashes } from './path'

export interface SessionWorktreeTarget {
  path: string
  branch: string
  repositoryRoot: string | null
  baseCommit: string | null
}

export type MergeState = 'merged' | 'unmerged' | 'unknown'

interface ProjectionValuesLike {
  worktree?: unknown
  workingDirectory?: unknown
}

function toWorktreeRecord(item: unknown): SessionWorktreeTarget | null {
  if (!item || typeof item !== 'object') return null
  const inner = 'worktree' in item && (item as { worktree?: unknown }).worktree && typeof (item as { worktree?: unknown }).worktree === 'object'
    ? (item as { worktree: unknown }).worktree
    : item
  if (!inner || typeof inner !== 'object') return null
  const rec = inner as Record<string, unknown>
  if (typeof rec.path !== 'string' || rec.path.length === 0) return null
  return {
    path: rec.path,
    branch: typeof rec.branch === 'string' && rec.branch ? rec.branch : '(detached)',
    repositoryRoot: typeof rec.repositoryRoot === 'string' && rec.repositoryRoot ? rec.repositoryRoot : null,
    baseCommit: typeof rec.baseCommit === 'string' && rec.baseCommit ? rec.baseCommit : null,
  }
}

/**
 * Pure selector for the worktree a session is currently working in (workingDirectory inside a recorded worktree path).
 * Returns null when the session is not inside any recorded worktree — identical to the sidebar worktree icon visibility rule.
 */
export function selectSessionWorktreeTarget(pv: ProjectionValuesLike | null | undefined): SessionWorktreeTarget | null {
  if (!pv || !Array.isArray(pv.worktree)) return null
  const cwd = typeof pv.workingDirectory === 'string' && pv.workingDirectory.length > 0 ? pv.workingDirectory : null
  if (!cwd) return null

  const entries = pv.worktree
    .map(toWorktreeRecord)
    .filter((w): w is SessionWorktreeTarget => w !== null)
    .filter(w => isPathWithin(w.path, cwd, true))
  if (entries.length === 0) return null

  let chosen = entries[0] as SessionWorktreeTarget
  for (const w of entries) {
    if (normalizeSlashes(w.path).length >= normalizeSlashes(chosen.path).length) chosen = w
  }
  return chosen
}

/** Map merge-state enum to i18n status label key (shared by modal and unit tests). */
export function mergeStatusKeyOf(state: MergeState): 'mergeStatusMerged' | 'mergeStatusUnmerged' | 'mergeStatusUnknown' {
  if (state === 'merged') return 'mergeStatusMerged'
  if (state === 'unmerged') return 'mergeStatusUnmerged'
  return 'mergeStatusUnknown'
}
