import z from '@deepseek-ai/schemastery'

/** User-facing configuration for the worktree-mode row. */
export interface Config {
  /** Number of branch-name suggestions shown in the confirmation modal (clamped to 2–8). */
  candidateCount?: number
  /** Optional branch prefix prepended to suggested names. */
  branchPrefix?: string
  /** Per-attempt LLM naming timeout in milliseconds (clamped to 5,000–90,000). */
  timeoutMs?: number
  /** Maximum characters of the first message sent to the naming model (clamped to 500–32,000). */
  maxInputChars?: number
  /** Whether to fetch a remote-tracking base branch before creating the worktree. */
  fetchRemote?: boolean
  /** Copy gitignored files matching root .worktreeinclude into newly created worktrees (default true). */
  worktreeInclude?: boolean
  /** Optional explicit LLM provider route for branch naming (requires model). */
  provider?: string
  /** Optional explicit LLM model route for branch naming (requires provider). */
  model?: string
}

/** Resolved config after defaults and range clamps. */
export interface ResolvedConfig {
  candidateCount: number
  branchPrefix: string
  timeoutMs: number
  maxInputChars: number
  fetchRemote: boolean
  worktreeInclude: boolean
  provider: string | undefined
  model: string | undefined
}

const MAX_INPUT_DEFAULT = 4000

/**
 * Loader-facing Config schema. Ranges are intentionally clamped in resolveConfig
 * rather than rejected by schema constraints, matching existing bundle behavior.
 */
export const Config = z.object({
  candidateCount: z.number().default(4),
  branchPrefix: z.string().default(''),
  timeoutMs: z.number().default(20_000),
  maxInputChars: z.number().default(MAX_INPUT_DEFAULT),
  fetchRemote: z.boolean().default(false),
  worktreeInclude: z.boolean().default(true),
  provider: z.string(),
  model: z.string(),
})

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

export function resolveConfig(raw: Config = {}): ResolvedConfig {
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const provider = str(raw.provider)
  const model = str(raw.model)
  return {
    candidateCount: clampInt(raw.candidateCount, 2, 8, 4),
    branchPrefix: typeof raw.branchPrefix === 'string' ? raw.branchPrefix : '',
    timeoutMs: clampInt(raw.timeoutMs, 5000, 90_000, 20_000),
    maxInputChars: clampInt(raw.maxInputChars, 500, 32_000, MAX_INPUT_DEFAULT),
    fetchRemote: raw.fetchRemote === true,
    worktreeInclude: raw.worktreeInclude !== false,
    provider: provider && model ? provider : undefined,
    model: provider && model ? model : undefined,
  }
}
