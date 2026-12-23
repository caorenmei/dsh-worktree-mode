import { branchNameProblem, cleanSlugChars, relativePath, sanitizeBranchName } from './branch'

export interface CandidatePrepOptions {
  prefix?: string
  count?: number
  existingNames?: Iterable<string>
  seedText?: string
}

export interface CandidatePrepResult {
  candidates: string[]
  rawCount: number
  parsedCount: number
}

/** Parse a model response into raw string candidates (JSON array preferred, newline fallback). */
export function extractCandidateStrings(rawText: unknown): string[] {
  const text = String(rawText ?? '').trim()
  if (!text) return []
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start !== -1 && end > start) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start, end + 1))
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean)
      }
    } catch {
      // fall through to line parsing
    }
  }
  return text.split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith('```'))
}

/** Deterministic FNV-1a hex used only to generate collision-free fallback suffixes. */
function hashHex(input: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'please', 'can', 'you', 'help', 'me',
  'to', 'in', 'on', 'of', 'a', 'an', 'it', 'is', 'are', 'my', 'we', 'our', 'use', 'using', 'make',
])

/** Build a short ASCII task base slug from arbitrary text. */
export function deriveTaskBase(text: unknown): string {
  const words = String(text ?? '').toLowerCase().match(/[a-z][a-z0-9]{1,16}/gu) ?? []
  const kept = words.filter(w => !STOP_WORDS.has(w)).slice(0, 3)
  return (kept.join('-') || 'task').slice(0, 26).replace(/-+$/, '') || 'task'
}

function withPrefix(base: string, prefix: string): string {
  const cleanBase = cleanSlugChars(base, 34)
  const p = cleanSlugChars(prefix, 20)
  const full = p ? (cleanBase ? `${p}-${cleanBase}` : p) : cleanBase
  return full.slice(0, 40).replace(/-+$/, '')
}

/**
 * Complete sanitized candidate slugs with deterministic fallbacks so the returned
 * array has unique, Git-valid branch names that do not collide with `existingNames`
 * (checked case-insensitively for Windows pools).
 */
export function completeCandidates(
  foundSlugs: Iterable<string>,
  seedText: string,
  existingNames: Iterable<string>,
  count = 4,
  prefix = '',
): string[] {
  const target = Math.max(1, Math.floor(count) || 4)
  const existingLower = new Set([...existingNames].map(n => String(n).toLowerCase()))
  const usedLower = new Set<string>()
  const out: string[] = []

  const tryAdd = (name: string): void => {
    if (out.length >= target || typeof name !== 'string') return
    if (branchNameProblem(name) !== null || !relativePath(name)) return
    const lower = name.toLowerCase()
    if (existingLower.has(lower) || usedLower.has(lower)) return
    usedLower.add(lower)
    out.push(name)
  }

  for (const slug of foundSlugs || []) tryAdd(slug)

  if (out.length < target) {
    const base = withPrefix(deriveTaskBase(seedText), prefix)
    const variantSeeds = [base]
    for (let n = 2; n <= 12; n++) variantSeeds.push(`${base}-${n}`)
    variantSeeds.push(withPrefix(`wt-${base}`, ''))
    for (const candidate of variantSeeds) tryAdd(candidate)
  }

  for (let attempt = 0; out.length < target && attempt < 2000; attempt++) {
    const hex = hashHex(`${seedText}:${prefix}:${attempt}`).slice(0, 6)
    tryAdd(withPrefix(`wt-${hex}`, ''))
  }
  return out
}

/** Sanitize raw LLM strings and produce a complete, collision-free candidate list. */
export function prepareCandidates(rawModelText: unknown, options: CandidatePrepOptions = {}): CandidatePrepResult {
  const prefix = options.prefix ?? ''
  const count = options.count ?? 4
  const existingNames = options.existingNames ?? []
  const seedText = options.seedText ?? ''
  const rawStrings = extractCandidateStrings(rawModelText)
  const slugs: string[] = []
  for (const raw of rawStrings) {
    const slug = sanitizeBranchName(raw, prefix)
    if (slug) slugs.push(slug)
  }
  const completed = completeCandidates(slugs, seedText, existingNames, count, prefix)
  return { candidates: completed, rawCount: slugs.length, parsedCount: rawStrings.length }
}
