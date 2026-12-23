import type { ResolvedConfig } from '../config'
import { RPC_CHANNEL, type RpcFailure, type RpcResult, type RpcSuccess } from '../shared/protocol'
import type { InspectResult } from '../shared/protocol'
import type { HoldController } from './hold'
import type { createWorktreeDeleteController } from './worktree-delete'
import { errorMessageOf, isRecord } from './types'

export function ok<T>(value: T): RpcSuccess<T> {
  return { ok: true, value }
}

export function fail(code: string, message: string, details: object = {}): RpcFailure {
  return { ok: false, error: { code, message, details } }
}

export interface RpcDeps {
  cfg: ResolvedConfig
  inspectRepo: (cwd: unknown, options?: { refresh?: boolean }) => Promise<InspectResult>
  hold: HoldController
  worktreeDelete?: ReturnType<typeof createWorktreeDeleteController>
}

export function createRpcHandler(deps: RpcDeps): (endpoint: string, payload: unknown, signal: AbortSignal) => Promise<RpcResult> {
  const { hold, inspectRepo } = deps

  return async function rpcHandler(endpoint, payload) {
    try {
      const body = isRecord(payload) ? payload : {}
      switch (endpoint) {
        case 'inspect': {
          const cwd = typeof body.cwd === 'string' ? body.cwd : undefined
          const refresh = body.refresh === true
          const info = await inspectRepo(cwd, { refresh })
          return ok(info)
        }
        case 'stage': {
          const clean = hold.stageOne(body)
          if (!clean) return fail('worktree-mode/invalid-stage', '无效的暂存参数')
          if (hold.envSessionLocked(clean.sessionId)) return ok({ accepted: false, reason: 'started' })
          hold.applyStage(clean)
          return ok({ accepted: true })
        }
        case 'stage-all': {
          const items = Array.isArray(body.items) ? body.items.slice(0, 200) : []
          for (const raw of items) {
            const clean = hold.stageOne(raw)
            if (!clean || hold.envSessionLocked(clean.sessionId)) continue
            hold.applyStage(clean)
          }
          return ok({ accepted: true })
        }
        case 'poll': {
          // Optional Host-paced delay (0–2000ms): keeps recurring client cadence independent of
          // background-tab timer throttling without busy-looping RPC requests.
          const requestedWait = typeof body.waitMs === 'number' && Number.isFinite(body.waitMs) ? body.waitMs : 0
          const waitMs = Math.min(2000, Math.max(0, Math.floor(requestedWait)))
          if (waitMs > 0) {
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, waitMs)
              if (typeof t.unref === 'function') t.unref()
            })
          }
          const holdViews = []
          for (const h of hold.holds.values()) holdViews.push(hold.holdPublicView(h))
          const drafts: Record<string, { text: string; nonce: number }> = {}
          for (const [sid, d] of hold.restoreDrafts.entries()) drafts[sid] = { ...d }
          const stages: Record<string, { env: 'worktree'; label: string; from: string | null }> = {}
          for (const [sid, s] of hold.stageBySession.entries()) {
            if (s && s.env === 'worktree') stages[sid] = { env: 'worktree', label: s.label || 'HEAD', from: s.from || null }
          }
          const includes: Record<string, unknown> = {}
          for (const [sid, r] of hold.includeBySession.entries()) includes[sid] = r
          return ok({ holds: holdViews, restoreDrafts: drafts, stages, includes })
        }
        case 'ack-draft': {
          const sid = typeof body.sessionId === 'string' ? body.sessionId : ''
          const nonce = Number(body.nonce)
          const current = hold.restoreDrafts.get(sid)
          if (current && current.nonce === nonce) hold.restoreDrafts.delete(sid)
          return ok({ cleared: true })
        }
        case 'choose': {
          const sid = typeof body.sessionId === 'string' ? body.sessionId : ''
          const existing = hold.holds.get(sid)
          if (!existing || (existing.phase !== 'choosing-name' && existing.phase !== 'naming') || existing.cancelRequested) {
            return fail('worktree-mode/busy', '当前不在可确认分支名的阶段，请稍候')
          }
          const check = hold.validateBranchForChoose(body.branch)
          if (!check.ok) return fail(`worktree-mode/${check.code}`, check.message)

          // Flip phase synchronously before queueing so a double-click cannot enqueue twice.
          hold.markChooseCreating(existing, check.name)
          return ok({ accepted: true })
        }
        case 'regenerate': {
          const sid = typeof body.sessionId === 'string' ? body.sessionId : ''
          const existing = hold.holds.get(sid)
          if (!existing || existing.phase !== 'choosing-name' || existing.cancelRequested) {
            return fail('worktree-mode/busy', '当前不在可重新生成候选的阶段')
          }
          hold.markRegenerate(existing)
          return ok({ accepted: true })
        }
        case 'cancel-send': {
          const sid = typeof body.sessionId === 'string' ? body.sessionId : ''
          return hold.cancelSendRpc(sid, body.fallbackText)
        }
        case 'inspect-worktree-delete': {
          const sid = typeof body.sessionId === 'string' ? body.sessionId : ''
          if (!sid || sid.length > 200 || !deps.worktreeDelete) {
            return fail('worktree-mode/invalid-session', '缺少有效的 sessionId')
          }
          const res = await deps.worktreeDelete.inspect(sid)
          return res.ok ? ok(res.value) : fail(res.code, res.message)
        }
        case 'delete-worktree': {
          const sid = typeof body.sessionId === 'string' ? body.sessionId : ''
          if (!sid || sid.length > 200 || !deps.worktreeDelete) {
            return fail('worktree-mode/invalid-session', '缺少有效的 sessionId')
          }
          const res = await deps.worktreeDelete.deleteWorktree(sid)
          return res.ok ? ok(res.value) : fail(res.code, res.message)
        }
        default:
          return fail('worktree-mode/unknown-endpoint', `未知的 RPC 端点：${String(endpoint)}`)
      }
    } catch (error) {
      return fail('worktree-mode/internal', errorMessageOf(error))
    }
  }
}

export const CHANNEL_NAME = RPC_CHANNEL
