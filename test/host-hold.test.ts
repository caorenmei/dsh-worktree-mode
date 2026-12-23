import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { createHarness, git, sleep, type Harness, type TestAgent } from './helpers/harness'
import { apply, Config } from '../src/index'

const open: Harness[] = []

afterEach(async () => {
  for (const h of open.splice(0).reverse()) await h.dispose()
})

function boot(rawConfig: Record<string, unknown> = {}): Promise<Harness> {
  return createHarness().then((h) => {
    open.push(h)
    apply(h.ctx, rawConfig)
    return h
  })
}

async function waitHold(h: Harness, sid: string, pred: (hold: Record<string, unknown> | undefined) => boolean, label = 'hold'): Promise<Record<string, unknown>> {
  const end = Date.now() + 8000
  while (Date.now() < end) {
    const p = await h.poll()
    const hold = p.holds.find(x => x.sessionId === sid)
    if (pred(hold)) return hold as Record<string, unknown>
    await sleep(25)
  }
  throw new Error(`timeout waiting for ${label} on ${sid}`)
}

async function waitNoHold(h: Harness, sid: string): Promise<void> {
  await waitHold(h, sid, h => h === undefined, 'hold removal')
}

describe('Host apply + hold lifecycle integration', () => {
  it('exposes Config schema defaults and clamps config ranges', async () => {
    expect(Config({})).toMatchObject({
      candidateCount: 4, branchPrefix: '', timeoutMs: 20_000, maxInputChars: 4000, fetchRemote: false,
    })
    const h = await boot({ candidateCount: 99 })
    const a = h.createAgent('cfg-clamp')
    await h.stage('cfg-clamp', 'worktree')
    h.sendUserText(a, 'clamping test')
    const hold = await waitHold(h, 'cfg-clamp', x => x?.phase === 'choosing-name')
    // clamped to max 8; fallback LLM candidates may be 4 but completeCandidates fills up to 8
    expect((hold.candidates as string[]).length).toBe(8)
    await h.rpcCall('cancel-send', { sessionId: 'cfg-clamp' })
  })

  it('holds first message, creates worktree atomically, updates cwd and stage, then runs first turn', async () => {
    const h = await boot()
    const a = h.createAgent('s-happy')
    await h.stage('s-happy', 'worktree', 'refs/heads/develop', 'develop')
    h.sendUserText(a, 'create feature hello file in worktree')

    const hold = await waitHold(h, 's-happy', x => x?.phase === 'choosing-name')
    expect(a.turnStarts).toBe(0)
    expect(a.session.events.some(e => e.type === 'turn/start')).toBe(false)
    const candidates = hold.candidates as string[]
    expect(candidates.length).toBe(4)
    expect(hold.lastBranch).toBe(candidates[0])
    expect(hold.candSeq).toBeGreaterThanOrEqual(1)
    expect((h.state as { lastBaseSeen?: string }).lastBaseSeen).toBeUndefined() // base asserted via files below

    await h.rpcCall('choose', { sessionId: 's-happy', branch: candidates[0] })
    await waitNoHold(h, 's-happy')
    await sleep(80)

    expect(a.turnStarts).toBe(1)
    expect(a.session.cwdLive).toContain('.agents')
    expect(a.session.cwdLive).toContain(candidates[0] as string)
    expect(fs.existsSync(`${a.session.cwdLive}/dev.txt`)).toBe(true)
    const p = await h.poll()
    expect(p.stages['s-happy']).toBeUndefined()
    expect(hold.candidates).toContain(candidates[0])
  })

  it('does not intercept sessions in non-Standard presets', async () => {
    const h = await boot()
    const a = h.createAgent('s-chat', 'chat')
    await h.stage('s-chat', 'worktree')
    h.sendUserText(a, 'chat mode message')
    await sleep(100)
    expect(a.turnStarts).toBe(1)
    const p = await h.poll()
    expect(p.holds.find(x => x.sessionId === 's-chat')).toBeUndefined()
  })

  it('cancel restores text via RPC without starting a turn, keeps other queued messages and staged env until switch-to-local', async () => {
    const h = await boot()
    const a = h.createAgent('s-cancel')
    await h.stage('s-cancel', 'worktree', 'refs/heads/develop', 'develop')
    const first = h.sendUserText(a, 'first message that will be cancelled')
    const hold = await waitHold(h, 's-cancel', x => x?.phase === 'choosing-name')
    expect(hold.text).toBe('first message that will be cancelled')

    // Queue a second message without waking the driver (simulates concurrent non-waking input).
    const second = a.enqueueUserMessage('second important follow-up that must never be swallowed', false, false)

    const cancelRes = await h.rpcCall('cancel-send', { sessionId: 's-cancel' })
    expect(cancelRes.text).toBe('first message that will be cancelled')
    await waitNoHold(h, 's-cancel')
    await sleep(50)

    // INVARIANT C1: cancelled hold message never runs (neither still queued nor claimed in a turn),
    // while the other queued message is never swallowed (still queued OR delivered by a converged turn).
    const firstInInbox = a.inbox.nextTurn.some(m => m.id === first.id) || a.inbox.nextStep.some(m => m.id === first.id)
    const firstClaimed = a.claimed.some(m => m.id === first.id)
    expect(firstInInbox).toBe(false)
    expect(firstClaimed).toBe(false)

    const secondInInbox = a.inbox.nextTurn.some(m => m.id === second.id)
    const secondClaimed = a.claimed.some(m => m.id === second.id)
    expect(secondInInbox || secondClaimed).toBe(true)
    if (secondClaimed) expect(a.turnStarts).toBe(1)
    else expect(a.turnStarts).toBe(0)

    // Staging remains worktree until explicit switch-to-local (banner button).
    const p = await h.poll()
    expect(p.stages['s-cancel']?.env).toBe('worktree')
  })

  it('when cancel started no turn, status-bar switch-to-local clears stage and next send runs locally', async () => {
    const h = await boot()
    const a = h.createAgent('s-switch-local')
    await h.stage('s-switch-local', 'worktree', 'refs/heads/develop', 'develop')
    h.sendUserText(a, 'first message cancelled before any turn')
    await waitHold(h, 's-switch-local', x => x?.phase === 'choosing-name')

    const cancelRes = await h.rpcCall('cancel-send', { sessionId: 's-switch-local' })
    expect(cancelRes.text).toBe('first message cancelled before any turn')
    await waitNoHold(h, 's-switch-local')
    await sleep(50)
    expect(a.turnStarts).toBe(0)

    const switchRes = await h.stage('s-switch-local', 'local')
    expect(switchRes.accepted).toBe(true)
    const p = await h.poll()
    expect(p.stages['s-switch-local']).toBeUndefined()

    h.sendUserText(a, 'run locally now')
    await sleep(80)
    expect(a.turnStarts).toBe(1)
    expect(h.agents.get('s-switch-local')?.session.cwdLive).toBe(h.repoDir)
    expect(fs.existsSync(`${h.repoDir}/.agents/worktrees`)).toBe(false)
  })

  it('keeps modal open on failed create with clean rollback and retries to success in same session', async () => {
    const h = await boot()
    const a = h.createAgent('s-retry')
    await h.stage('s-retry', 'worktree')
    h.sendUserText(a, 'try branch names until one works')
    await waitHold(h, 's-retry', x => x?.phase === 'choosing-name')

    h.state.fault = 'fail-after-cwd'
    await h.rpcCall('choose', { sessionId: 's-retry', branch: 'user-typed-first' })
    const failed = await waitHold(h, 's-retry', x => x?.phase === 'choosing-name' && Boolean(x.error))
    expect(failed.lastBranch).toBe('user-typed-first')
    expect(failed.failedBranch).toBe('user-typed-first')
    expect(failed.errorSeq).toBeGreaterThanOrEqual(1)
    expect(a.turnStarts).toBe(0)
    expect((await git(h.repoDir, ['branch', '--list', 'user-typed-first'])).out).toBe('')
    expect(a.session.cwdLive).toBe(h.repoDir)
    // Hold's message must not remain in inbox after failed attempt.
    const failedPoll = await h.poll()
    expect(failedPoll.holds.length).toBe(1)

    // Retry with a new name in same session/hold -> succeeds.
    h.state.fault = null
    await h.rpcCall('choose', { sessionId: 's-retry', branch: 'user-typed-second' })
    await waitNoHold(h, 's-retry')
    await sleep(80)
    expect(a.turnStarts).toBe(1)
    expect(a.session.cwdLive).toContain('user-typed-second')
    expect((await git(h.repoDir, ['branch', '--list', 'user-typed-second'])).out).toContain('user-typed-second')
  })

  it('refuses pre-existing branch without deleting it and rejects duplicate choose while busy', async () => {
    const h = await boot()
    const a = h.createAgent('s-dup')
    await h.stage('s-dup', 'worktree')
    h.sendUserText(a, 'branch collision test')
    await waitHold(h, 's-dup', x => x?.phase === 'choosing-name')

    // Invalid branch name fails RPC validation synchronously.
    const invalid = await h.rpcRaw('choose', { sessionId: 's-dup', branch: 'bad name with spaces' })
    expect(invalid.ok).toBe(false)
    expect(invalid.error?.code.startsWith('worktree-mode/')).toBe(true)

    await h.rpcCall('choose', { sessionId: 's-dup', branch: 'develop' })
    // Second immediate choose hits synchronous phase flip guard (or after failure we can try again).
    const secondImmediate = await h.rpcRaw('choose', { sessionId: 's-dup', branch: 'another-name' })
    if (!secondImmediate.ok) expect(secondImmediate.error?.code).toBe('worktree-mode/busy')

    const failed = await waitHold(h, 's-dup', x => x?.phase === 'choosing-name' && Boolean(x.error))
    expect(failed.lastBranch).toBe('develop')
    expect((await git(h.repoDir, ['branch', '--list', 'develop'])).out).toContain('develop')
    await h.rpcCall('cancel-send', { sessionId: 's-dup' })
  })

  it('preserves early typed name chosen during naming and does not re-run LLM naming after failure', async () => {
    const h = await boot()
    const a = h.createAgent('s-early')
    h.state.llmDelayMs = 700
    await h.stage('s-early', 'worktree')
    h.sendUserText(a, 'early choose test')
    await waitHold(h, 's-early', x => x?.phase === 'naming')

    h.state.fault = 'fail-after-add-before-cwd'
    await h.rpcCall('choose', { sessionId: 's-early', branch: 'my-early-typed' })
    h.state.llmDelayMs = 0
    const failed = await waitHold(h, 's-early', x => x?.phase === 'choosing-name' && Boolean(x.error))
    h.state.fault = null
    const llmCallsAfterFail = h.state.llmCallCount
    await sleep(200)
    expect(h.state.llmCallCount).toBe(llmCallsAfterFail)
    expect(llmCallsAfterFail).toBeLessThanOrEqual(1)
    expect(failed.lastBranch).toBe('my-early-typed')
    expect((failed.candidates as string[]).length).toBeGreaterThan(0)
    expect(a.turnStarts).toBe(0)

    await h.rpcCall('cancel-send', { sessionId: 's-early' })
    await waitNoHold(h, 's-early')
  })

  it('regenerates candidates on request and bumps candidate sequence', async () => {
    const h = await boot()
    const a = h.createAgent('s-regen')
    await h.stage('s-regen', 'worktree')
    h.sendUserText(a, 'generate names then regenerate')
    const first = await waitHold(h, 's-regen', x => x?.phase === 'choosing-name')
    const callsBefore = h.state.llmCallCount
    const candSeqBefore = Number(first.candSeq)

    await h.rpcCall('regenerate', { sessionId: 's-regen' })
    await waitHold(h, 's-regen', x => x?.phase === 'choosing-name' && Number(x.candSeq) > candSeqBefore)
    expect(h.state.llmCallCount).toBeGreaterThan(callsBefore)
    await h.rpcCall('cancel-send', { sessionId: 's-regen' })
  })

  it('external Stop abort cleans inbox, writes one-shot restoreDrafts once, and ack-draft clears it', async () => {
    const h = await boot()
    const a = h.createAgent('s-stop')
    await h.stage('s-stop', 'worktree')
    h.sendUserText(a, 'message interrupted by Stop button')
    await waitHold(h, 's-stop', x => x?.phase === 'choosing-name')

    a.fireExternalStop()
    await waitNoHold(h, 's-stop')
    await sleep(60)

    expect(a.turnStarts).toBe(0)
    expect(a.inbox.nextStep.length + a.inbox.nextTurn.length).toBe(0)
    const p = await h.poll()
    const draft = p.restoreDrafts['s-stop']
    expect(draft?.text).toBe('message interrupted by Stop button')
    expect(typeof draft?.nonce).toBe('number')

    await h.rpcCall('ack-draft', { sessionId: 's-stop', nonce: draft!.nonce })
    const p2 = await h.poll()
    expect(p2.restoreDrafts['s-stop']).toBeUndefined()
  })

  it('Agent scope disposal auto-cancels hold, cleans inbox and schedules draft restore', async () => {
    const h = await boot()
    const a = h.createAgent('s-dispose')
    await h.stage('s-dispose', 'worktree')
    h.sendUserText(a, 'task archived while modal is open')
    await waitHold(h, 's-dispose', x => x?.phase === 'choosing-name')

    a.disposeScope()
    await waitNoHold(h, 's-dispose')
    await sleep(50)

    expect(a.turnStarts).toBe(0)
    expect(a.inbox.nextStep.length + a.inbox.nextTurn.length).toBe(0)
    const p = await h.poll()
    expect(p.restoreDrafts['s-dispose']?.text).toBe('task archived while modal is open')
  })

  it('late cancel after success returns alreadyCreated without duplicating draft; unknown session echoes fallback', async () => {
    const h = await boot()
    const a = h.createAgent('s-late')
    await h.stage('s-late', 'worktree')
    h.sendUserText(a, 'commit before late cancel')
    await waitHold(h, 's-late', x => x?.phase === 'choosing-name')
    await h.rpcCall('choose', { sessionId: 's-late', branch: 'commit-before-cancel' })
    await waitNoHold(h, 's-late')
    await sleep(50)

    const late = await h.rpcCall('cancel-send', { sessionId: 's-late', fallbackText: 'should not come back' })
    expect(late.alreadyCreated).toBe(true)
    expect(late.text).toBe('')

    const unknown = await h.rpcCall('cancel-send', { sessionId: 'nonexistent-session', fallbackText: 'fallback text' })
    expect(unknown.accepted).toBe(false)
    expect(unknown.text).toBe('fallback text')
  })

  it('pre-step fallback creates worktree non-interactively for turn 1 step 1 and rejects later steps while staged', async () => {
    const h = await boot()
    const a = h.createAgent('s-pre-step')
    await h.stage('s-pre-step', 'worktree', null, 'main')
    // Message inserted without inbox notification (simulates lost hold / restart window).
    a.enqueueUserMessage('recovered after restart task', false, false)

    const decision = await h.runPreStep({
      agent: a,
      messages: a.inbox.nextTurn,
      turn: 1,
      step: 1,
      signal: new AbortController().signal,
    })
    expect(decision.kind).toBe('enter')
    expect(a.session.cwdLive).not.toBe(h.repoDir)
    expect(a.session.cwdLive).toContain('.agents')
    // stage cleared after fallback creation
    const p = await h.poll()
    expect(p.stages['s-pre-step']).toBeUndefined()

    // Second staged session at turn > 1 without prior conversation must be rejected rather than run locally.
    const b: TestAgent = h.createAgent('s-pre-step-late')
    await h.stage('s-pre-step-late', 'worktree')
    // Stage succeeded while blank; once driver already started, pre-step at turn 2 refuses local execution.
    b.session.events.push({ type: 'turn/start' })
    const reject = await h.runPreStep({
      agent: b,
      messages: [],
      turn: 2,
      step: 1,
      signal: new AbortController().signal,
    })
    expect(reject.kind).toBe('reject')
  })
})
