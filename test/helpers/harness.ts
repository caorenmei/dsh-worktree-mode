import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  AgentLike,
  HostContextLike,
  MessageLike,
  SessionLike,
  WorkingDirectoryLike,
  WorktreesServiceLike,
} from '../../src/host/types'

const execFileAsync = promisify(execFile)

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('aborted'), { name: 'AbortError', code: 'ABORT_ERR' }))
      return
    }
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    const onAbort = (): void => {
      cleanup()
      reject(Object.assign(new Error('aborted'), { name: 'AbortError', code: 'ABORT_ERR' }))
    }
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function git(repoDir: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd: repoDir, encoding: 'utf8', windowsHide: true })
    return { code: 0, out: stdout.trim(), err: '' }
  } catch (error) {
    const e = error as { code?: unknown; stderr?: unknown; message?: unknown }
    return { code: typeof e.code === 'number' ? e.code : 1, out: '', err: String(e.stderr || e.message || '') }
  }
}

function runGitSignal(args: string[], cwd: string, signal?: AbortSignal): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, encoding: 'utf8', windowsHide: true, signal }, (error, stdout, stderr) => {
      if (!error) return resolve({ code: 0, out: String(stdout || '').trim(), err: '' })
      const code = typeof error.code === 'number' ? error.code : 1
      resolve({ code, out: String(stdout || '').trim(), err: String(stderr || error.message || '') })
    })
  })
}

export interface TestSession extends SessionLike {
  cwdLive: string
  events: Array<{ type: string; ignorable?: boolean; data?: unknown }>
}

export interface TestAgent extends AgentLike {
  session: TestSession
  maintAbort: AbortController | null
  phase: 'idle' | 'maintenance' | 'running'
  wakeRequested: boolean
  turnStarts: number
  claimed: MessageLike[]
  scopeDisposers: Array<() => unknown>
  fireExternalStop: () => void
  disposeScope: () => void
  enqueueUserMessage: (text: string, notify: boolean, wake: boolean) => MessageLike
}

export type FaultMode = null | 'fail-after-add-before-cwd' | 'fail-after-cwd'

export interface Harness {
  rootDir: string
  repoDir: string
  ctx: HostContextLike
  agents: Map<string, TestAgent>
  rpcCall: (endpoint: string, payload?: unknown) => Promise<Record<string, unknown>>
  rpcRaw: (endpoint: string, payload?: unknown) => Promise<{ ok: boolean; value?: unknown; error?: { code: string; message: string } }>
  runPreStep: (payload: Record<string, unknown>) => Promise<{ kind: string; messages?: MessageLike[] }>
  state: {
    fault: FaultMode
    llmDelayMs: number
    createDelayMs: number
    llmText: string
    llmCallCount: number
    activeCreates: number
    maxConcurrentCreates: number
    poolDir: string
  }
  createAgent: (id: string, preset?: string) => TestAgent
  sendUserText: (agent: TestAgent, text: string) => MessageLike
  poll: () => Promise<{
    holds: Array<Record<string, unknown>>
    restoreDrafts: Record<string, { text: string; nonce: number }>
    stages: Record<string, { env: string; label: string; from: string | null }>
  }>
  stage: (sessionId: string, env: 'local' | 'worktree', from?: string | null, label?: string) => Promise<Record<string, unknown>>
  dispose: () => Promise<void>
}

