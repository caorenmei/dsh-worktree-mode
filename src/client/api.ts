import { RPC_CHANNEL, type PollResult, type RpcCaller, type RpcResult } from '../shared/protocol'
import type { ConnectionRpcClientLike, DocLike, StoreLike } from './types'

export function createRpcCaller(connection: ConnectionRpcClientLike): RpcCaller {
  return async (endpoint: string, payload?: unknown): Promise<RpcResult> => {
    const res = await connection.rpc.call(RPC_CHANNEL, endpoint, payload ?? {})
    return res as RpcResult
  }
}

export interface PollStore extends StoreLike<PollResult> {
  refreshPoll(waitMs?: number): Promise<void>
  attachTriggers(doc?: DocLike): () => void
  dispose(): void
}

export interface SessionsSubscribeSource {
  subscribe(listener: () => void): () => void
}

/**
 * Shared poll store for modal, staged bar and draft restores.
 * Recurring cadence is paced on the Host (`poll` with `waitMs`) and resumed via WebSocket
 * microtasks, so Chromium background/minimized-page `setInterval` throttling never stalls
 * hold updates. Immediate updates ride session-summary push microtasks and visibilitychange,
 * with single-flight in-flight sharing and one trailing re-poll for requests made while busy.
 */
export function createPollStore(rpc: RpcCaller, sessionsSource?: SessionsSubscribeSource | null): PollStore {
  let snapshot: PollResult = { holds: [], restoreDrafts: {}, stages: {} }
  const listeners = new Set<() => void>()
  let inflight: Promise<void> | null = null
  let repoll = false
  let loopRunning = false
  let disposed = false
  let triggerCleanup: (() => void) | null = null

  function getSnapshot(): PollResult {
    return snapshot
  }

  function refreshPoll(waitMs = 0): Promise<void> {
    if (inflight) {
      // Only set a trailing re-poll for immediate (non-paced) requests so the recurring loop
      // naturally coalesces onto its own next tick without extra Host roundtrips.
      if (waitMs === 0) repoll = true
      return inflight
    }
    const run = (async () => {
      try {
        const payload = waitMs > 0 ? { waitMs } : {}
        const res = await rpc('poll', payload)
        if (!disposed && res && res.ok && res.value) {
          snapshot = res.value as PollResult
          for (const fn of [...listeners]) fn()
        }
      } catch {
        // Transport failed without Host delay: do one small Host-paced delay before loop's next tick
        // (microtasks alone would otherwise spin a hot retry loop during connection drops).
        await rpc('poll', { waitMs: 800 }).catch(() => undefined)
      }
    })()
    inflight = run.finally(() => {
      inflight = null
      if (repoll && !disposed) {
        repoll = false
        void refreshPoll(0)
      }
    })
    return inflight
  }

  function ensureLoop(): void {
    if (loopRunning || disposed || listeners.size === 0) return
    loopRunning = true
    void (async () => {
      try {
        while (!disposed && listeners.size > 0) {
          const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
          await refreshPoll(hidden ? 350 : 500)
          // On rapid failure where loop completed instantly without a Host sleep, avoid a microtask spin
          // by pacing failures via a short Host delay on next iteration (Host timers never throttle).
        }
      } finally {
        loopRunning = false
      }
    })()
  }

  function subscribe(fn: () => void): () => void {
    if (disposed) return () => undefined
    const wasEmpty = listeners.size === 0
    listeners.add(fn)
    if (wasEmpty) {
      void refreshPoll(0)
      ensureLoop()
    }
    return () => {
      listeners.delete(fn)
      // Loop exits on its own at the end of the current <=500ms Host-paced tick when listeners.size === 0.
    }
  }

  function attachTriggers(doc?: DocLike): () => void {
    let active = true
    let lastKickAt = 0
    const kickRefresh = (): void => {
      if (!active || disposed) return
      const now = Date.now()
      if (now - lastKickAt < 120) return
      lastKickAt = now
      // Microtask-driven: independent of page timer throttling.
      queueMicrotask(() => {
        if (active && !disposed) void refreshPoll(0)
      })
    }
    const unsubList = sessionsSource ? sessionsSource.subscribe(kickRefresh) : null
    const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
    const onVis = (): void => {
      if (targetDoc?.visibilityState === 'visible') {
        lastKickAt = Date.now()
        void refreshPoll(0)
      }
    }
    targetDoc?.addEventListener?.('visibilitychange', onVis)
    const cleanup = (): void => {
      if (!active) return
      active = false
      if (typeof unsubList === 'function') {
        try { unsubList() } catch { /* ignore */ }
      }
      targetDoc?.removeEventListener?.('visibilitychange', onVis)
    }
    triggerCleanup = cleanup
    return () => {
      cleanup()
      if (triggerCleanup === cleanup) triggerCleanup = null
    }
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    triggerCleanup?.()
    triggerCleanup = null
    listeners.clear()
  }

  return { getSnapshot, subscribe, refreshPoll, attachTriggers, dispose }
}
