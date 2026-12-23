import type { PollResult, RpcResult } from '../shared/protocol'

export type Translator = (key: string, params?: Record<string, unknown>) => string

export interface StoreLike<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export type PollStoreState = PollResult

export interface SlotSessionSummary {
  id?: string
  blank?: boolean
  cwd?: string
  title?: string
  projectionValues?: Record<string, unknown> | null
  retainedBy?: Record<string, number> | null
}

export interface SessionsSnapshotLike {
  byId: Record<string, SlotSessionSummary>
}

export type UseSessionsHook = <T>(selector: (snapshot: SessionsSnapshotLike) => T) => T
export type UseProjectionHook = <T>(key: string, selector: (value: unknown) => T) => T

export interface DocLike {
  visibilityState?: string
  body?: unknown
  addEventListener?(type: string, listener: () => void): void
  removeEventListener?(type: string, listener: () => void): void
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key?(index: number): string | null
  readonly length?: number
}

export interface InputStateLike {
  phase?: string
  draft?: string
}

export interface InputMachineLike {
  state?: { getSnapshot?(): InputStateLike }
  setDraft?(draft: string): void
  focus?(): void
}

export interface SessionBindingLike {
  sessionId?: string
  ctx?: unknown
}

export interface SessionRetainRefLike {
  binding: SessionBindingLike
  release?(): void
}

export interface SessionsServiceLike {
  binding?(id: string): SessionBindingLike | undefined
  retain?(id: string, options: { source: string }): SessionRetainRefLike
}

export interface ConversationServiceLike {
  input?: {
    for?(bindingCtx: unknown): InputMachineLike
  }
}

export interface AgentPresetOption {
  id: string
  name?: string
  description?: string
  isDefault?: boolean
  broken?: unknown
}

export interface RemoteResultLike<T = unknown> {
  ok: boolean
  value?: T
  error?: { code?: string; message?: string }
}

export interface AgentPresetsRemoteLike {
  list(): Promise<RemoteResultLike<{ presets: AgentPresetOption[] }>>
  select(sessionId: string, presetId: string): Promise<RemoteResultLike>
}

export interface SlotsServiceLike {
  inject(slot: string, callback: () => unknown): unknown
  register(options: Record<string, unknown>, component: unknown): unknown
}

export interface LocaleServiceLike {
  bind?(namespace: string): Translator
  register?(namespace: string, dicts: unknown): unknown
}

export interface ConnectionRpcClientLike {
  rpc: {
    call(channel: string, endpoint: string, payload?: unknown): Promise<unknown>
  }
}

export interface ClientEffectContextLike {
  get(name: string): unknown
  on(event: string, listener: (...args: never[]) => unknown): unknown
  effect(fn: () => unknown, label?: string): unknown
  slots: SlotsServiceLike
  locale?: LocaleServiceLike
  sessions?: SessionsServiceLike & { list?: { getSnapshot(): SessionsSnapshotLike; subscribe(fn: () => void): () => void } }
  connection: ConnectionRpcClientLike
  remote?: { agentPresets?: AgentPresetsRemoteLike }
}

export interface HeroSeatProps {
  sessionId?: string
  t?: Translator
  useSessions: UseSessionsHook
  useProjection?: UseProjectionHook
}

export interface OverlayHostProps {
  t?: Translator
}

export interface RowIndicatorProps {
  sessionId?: string
  t?: Translator
  useSessions: UseSessionsHook
}

export interface MenuActionLike {
  readonly id: string
  readonly label: string
  readonly danger?: boolean
  readonly separatorBefore?: boolean
  readonly disabled?: boolean
  readonly failureLabel?: string
  readonly run?: () => void | Promise<void>
}

export interface SessionMenuContributionLike {
  readonly id: string
  readonly target: 'session'
  readonly order: number
  resolve(
    target: { sessionId: string; displayTitle?: string },
    signal?: AbortSignal,
  ): readonly MenuActionLike[] | Promise<readonly MenuActionLike[]>
}

export interface ContextMenusLike {
  register(contribution: SessionMenuContributionLike): () => void
  notify?(text: string, success?: boolean): void
}

export type { PollResult, RpcResult }
