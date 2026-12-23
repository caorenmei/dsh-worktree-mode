/** Normalize slashes and trim trailing separators for path containment comparisons. */
export function normalizeSlashes(p: unknown): string {
  if (typeof p !== 'string') return ''
  const normalized = p.replace(/\\/gu, '/')
  if (normalized === '/') return normalized
  return normalized.replace(/\/+$/u, '')
}

/** Whether `child` equals or lies inside `parent`. */
export function isPathWithin(parent: string, child: string, caseInsensitive = false): boolean {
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
