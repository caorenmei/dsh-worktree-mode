import type { ResolvedConfig } from '../config'
import { validateBranchName } from '../shared/branch'
import { completeCandidates } from '../shared/candidates'
import type {
  HoldPhase,
  HoldPublicView,
  StageEnv,
  WorktreeIncludeReport,
} from '../shared/protocol'
import {
  hasCreatedWorktreeRecord,
  hasStartedConversation,
  errorMessageOf,
  isRecord,
  withTimeoutPromise,
} from './types'
import type {
  AgentLike,
  AgentPresetsLike,
  HostContextLike,
  MessageLike,
  SessionLike,
} from './types'
import type { AtomicResult } from './atomic-worktree'

export interface StagedEntry {
  env: StageEnv
  from: string | null
  label: string
}

type HoldAction =
  | { type: 'choose'; branch: string }
  | { type: 'regenerate' }
  | { type: 'cancel' }
  | { type: 'abort' }

interface HoldInternal {
  sessionId: string
  message: MessageLike
  text: string
  preview: string
  from: string | null
  baseLabel: string
  candidates: string[]
  lastBranch: string
  failedBranch: string | undefined
  currentBranch: string
  phase: HoldPhase
  error: string | null
  createStage: string | null
  busyRegen: boolean
  needCandidates: boolean
  actions: HoldAction[]
  wake: PromiseWithResolvers<void> | null
  pendingNextPromise: Promise<HoldAction> | null
  cancelRequested: boolean
  succeeded: boolean
  createAbort: AbortController
  uiSeq: number
  candSeq: number
  errorSeq: number
  finished: boolean
  settled: PromiseWithResolvers<void>
  steeredMessage: MessageLike | null
  steeredIndex: number
  initialNoticeIds: string[]
}

export interface HoldControllerDeps {
  ctx: HostContextLike
  cfg: ResolvedConfig
  lifetime: AbortController
  createWorktreeAtomic: (agent: AgentLike, options: {
    branch: string
    from?: string | null
    fetch?: boolean
    signal?: AbortSignal
    onStage?: (phase: string) => void
    isCancelRequested?: () => boolean
  }) => Promise<AtomicResult>
  generateCandidates: (agent: AgentLike, text: string, existingNames: Set<string>, signal: AbortSignal) => Promise<string[]>
  listExistingLocalBranchNames: (cwd: string | undefined, signal?: AbortSignal) => Promise<Set<string>>
  onCommitted?: (info: { sessionId: string; worktreePath: string; from: string | null; baseLabel: string }) => void
}