export async function createHarness(options: { poolDir?: string } = {}): Promise<Harness> {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-wtm-h-'))
  const repoDir = path.join(rootDir, 'repo')
  fs.mkdirSync(repoDir, { recursive: true })
  await git(repoDir, ['init', '-b', 'main'])
  await git(repoDir, ['config', 'user.name', 'Test'])
  await git(repoDir, ['config', 'user.email', 'test@example.invalid'])
  fs.writeFileSync(path.join(repoDir, 'base.txt'), 'main-base\n')
  await git(repoDir, ['add', 'base.txt'])
  await git(repoDir, ['commit', '-m', 'init main'])
  await git(repoDir, ['checkout', '-b', 'develop'])
  fs.writeFileSync(path.join(repoDir, 'dev.txt'), 'develop-base\n')
  await git(repoDir, ['add', 'dev.txt'])
  await git(repoDir, ['commit', '-m', 'develop commit'])
  await git(repoDir, ['checkout', 'main'])
  // Simulated remote refs for parseGitRefs default branch & grouping tests.
  await git(repoDir, ['remote', 'add', 'origin', 'https://example.invalid/repo.git'])
  const mainSha = (await git(repoDir, ['rev-parse', 'refs/heads/main'])).out
  await git(repoDir, ['update-ref', 'refs/remotes/origin/main', mainSha])
  await git(repoDir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'])

  const poolDir = options.poolDir ?? '.agents/worktrees'
  const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>()
  const effectCleanups: Array<() => unknown | Promise<unknown>> = []
  const agents = new Map<string, TestAgent>()
  const rpcHandlers: Array<(endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>> = []

  const state: Harness['state'] = {
    fault: null,
    llmDelayMs: 0,
    createDelayMs: 0,
    llmText: '["create-feature-file","add-feature-tests","feature-refactor","update-feature-docs"]',
    llmCallCount: 0,
    activeCreates: 0,
    maxConcurrentCreates: 0,
    poolDir,
  }

  const emit = (event: string, payload: unknown): void => {
    for (const fn of [...(listeners.get(event) ?? [])]) fn(payload)
  }

  const workingDirectory: WorkingDirectoryLike = {
    get(session) {
      return (session as TestSession).cwdLive
    },
    async set(agent, p, signal) {
      signal?.throwIfAborted()
      const a = agent as TestAgent
      const from = a.session.cwdLive
      a.session.cwdLive = p
      a.session.events.push({ type: 'workspace-root/change', data: { cwd: p } })
      const notice: MessageLike = {
        id: `wd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role: 'user',
        source: { kind: 'working-directory' },
        content: [{ type: 'text', text: `working directory changed: ${from} -> ${p}` }],
      } as MessageLike
      a.inbox.nextStep.push(notice)
      emit('agent/inbox/inserted', { agent: a, message: notice })
      return p
    },
  }

  const worktrees: WorktreesServiceLike = {
    config: { directory: poolDir },
    async create(agentUnknown, req, signal, onPhase) {
      const agent = agentUnknown as TestAgent
      state.activeCreates++
      state.maxConcurrentCreates = Math.max(state.maxConcurrentCreates, state.activeCreates)
      try {
        const topRes = await runGitSignal(['rev-parse', '--show-toplevel'], agent.session.cwdLive, signal)
        if (topRes.code !== 0) throw new Error('not a git repo')
        const top = topRes.out.split(/\r?\n/)[0] ?? topRes.out
        const target = path.resolve(top, poolDir, req.name)
        onPhase?.('prepare')
        signal?.throwIfAborted()

        const base = req.from || 'HEAD'
        const shaRes = await runGitSignal(['rev-parse', '--verify', `${base}^{commit}`], top, signal)
        if (shaRes.code !== 0) {
          const err = new Error(`bad base ref ${base}: ${shaRes.err}`) as Error & { code: string }
          err.code = 'WORKTREE_BASE_INVALID'
          throw err
        }
        if (state.createDelayMs > 0) await abortableSleep(state.createDelayMs, signal)
        const add = await runGitSignal(['worktree', 'add', '-b', req.name, '--', target, shaRes.out], top, signal)
        if (add.code !== 0) {
          const err = new Error(add.err || add.out) as Error & { code: string }
          err.code = /already exists/i.test(add.err) ? 'WORKTREE_ALREADY_EXISTS' : 'WORKTREE_COMMAND_FAILED'
          throw err
        }
        onPhase?.('checkout')
        if (state.fault === 'fail-after-add-before-cwd') {
          throw Object.assign(new Error('simulated failure after branch/checkout allocation'), { code: 'WORKTREE_COMMAND_FAILED' })
        }
        await workingDirectory.set(agent, target, signal)
        agent.session.events.push({ type: 'plugin:worktree/created', ignorable: true, data: { path: target, branch: req.name } })
        if (state.fault === 'fail-after-cwd') {
          throw Object.assign(new Error('simulated failure after workingDirectory.set'), { code: 'WORKTREE_COMMAND_FAILED' })
        }
        return { path: target, branch: req.name }
      } finally {
        state.activeCreates--
      }
    },
  }

  const llm = {
    async prepareCall() {
      return {
        config: {},
        async *stream(opts: { signal?: AbortSignal }) {
          state.llmCallCount++
          if (state.llmDelayMs > 0) await abortableSleep(state.llmDelayMs, opts.signal)
          const text = state.llmText
          const half = Math.ceil(text.length / 2)
          yield { type: 'text-delta', text: text.slice(0, half) }
          yield { type: 'text-delta', text: text.slice(half) }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }

  const services: Record<string, unknown> = {
    worktrees,
    workingDirectory,
    llm,
    agentDefaultModel: { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) },
    agentPresets: { presetForSession: (s: unknown) => ((s as TestSession).header?.agentPreset ?? 'standard') },
    agents: { get: (id: string) => agents.get(id) },
  }

  const ctx: HostContextLike = {
    get: (name: string) => services[name],
    on: (event, listener) => {
      const list = listeners.get(event) ?? []
      list.push(listener as (...args: unknown[]) => unknown)
      listeners.set(event, list)
      return () => {
        const cur = listeners.get(event)
        if (!cur) return
        const i = cur.indexOf(listener as (...args: unknown[]) => unknown)
        if (i >= 0) cur.splice(i, 1)
      }
    },
    effect: (fn) => {
      const result = fn() as (() => unknown) | undefined
      if (typeof result === 'function') effectCleanups.push(result)
    },
    logger: { info() {}, warn() {}, debug() {} },
    llm: llm as unknown as HostContextLike['llm'],
    connection: {
      rpc: {
        handle(_channel, handler) {
          rpcHandlers.push(handler as (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>)
          return async () => {
            const idx = rpcHandlers.indexOf(handler as (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>)
            if (idx >= 0) rpcHandlers.splice(idx, 1)
          }
        },
      },
    },
  }

  function createAgent(id: string, preset = 'standard'): TestAgent {
    const session: TestSession = {
      id,
      header: { cwd: repoDir, agentPreset: preset },
      cwdLive: repoDir,
      events: [],
      snapshotEvents() { return this.events.slice() },
    }
    const inbox: AgentLike['inbox'] = {
      nextStep: [],
      nextTurn: [],
      remove(mid: string) {
        for (const q of [this.nextTurn, this.nextStep]) {
          const i = q.findIndex(m => m.id === mid)
          if (i >= 0) {
            q.splice(i, 1)
            return true
          }
        }
        return false
      },
    }

    const agent: TestAgent = {
      id,
      session,
      inbox,
      model: { current: () => ({ provider: 'test-provider', model: 'test-model' }) },
      maintAbort: null,
      phase: 'idle',
      wakeRequested: false,
      turnStarts: 0,
      claimed: [],
      scopeDisposers: [],
      runMaintenance(task) {
        if (agent.phase !== 'idle') throw new Error('agent is not idle')
        agent.phase = 'maintenance'
        agent.wakeRequested = false
        const ac = new AbortController()
        agent.maintAbort = ac
        return (async () => {
          try {
            return await task(ac.signal)
          } finally {
            agent.phase = 'idle'
            agent.maintAbort = null
            if (agent.wakeRequested && (inbox.nextStep.length + inbox.nextTurn.length > 0)) {
              startDriver()
            }
          }
        })()
      },
      ctx: {
        effect(fn) {
          const d = fn() as () => unknown
          if (typeof d === 'function') agent.scopeDisposers.push(d)
          return () => undefined
        },
      },
      fireExternalStop() {
        agent.maintAbort?.abort(new DOMException('Stopped by user', 'AbortError'))
      },
      disposeScope() {
        for (const d of agent.scopeDisposers.splice(0).reverse()) {
          try { d() } catch { /* ignore */ }
        }
      },
      enqueueUserMessage(text: string, notify: boolean, wake: boolean) {
        const msg: MessageLike = {
          id: `user-${Math.random().toString(36).slice(2, 10)}-${inbox.nextTurn.length}`,
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text }],
        } as MessageLike
        // Exact dsh-agent-loop send() order: inbox.splice (emits inserted) first, then wakeDriver.
        inbox.nextTurn.push(msg)
        if (notify) emit('agent/inbox/inserted', { agent, message: msg })
        if (wake) {
          if (agent.phase !== 'idle') {
            // Latch wake on active maintenance so convergence replays pending inbox if non-empty.
            agent.wakeRequested = true
          } else {
            startDriver()
          }
        }
        return msg
      },
    }

    function startDriver(): void {
      if (inbox.nextStep.length + inbox.nextTurn.length === 0) return
      agent.phase = 'running'
      session.events.push({ type: 'turn/start' })
      agent.turnStarts++
      const claimedNow = [...inbox.nextStep.splice(0)]
      if (inbox.nextTurn.length > 0) claimedNow.push(inbox.nextTurn.shift() as MessageLike)
      agent.claimed.push(...claimedNow)
      agent.phase = 'idle'
    }

    agents.set(id, agent)
    return agent
  }

  async function rpcCall(endpoint: string, payload?: unknown): Promise<Record<string, unknown>> {
    const handler = rpcHandlers[rpcHandlers.length - 1]
    if (!handler) throw new Error('No RPC handler registered (apply not called yet?)')
    const res = (await handler(endpoint, payload ?? {}, new AbortController().signal)) as { ok: boolean; value?: unknown }
    if (!res.ok) throw new Error(`RPC ${endpoint} failed: ${JSON.stringify(res)}`)
    return (res.value ?? {}) as Record<string, unknown>
  }

  const harness: Harness = {
    rootDir,
    repoDir,
    ctx,
    agents,
    rpcCall,
    rpcRaw: async (endpoint: string, payload?: unknown) => {
      const handler = rpcHandlers[rpcHandlers.length - 1]
      if (!handler) throw new Error('No RPC handler registered')
      return (await handler(endpoint, payload ?? {}, new AbortController().signal)) as { ok: boolean; value?: unknown; error?: { code: string; message: string } }
    },
    runPreStep: async (payload: Record<string, unknown>) => {
      const list = [...(listeners.get('agent/pre-step') ?? [])]
      const tail = async (): Promise<{ kind: string; messages?: MessageLike[] }> => ({ kind: 'enter', messages: (payload.messages as MessageLike[] | undefined) ?? [] })
      const dispatch = async (index: number): Promise<{ kind: string; messages?: MessageLike[] }> => {
        if (index >= list.length) return tail()
        const listener = list[index] as unknown as (p: unknown, n: () => Promise<unknown>) => Promise<{ kind: string; messages?: MessageLike[] }>
        return listener(payload, () => dispatch(index + 1))
      }
      return dispatch(0)
    },
    state,
    createAgent,
    sendUserText: (agent, text) => agent.enqueueUserMessage(text, true, true),
    poll: async () => rpcCall('poll') as Promise<ReturnType<Harness['poll']> extends Promise<infer T> ? T : never>,
    stage: async (sessionId, env, from = null, label = '') => {
      return rpcCall('stage', { sessionId, env, from, label })
    },
    dispose: async () => {
      for (const cleanup of effectCleanups.splice(0).reverse()) {
        try { await cleanup() } catch { /* ignore cleanup errors */ }
      }
      for (const agent of agents.values()) agent.disposeScope()
      await sleep(60)
      for (const key of [...listeners.keys()]) listeners.delete(key)
      // Remove any linked git worktrees before deleting temp root.
      const wtList = await git(repoDir, ['worktree', 'list', '--porcelain'])
      for (const line of wtList.out.split(/\r?\n/)) {
        if (!line.startsWith('worktree ')) continue
        const p = line.slice('worktree '.length)
        if (path.resolve(p) !== path.resolve(repoDir)) {
          await git(repoDir, ['worktree', 'remove', '--force', p])
        }
      }
      await git(repoDir, ['worktree', 'prune'])
      fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    },
  }

  return harness
}
