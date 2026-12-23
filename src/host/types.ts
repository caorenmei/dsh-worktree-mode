import type { ResolvedConfig } from '../config'

export interface LoggerLike {
  info?: (message: string) => void
  warn?: (message: string) => void
  debug?: (message: string) => void
}

export interface ContentBlockLike {
  type?: string
  text?: unknown
}

export interface MessageLike {
  id: string
  source?: { kind?: string }
  content?: ContentBlockLike[]
}

export interface InboxLike {
  nextStep: MessageLike[]
  nextTurn: MessageLike[]
  remove(id: string): unknown
  splice(target: 'next-turn' | 'next-step', start: number, deleteCount: number, inserted: MessageLike[]): MessageLike[]
}

export interface SessionEventLike {
  type?: string
  ignorable?: boolean
  data?: unknown
}

export interface SessionLike {
  id?: string
  header?: { cwd?: string; agentPreset?: string | null }
  snapshotEvents?: () => SessionEventLike[]
  ownEvents?: () => SessionEventLike[]
}

export interface AgentLike {
  id: string
  session: SessionLike
  inbox: InboxLike
  status?: string
  cancel?: (cause: unknown, options?: unknown) => void
  whenIdle?: () => Promise<void>
  model?: { current?: () => { provider?: string; model?: string } | null }
  options?: { provider?: string; model?: string }
  ctx?: { effect?: (fn: () => unknown, label?: string) => unknown }
  runMaintenance: (task: (signal: AbortSignal) => Promise<unknown>) => Promise<unknown>
}

export interface WorktreeCreatedResult {
  path?: string
  branch?: string
  baseCommit?: string
  repositoryRoot?: string
}

export interface WorktreesServiceLike {
  config?: { directory?: string }
  create(
    agent: unknown,
    req: { name: string; from?: string; fetch?: boolean },
    signal: AbortSignal,
    onPhase?: (phase: string) => void,
  ): Promise<WorktreeCreatedResult>
  exit?(agent: unknown, signal?: AbortSignal): Promise<unknown>
}

export interface SessionQueryLike {
  readSession(
    sessionId: string,
  ): Promise<{ session?: { cwd?: string }; events?: SessionEventLike[] }>
}

export interface WorkingDirectoryLike {
  get(session: unknown): string | undefined
  set(agent: unknown, path: string, signal?: AbortSignal): Promise<unknown>
}

export interface LlmChunkLike {
  type?: string
  text?: string
  reason?: { kind?: string }
}

export interface LlmCallLike {
  config: Record<string, unknown>
  stream(opts: Record<string, unknown>): AsyncIterable<LlmChunkLike>
}

export interface LlmLike {
  prepareCall(
    req: { provider: string; model: string; maxTokens: number },
    signal?: AbortSignal,
    controlsFn?: (
      controls: Record<string, unknown>,
      info: { reasoning?: { efforts?: Array<{ id?: string }> } },
    ) => Record<string, unknown>,
  ): Promise<LlmCallLike>
}

export interface AgentPresetsLike {
  presetForSession?: (session: unknown) => string | null | undefined
}

export interface AgentsRegistryLike {
  get?: (id: string) => AgentLike | undefined
}

export interface ConnectionRpcLike {
  rpc: {
    handle(
      channel: string,
      handler: (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<unknown>,
    ): () => Promise<void>
  }
}

/** Minimal Host context surface consumed by this plugin (satisfied by Cordis Context). */
export interface HostContextLike {
  get(name: string): unknown
  on(event: string, listener: (...args: never[]) => unknown): unknown
  effect(fn: () => unknown, label?: string): unknown
  logger?: LoggerLike
  llm?: LlmLike
  connection?: ConnectionRpcLike
}

export interface PreStepDecisionLike {
  kind: string
  messages?: MessageLike[]
}

export type GitResult = {
  exitCode: number
  stdout: string
  stderr: string
}

export function isWindowsPlatform(): boolean {
  return process.platform === 'win32'
}

export function errorMessageOf(error: unknown): string {
  if (!error) return '未知错误'
  if (typeof (error as { message?: unknown }).message === 'string' && (error as { message: string }).message) {
    return (error as { message: string }).message
  }
  return String(error)
}

export function errorCodeOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

export function errorNameOf(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : undefined
}

export function withTimeoutPromise(ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms)
    if (typeof t.unref === 'function') t.unref()
  })
}

function isSessionEvents(session: SessionLike | undefined, predicate: (e: SessionEventLike) => boolean): boolean {
  if (!session) return false
  try {
    const events = typeof session.snapshotEvents === 'function'
      ? session.snapshotEvents()
      : (typeof session.ownEvents === 'function' ? session.ownEvents() : [])
    return events.some(predicate)
  } catch {
    return false
  }
}

export function hasCreatedWorktreeRecord(session: SessionLike | undefined): boolean {
  return isSessionEvents(session, e => e?.type === 'plugin:worktree/created' && e?.ignorable === true)
}

export function hasStartedConversation(session: SessionLike | undefined): boolean {
  return isSessionEvents(session, e => e?.type === 'turn/start' || e?.type === 'step/start')
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

export type HostRuntimeConfig = ResolvedConfig