export function createHoldController(deps: HoldControllerDeps) {
  const { ctx, cfg, lifetime } = deps
  const stageBySession = new Map<string, StagedEntry>()
  const holds = new Map<string, HoldInternal>()
  const statusBySession = new Map<string, { phase: string; branch?: string; path?: string }>()
  const includeBySession = new Map<string, WorktreeIncludeReport>()
  const restoreDrafts = new Map<string, { text: string; nonce: number }>()
  const releasingIds = new Set<string>()
  let draftNonce = 0

  function pushHoldAction(hold: HoldInternal, action: HoldAction): void {
    hold.actions.push(action)
    const wake = hold.wake
    hold.wake = null
    if (wake) wake.resolve()
  }

  function nextHoldAction(hold: HoldInternal): Promise<HoldAction> {
    // Memoize the single in-flight reader so Promise.race losers share the same reader
    // instead of spawning orphan readers that steal queued actions via shift().
    if (hold.pendingNextPromise) return hold.pendingNextPromise
    const p = (async (): Promise<HoldAction> => {
      while (hold.actions.length === 0) {
        if (!hold.wake) hold.wake = Promise.withResolvers<void>()
        const currentWake = hold.wake
        await currentWake.promise
      }
      const next = hold.actions.shift()
      if (!next) throw new Error('unreachable: hold action queue empty after wake')
      return next
    })()
    hold.pendingNextPromise = p
    void p.finally(() => {
      if (hold.pendingNextPromise === p) hold.pendingNextPromise = null
    })
    return p
  }

  function holdPublicView(h: HoldInternal): HoldPublicView {
    return {
      sessionId: String(h.sessionId),
      phase: h.phase,
      text: h.text,
      preview: h.preview,
      candidates: [...h.candidates],
      lastBranch: h.lastBranch,
      failedBranch: h.failedBranch,
      currentBranch: h.currentBranch || h.lastBranch,
      baseLabel: h.baseLabel,
      error: h.error,
      busyRegen: h.busyRegen,
      createStage: h.createStage,
      uiSeq: h.uiSeq,
      candSeq: h.candSeq || 0,
      errorSeq: h.errorSeq || 0,
    }
  }

  function removeNoticeMessages(agent: AgentLike): void {
    try {
      const inbox = agent.inbox
      if (!inbox) return
      for (const m of [...(inbox.nextStep || [])]) {
        if (m?.source?.kind === 'working-directory') {
          try { inbox.remove(m.id) } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }
  }

  function removeHeldMessageFromInbox(agent: AgentLike, hold: HoldInternal): void {
    try {
      if (hold.message?.id && agent.inbox) agent.inbox.remove(hold.message.id)
    } catch { /* ignore */ }
    removeNoticeMessages(agent)
  }

  function removeInitialNoticesFromInbox(agent: AgentLike, hold: HoldInternal): void {
    try {
      if (!agent.inbox || hold.initialNoticeIds.length === 0) return
      for (const id of hold.initialNoticeIds) {
        try { agent.inbox.remove(id) } catch { /* ignore */ }
      }
      hold.initialNoticeIds = []
    } catch { /* ignore */ }
  }

  function keepLatestWorkingDirectoryNotice(agent: AgentLike): void {
    try {
      const inbox = agent.inbox
      if (!inbox) return
      const notices = (inbox.nextStep || []).filter(m => m?.source?.kind === 'working-directory')
      for (let i = 0; i < notices.length - 1; i++) {
        const n = notices[i]
        if (n) try { inbox.remove(n.id) } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  function currentWorkingCwd(session: SessionLike): string | undefined {
    const wd = ctx.get('workingDirectory') as { get?: (s: unknown) => string | undefined } | undefined
    return wd?.get?.(session)
  }

  function currentPresetFor(session: SessionLike): string | null {
    let currentPreset: string | null = session.header?.agentPreset ?? null
    try {
      const presets = ctx.get('agentPresets') as AgentPresetsLike | undefined
      currentPreset = presets?.presetForSession?.(session) ?? currentPreset
    } catch { /* fallback to header preset */ }
    return currentPreset
  }

  async function runHoldLifecycle(agent: AgentLike, hold: HoldInternal, maintSignal: AbortSignal): Promise<void> {
    const outerSignal = AbortSignal.any([maintSignal, lifetime.signal])
    let pendingAction: HoldAction | null = null
    const onOuterAbort = (): void => {
      pushHoldAction(hold, { type: 'abort' })
    }
    outerSignal.addEventListener('abort', onOuterAbort, { once: true })
    try {
      for (;;) {
        outerSignal.throwIfAborted()
        if (hold.cancelRequested) break

        if (hold.needCandidates) {
          hold.phase = 'naming'
          hold.busyRegen = hold.candidates.length > 0
          hold.error = null
          hold.failedBranch = undefined
          hold.uiSeq++
          const llmAbort = new AbortController()
          let existing = new Set<string>()
          try {
            existing = await deps.listExistingLocalBranchNames(currentWorkingCwd(agent.session), AbortSignal.any([outerSignal, llmAbort.signal]))
          } catch { /* use empty existing set */ }
          if (hold.cancelRequested) {
            llmAbort.abort()
            break
          }

          const llmPromise = deps.generateCandidates(
            agent,
            hold.text,
            existing,
            AbortSignal.any([outerSignal, llmAbort.signal]),
          ).then(
            list => ({ kind: 'llm' as const, list }),
            () => ({ kind: 'llm' as const, list: completeCandidates([], hold.text, existing, cfg.candidateCount, cfg.branchPrefix) }),
          )
          const actionPromise = nextHoldAction(hold).then(action => ({ kind: 'action' as const, action }))
          const first = await Promise.race([llmPromise, actionPromise])

          if (first.kind === 'action') {
            llmAbort.abort()
            pendingAction = first.action
            if (first.action.type === 'choose') {
              // User chose their own typed name before LLM finished: never re-run naming after failure.
              hold.needCandidates = false
              if (hold.candidates.length === 0) {
                hold.candidates = completeCandidates([], hold.text, existing, cfg.candidateCount, cfg.branchPrefix)
                hold.candSeq = (hold.candSeq || 0) + 1
              }
            }
          } else {
            hold.candidates = first.list
            hold.needCandidates = false
            hold.busyRegen = false
            hold.phase = 'choosing-name'
            hold.lastBranch = hold.candidates[0] ?? ''
            hold.candSeq = (hold.candSeq || 0) + 1
            hold.uiSeq++
          }
        }

        const action = pendingAction ?? (await nextHoldAction(hold))
        pendingAction = null
        if (hold.cancelRequested || outerSignal.aborted || action.type === 'cancel' || action.type === 'abort') break
        if (action.type === 'regenerate') {
          hold.needCandidates = true
          hold.error = null
          continue
        }
        if (action.type === 'choose') {
          hold.phase = 'creating'
          hold.currentBranch = action.branch
          hold.error = null
          hold.createStage = 'prepare'
          hold.createAbort = new AbortController()
          hold.uiSeq++
          const res = await deps.createWorktreeAtomic(agent, {
            branch: action.branch,
            from: hold.from,
            fetch: cfg.fetchRemote && typeof hold.from === 'string' && hold.from.startsWith('refs/remotes/'),
            signal: AbortSignal.any([outerSignal, hold.createAbort.signal]),
            onStage: (phase) => {
              hold.createStage = phase
              hold.uiSeq++
            },
            isCancelRequested: () => hold.cancelRequested,
          })

          if (res.ok && !hold.cancelRequested && !outerSignal.aborted) {
            // Return a steered (next-step) message to its original inbox position BEFORE maintenance
            // finishes so the loop's own maintenance.wakeRequested convergence starts turn 1 with it.
            if (hold.steeredMessage && agent.inbox && typeof agent.inbox.splice === 'function') {
              const steered = hold.steeredMessage
              releasingIds.add(steered.id)
              try {
                agent.inbox.splice('next-step', hold.steeredIndex, 0, [steered])
              } finally {
                releasingIds.delete(steered.id)
              }
              hold.steeredMessage = null
            }
            hold.succeeded = true
            keepLatestWorkingDirectoryNotice(agent)
            holds.delete(hold.sessionId)
            stageBySession.delete(hold.sessionId)
            statusBySession.set(hold.sessionId, { phase: 'ready', branch: res.worktree.branch, path: res.worktree.path })
            if (res.includeReport) includeBySession.set(hold.sessionId, res.includeReport)
            else includeBySession.delete(hold.sessionId)
            try {
              deps.onCommitted?.({
                sessionId: hold.sessionId,
                worktreePath: res.worktree.path,
                from: hold.from,
                baseLabel: hold.baseLabel,
              })
            } catch { /* callback must never break commit */ }
            ctx.logger?.info?.(`worktree-mode: atomic worktree ready for ${hold.sessionId} on ${res.worktree.branch}`)
            return
          }

          if (hold.cancelRequested || outerSignal.aborted || (!res.ok && res.cancelled)) break

          // Rolled back cleanly (or reported leftover details): keep the SAME maintenance hold alive.
          if (!res.ok) {
            removeNoticeMessages(agent)
            hold.phase = 'choosing-name'
            hold.lastBranch = action.branch
            hold.failedBranch = action.branch
            hold.error = res.message
            hold.uiSeq++
            hold.errorSeq = (hold.errorSeq || 0) + 1
          }
        }
      }
    } catch (error) {
      if (!outerSignal.aborted) {
        ctx.logger?.warn?.(`worktree-mode: hold ended unexpectedly for ${hold.sessionId}: ${errorMessageOf(error)}`)
      }
    } finally {
      outerSignal.removeEventListener('abort', onOuterAbort)
      try {
        if (!hold.succeeded) {
          // INVARIANT: without an atomic worktree commit, never leave this hold's pending message
          // able to run in the source checkout. Also remove non-user narration notices that arrived
          // with this submission (e.g. plan-mode notice) so they cannot trigger a lone-notice turn.
          hold.steeredMessage = null
          removeInitialNoticesFromInbox(agent, hold)
          removeHeldMessageFromInbox(agent, hold)
          holds.delete(hold.sessionId)
          if (!hold.cancelRequested) {
            restoreDrafts.set(hold.sessionId, { text: hold.text, nonce: ++draftNonce })
          }
          statusBySession.set(hold.sessionId, { phase: 'idle' })
        }
      } catch (cleanupError) {
        ctx.logger?.warn?.(`worktree-mode: hold cleanup error: ${errorMessageOf(cleanupError)}`)
      } finally {
        hold.finished = true
        hold.settled.resolve()
      }
    }
  }

  function attachHoldListeners(): void {
    ctx.on('agent/inbox/inserted', (payload: never) => {
      const event = payload as unknown as { agent?: AgentLike; message?: MessageLike }
      const agent = event?.agent
      const message = event?.message
      try {
        if (lifetime.signal.aborted || !agent || !message) return
        if (message?.source?.kind !== 'user') return
        if (releasingIds.has(message.id)) return
        const session = agent.session
        const sessionId = agent.id || session?.id || ''
        if (!session || !sessionId) return
        const staged = stageBySession.get(sessionId)
        if (!staged || staged.env !== 'worktree') return
        if (holds.has(sessionId)) return
        const currentPreset = currentPresetFor(session)
        if (currentPreset && currentPreset !== 'standard') return
        if (hasStartedConversation(session) || hasCreatedWorktreeRecord(session)) return

        const nextTurn = agent.inbox?.nextTurn || []
        const nextStep = agent.inbox?.nextStep || []
        let steeredMessage: MessageLike | null = null
        let steeredIndex = -1
        let initialNoticeIds: string[] = []

        if (nextTurn.some(m => m.id === message.id) && nextTurn.length === 1) {
          // Standard composer first send: keep in nextTurn; the maintenance phase blocks claims.
          // Remember pre-existing non-user notices (e.g. plan-mode switch narration) so Cancel/Stop
          // can clean them too and never leave them alone in inbox to trigger a phantom turn.
          initialNoticeIds = nextStep.filter(m => m?.source?.kind !== 'user').map(m => m.id)
        } else if (nextStep.some(m => m.id === message.id) && nextTurn.length === 0) {
          // Steering-style first prompt (e.g. /plan <prompt> -> agent.steer -> send(..., 'next-step', true)).
          // Pull it out synchronously BEFORE send() calls wakeDriver(); runMaintenance below then flips
          // phase to 'maintenance' so that wakeDriver only latches wakeRequested and cannot start a turn.
          steeredIndex = nextStep.findIndex(m => m.id === message.id)
          steeredMessage = message
          agent.inbox.remove(message.id)
          initialNoticeIds = (agent.inbox.nextStep || [])
            .filter(m => m?.source?.kind !== 'user')
            .map(m => m.id)
        } else {
          return
        }

        const text = extractMessagesText([message])
        const preview = text.length > 160 ? `${text.slice(0, 160)}…` : text

        const hold: HoldInternal = {
          sessionId,
          message,
          text,
          preview,
          from: staged.from || null,
          baseLabel: staged.label || 'HEAD',
          candidates: [],
          lastBranch: '',
          failedBranch: undefined,
          currentBranch: '',
          phase: 'naming',
          error: null,
          createStage: null,
          busyRegen: false,
          needCandidates: true,
          actions: [],
          wake: null,
          pendingNextPromise: null,
          cancelRequested: false,
          succeeded: false,
          createAbort: new AbortController(),
          uiSeq: 1,
          candSeq: 0,
          errorSeq: 0,
          finished: false,
          settled: Promise.withResolvers<void>(),
          steeredMessage,
          steeredIndex,
          initialNoticeIds,
        }
        holds.set(sessionId, hold)

        // Auto-cancel hold if the Agent scope is disposed (e.g. session archived/released while modal open).
        try {
          if (agent.ctx && typeof agent.ctx.effect === 'function') {
            agent.ctx.effect(() => () => {
              if (!hold.finished && !hold.succeeded) {
                pushHoldAction(hold, { type: 'abort' })
                try { hold.createAbort.abort(new Error('agent disposed')) } catch { /* ignore */ }
              }
            }, 'worktree-mode: auto-cancel hold on agent disposal')
          }
        } catch { /* optional agent scope effect */ }

        let task: Promise<unknown>
        try {
          task = agent.runMaintenance((maintSignal) => runHoldLifecycle(agent, hold, maintSignal))
        } catch (error) {
          // Agent was not idle: release placeholder, put any steered message back into inbox untouched.
          holds.delete(sessionId)
          if (steeredMessage && agent.inbox && typeof agent.inbox.splice === 'function') {
            releasingIds.add(message.id)
            try {
              agent.inbox.splice('next-step', Math.max(0, steeredIndex), 0, [steeredMessage])
            } catch { /* restore best effort */ } finally {
              releasingIds.delete(message.id)
            }
            hold.steeredMessage = null
          }
          ctx.logger?.debug?.(`worktree-mode: runMaintenance unavailable for ${sessionId}: ${errorMessageOf(error)}`)
          return
        }
        void Promise.resolve(task).catch((error: unknown) => {
          ctx.logger?.warn?.(`worktree-mode: maintenance task rejected: ${errorMessageOf(error)}`)
        }).finally(() => {
          hold.settled.resolve()
        })
      } catch (error) {
        ctx.logger?.warn?.(`worktree-mode: inbox listener error: ${errorMessageOf(error)}`)
      }
    })
  }

  function extractMessagesText(messages: unknown): string {
    try {
      const list = Array.isArray(messages) ? (messages as MessageLike[]) : []
      return list
        .filter(m => m?.source?.kind === 'user')
        .flatMap(m => (Array.isArray(m.content) ? m.content : []))
        .filter(b => b?.type === 'text' && typeof b.text === 'string')
        .map(b => String(b.text))
        .join('\n')
        .trim()
    } catch {
      return ''
    }
  }

  function extractPromptTextFromAgent(agent: AgentLike): string {
    try {
      const queued = agent.inbox?.nextTurn?.[0]
        ?? agent.inbox?.nextStep?.find(m => m?.source?.kind === 'user')
      if (!queued || !Array.isArray(queued.content)) return ''
      return queued.content
        .filter(b => b?.type === 'text' && typeof b.text === 'string')
        .map(b => String(b.text))
        .join('\n')
        .trim()
    } catch {
      return ''
    }
  }

  function attachPreStepGuard(): void {
    ctx.on('agent/pre-step', async (payload: never, next: never) => {
      const nextFn = next as unknown as () => Promise<{ kind: string; messages?: MessageLike[] }>
      const { agent, messages, turn, step } = payload as unknown as {
        agent?: AgentLike
        messages?: MessageLike[]
        turn?: number
        step?: number
        signal?: AbortSignal
      }
      const sessionId = agent?.id || agent?.session?.id || ''
      const session = agent?.session
      if (!session || !sessionId) return nextFn()
      if (hasCreatedWorktreeRecord(session)) return nextFn()
      if (holds.has(sessionId)) {
        const hold = holds.get(sessionId)
        return hold?.succeeded ? nextFn() : { kind: 'reject' }
      }
      const staged = stageBySession.get(sessionId)
      if (!staged || staged.env !== 'worktree') return nextFn()
      const currentPreset = currentPresetFor(session)
      if (currentPreset && currentPreset !== 'standard') return nextFn()
      if (turn !== 1 || step !== 1) return { kind: 'reject' }

      // NEVER silently create a worktree or run in the source checkout without modal confirmation.
      // Reject the proposed first step and restore the prompt text via the one-shot draft channel.
      const text = extractMessagesText(messages) || (agent ? extractPromptTextFromAgent(agent) : '')
      if (text) restoreDrafts.set(sessionId, { text, nonce: ++draftNonce })
      return { kind: 'reject' }
    })
  }

  function isValidFrom(from: unknown): boolean {
    if (from === null || from === undefined) return true
    if (typeof from !== 'string' || from.length > 200) return false
    return from.startsWith('refs/heads/') || from.startsWith('refs/remotes/')
  }

  function stageOne(entry: unknown): { sessionId: string; env: StageEnv; from: string | null; label: string } | null {
    if (!isRecord(entry)) return null
    const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId : ''
    if (!sessionId || sessionId.length > 200) return null
    const env: StageEnv | null = entry.env === 'worktree' ? 'worktree' : (entry.env === 'local' ? 'local' : null)
    const from = entry.from === undefined ? null : (entry.from as string | null)
    if (!env || !isValidFrom(from)) return null
    return {
      sessionId,
      env,
      from,
      label: typeof entry.label === 'string' ? entry.label.slice(0, 120) : '',
    }
  }

  function envSessionLocked(sessionId: string): boolean {
    const agents = ctx.get('agents') as { get?: (id: string) => AgentLike | undefined } | undefined
    const agent = agents?.get?.(sessionId)
    const session = agent?.session
    if (!session) return false
    return hasCreatedWorktreeRecord(session) || hasStartedConversation(session)
  }

  function applyStage(clean: { sessionId: string; env: StageEnv; from: string | null; label: string }): void {
    if (clean.env === 'local') {
      stageBySession.delete(clean.sessionId)
    } else {
      stageBySession.set(clean.sessionId, { env: clean.env, from: clean.from, label: clean.label })
    }
  }

  function disposePending(): void {
    for (const hold of holds.values()) {
      hold.cancelRequested = true
      try { hold.createAbort.abort(new Error('plugin disposed')) } catch { /* ignore */ }
      pushHoldAction(hold, { type: 'cancel' })
    }
    stageBySession.clear()
  }

  function markChooseCreating(hold: HoldInternal, branch: string): void {
    hold.phase = 'creating'
    pushHoldAction(hold, { type: 'choose', branch })
  }

  function markRegenerate(hold: HoldInternal): void {
    hold.phase = 'naming'
    pushHoldAction(hold, { type: 'regenerate' })
  }

  return {
    holds,
    restoreDrafts,
    statusBySession,
    stageBySession,
    includeBySession,
    pushHoldAction,
    markChooseCreating,
    markRegenerate,
    holdPublicView,
    stageOne,
    applyStage,
    envSessionLocked,
    disposePending,
    attach() {
      attachHoldListeners()
      attachPreStepGuard()
    },
    async cancelSendRpc(sessionId: string, fallbackText: unknown) {
      if (!holds.has(sessionId) && statusBySession.get(sessionId)?.phase === 'ready') {
        return { ok: true as const, value: { accepted: false, alreadyCreated: true, text: '' } }
      }
      const hold = holds.get(sessionId)
      if (!hold) {
        return {
          ok: true as const,
          value: { accepted: false, text: typeof fallbackText === 'string' ? fallbackText : '' },
        }
      }
      hold.cancelRequested = true
      restoreDrafts.delete(sessionId)
      try { hold.createAbort.abort(new Error('user cancelled')) } catch { /* ignore */ }
      pushHoldAction(hold, { type: 'cancel' })
      await Promise.race([hold.settled.promise, withTimeoutPromise(35_000)])
      const text = hold.text
      return { ok: true as const, value: { text, settled: Boolean(hold.finished) } }
    },
    validateBranchForChoose: (branch: unknown) => validateBranchName(branch, 'zh'),
  }
}

export type HoldController = ReturnType<typeof createHoldController>
