/** Wire types and DTOs shared by Host and Client (zero runtime imports). */
import type { MergeState } from './worktree-target'
export type { MergeState } from './worktree-target'

export const RPC_CHANNEL = '/worktree-mode'

export const RPC_ENDPOINTS = [
  'inspect',
  'stage',
  'stage-all',
  'poll',
  'ack-draft',
  'choose',
  'regenerate',
  'cancel-send',
  'inspect-worktree-delete',
  'delete-worktree',
] as const

export type RpcEndpoint = (typeof RPC_ENDPOINTS)[number]
export type StageEnv = 'local' | 'worktree'
export type HoldPhase = 'naming' | 'choosing-name' | 'creating'

export interface StagePayload {
  sessionId: string
  env: StageEnv
  from: string | null
  label: string
}

export interface StageAllPayload {
  items: StagePayload[]
}

export interface InspectPayload {
  cwd?: string
  refresh?: boolean
}

export interface ChoosePayload {
  sessionId: string
  branch: string
}

export interface RegeneratePayload {
  sessionId: string
}

export interface AckDraftPayload {
  sessionId: string
  nonce: number
}

export interface CancelSendPayload {
  sessionId: string
  fallbackText?: string
}

export interface BranchRefItem {
  ref: string
  name: string
}

export interface DefaultRefItem {
  ref: string
  name: string
  remote: string
}

export interface RemoteRefGroup {
  name: string
  branches: BranchRefItem[]
}

export interface InspectResult {
  isGit: boolean
  repositoryRoot?: string
  currentBranch?: string | null
  currentRef?: string | null
  headLabel?: string
  defaults?: DefaultRefItem[]
  local?: BranchRefItem[]
  remotes?: RemoteRefGroup[]
}

export interface HoldPublicView {
  sessionId: string
  phase: HoldPhase
  text: string
  preview: string
  candidates: string[]
  lastBranch: string
  failedBranch: string | undefined
  currentBranch: string
  baseLabel: string
  error: string | null
  busyRegen: boolean
  createStage: string | null
  uiSeq: number
  candSeq: number
  errorSeq: number
}

export interface DraftRestoreEntry {
  text: string
  nonce: number
}

export interface StagedStageView {
  env: 'worktree'
  label: string
  from: string | null
}

export interface PollResult {
  holds: HoldPublicView[]
  restoreDrafts: Record<string, DraftRestoreEntry>
  stages: Record<string, StagedStageView>
  includes?: Record<string, WorktreeIncludeReport>
}

export interface WorktreeIncludeReport {
  found: boolean
  matched: number
  copied: number
  skippedExisting: number
  skippedUnsafe: number
  failed: number
  limitExceeded: boolean
  error?: string
}

export interface WorktreeDeleteInspect {
  sessionId: string
  branch: string
  worktreePath: string
  repositoryRoot: string
  baselineBranch: string
  mergeState: MergeState
  unmergedCount: number
  dirtyCount: number
  branchExists: boolean
  worktreeRegistered: boolean
  worktreeExists: boolean
  locked: boolean
  running: boolean
  liveInWorktree: boolean
}

export interface WorktreeDeleteResult {
  removed: boolean
  worktreePath: string
  branch: string
  branchKept: boolean
  mergeState: MergeState
  baselineBranch: string
}

export interface CancelSendOkValue {
  text?: string
  accepted?: boolean
  alreadyCreated?: boolean
  settled?: boolean
}

export interface RpcFailure {
  ok: false
  error: {
    code: string
    message: string
    details: object
  }
}

export interface RpcSuccess<T> {
  ok: true
  value: T
}

export type RpcResult<T = unknown> = RpcSuccess<T> | RpcFailure

export type RpcCaller = (endpoint: string, payload?: unknown) => Promise<RpcResult>
