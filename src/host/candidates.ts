import type { ResolvedConfig } from '../config'
import { completeCandidates, prepareCandidates } from '../shared/candidates'
import type { AgentLike, HostContextLike, LlmLike } from './types'

const MIN_CANDIDATE_GOAL = 3

interface ModelRoute {
  provider: string
  model: string
}

const CANDIDATE_SYSTEM_PROMPT = [
  'You suggest Git branch names for a software task.',
  'Return ONLY a JSON array of strings with exactly the requested number of distinct branch-name suggestions.',
  'Each name must be 2 to 5 lowercase English words joined by hyphens (a-z, 0-9, "-"), at most 40 characters, no spaces, no slashes, no quotes inside names, no markdown.',
  'Translate non-English tasks into concise English keywords. Do not include any explanation outside the JSON array.',
].join(' ')

export function createCandidateGenerator(ctx: HostContextLike, cfg: ResolvedConfig): (
  agent: AgentLike,
  text: string,
  existingNames: Set<string>,
  signal: AbortSignal,
) => Promise<string[]> {
  function getLlm(): LlmLike | undefined {
    return (ctx.llm ?? ctx.get('llm')) as LlmLike | undefined
  }

  function resolveModelRoute(agent: AgentLike): ModelRoute | null {
    if (cfg.provider && cfg.model) return { provider: cfg.provider, model: cfg.model }
    try {
      if (agent.model && typeof agent.model.current === 'function') {
        const sel = agent.model.current()
        if (sel?.provider && sel.model) return { provider: sel.provider, model: sel.model }
      }
    } catch { /* fall through */ }
    const opt = agent.options
    if (opt?.provider && opt.model) return { provider: opt.provider, model: opt.model }
    try {
      const defaultModel = ctx.get('agentDefaultModel') as { currentSelection?: () => { provider?: string; model?: string } } | undefined
      const sel = defaultModel?.currentSelection?.()
      if (sel?.provider && sel.model) return { provider: sel.provider, model: sel.model }
    } catch { /* fall through */ }
    return null
  }

  async function streamCandidateText(
    route: ModelRoute,
    system: string,
    userText: string,
    sig: AbortSignal,
    sessionId: string,
  ): Promise<string> {
    try {
      const llm = getLlm()
      if (!llm || typeof llm.prepareCall !== 'function') return ''
      const call = await llm.prepareCall(
        { provider: route.provider, model: route.model, maxTokens: 256 },
        sig,
        (controls, info) => {
          const effort = info?.reasoning?.efforts?.[0]?.id
          return effort ? { ...controls, reasoningEffort: effort } : controls
        },
      )
      let raw = ''
      let finishKind = 'stop'
      for await (const chunk of call.stream({
        ...call.config,
        messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
        system,
        sessionId,
        signal: sig,
      })) {
        if (sig.aborted) break
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') raw += chunk.text
        else if (chunk?.type === 'finish') finishKind = chunk.reason?.kind ?? 'stop'
      }
      if (finishKind === 'error' || finishKind === 'aborted') return ''
      return raw
    } catch {
      return ''
    }
  }

  /** Never rejects: always returns a full candidate list of valid, non-existing branch names. */
  return async function generateCandidates(agent, text, existingNames, signal) {
    const existingLower = new Set([...existingNames].map(n => String(n).toLowerCase()))
    const slugsOnly = (rawText: string): string[] => {
      if (!rawText) return []
      const prep = prepareCandidates(rawText, { prefix: cfg.branchPrefix, count: 16, existingNames: [], seedText: text })
      const seen = new Set<string>()
      return prep.candidates.filter((c) => {
        const lower = c.toLowerCase()
        if (existingLower.has(lower) || seen.has(lower)) return false
        seen.add(lower)
        return true
      })
    }

    let found: string[] = []
    const route = text.trim() ? resolveModelRoute(agent) : null
    const llm = getLlm()
    if (route && llm && typeof llm.prepareCall === 'function') {
      const clipped = text.slice(0, cfg.maxInputChars)
      const input1 = `Task message JSON:\n${JSON.stringify([clipped])}`
      const raw1 = await streamCandidateText(route, CANDIDATE_SYSTEM_PROMPT, input1, AbortSignal.any([signal, AbortSignal.timeout(cfg.timeoutMs)]), agent.session.id ?? agent.id)
      if (!signal.aborted) found = slugsOnly(raw1)
      if (found.length < Math.min(MIN_CANDIDATE_GOAL, cfg.candidateCount) && !signal.aborted) {
        const sys2 = `${CANDIDATE_SYSTEM_PROMPT} The previous reply had too few valid English kebab-case names. Translate into pure ASCII English words and output ONLY the JSON array.`
        const raw2 = await streamCandidateText(route, sys2, input1, AbortSignal.any([signal, AbortSignal.timeout(cfg.timeoutMs)]), agent.session.id ?? agent.id)
        if (!signal.aborted && raw2) found = [...found, ...slugsOnly(raw2)]
      }
    }
    return completeCandidates(found, text, existingNames, cfg.candidateCount, cfg.branchPrefix)
  }
}
