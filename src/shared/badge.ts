import { isPathWithin, normalizeSlashes } from './path'

export interface WorktreeBadge {
  key: string
  branch: string
  path: string
}

interface ProjectionValuesLike {
  worktree?: unknown
  workingDirectory?: unknown
}

/**
 * Pure selector for the sidebar session-row worktree icon, reading summary projectionValues.
 * Returns a stable primitive `key` (`branch\npath`) so React slot selectors avoid reference churn.
 */
export function worktreeBadgeKeyOf(pv: ProjectionValuesLike | null | undefined): string | null {
  const rawList = pv && Array.isArray(pv.worktree) ? pv.worktree : []
  const entries = rawList
    .map((item): unknown => (item && typeof item === 'object' && 'worktree' in item
      && (item as { worktree?: unknown }).worktree && typeof (item as { worktree?: unknown }).worktree === 'object'
      ? (item as { worktree: unknown }).worktree
      : item))
    .filter((w): w is { path: string; branch?: unknown } => Boolean(w && typeof w === 'object' && typeof (w as { path?: unknown }).path === 'string' && (w as { path: string }).path.length > 0))
  if (entries.length === 0) return null

  const cwd = pv && typeof pv.workingDirectory === 'string' && pv.workingDirectory.length > 0 ? pv.workingDirectory : null
  let chosen: { path: string; branch?: unknown } | null = null
  if (cwd !== null) {
    for (const w of entries) {
      if (!isPathWithin(w.path, cwd, true)) continue
      if (!chosen || normalizeSlashes(w.path).length >= normalizeSlashes(chosen.path).length) chosen = w
    }
    if (!chosen) return null
  } else {
    chosen = entries[entries.length - 1] ?? null
  }
  if (!chosen) return null
  const branch = typeof chosen.branch === 'string' && chosen.branch ? chosen.branch : '(detached)'
  return `${branch}\n${chosen.path}`
}

/**
 * Pure selector for the trailing local-folder icon path on non-worktree session rows.
 * Returns null when the row currently shows a worktree icon (mutually exclusive), otherwise
 * returns the local workingDirectory string (or '' when path is not yet available) as a primitive.
 */
export function localBadgePathOf(pv: ProjectionValuesLike | null | undefined): string | null {
  if (worktreeBadgeKeyOf(pv) !== null) return null
  if (pv && typeof pv.workingDirectory === 'string' && pv.workingDirectory.length > 0) return pv.workingDirectory
  return ''
}
