import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import { CSS_TEXT } from '../styles'
import { useStoreValue } from '../hooks'
import type { PollStore } from '../api'
import type { RpcCaller } from '../../shared/protocol'
import type { OverlayHostProps, SlotSessionSummary, Translator } from '../types'
import { BranchConfirmModal } from './BranchConfirmModal'

export interface ModalHostDeps {
  store: PollStore
  rpc: RpcCaller
  tFallback: Translator
  restoreDraftToComposer: (sessionId: string, text: string) => Promise<boolean>
  getSessionsById: () => Record<string, SlotSessionSummary>
  DeleteModalHost?: (props?: { t?: Translator }) => ReactElement | null
}

export function createBranchNameModalHost(deps: ModalHostDeps): (props: OverlayHostProps) => ReactElement {
  const { store, rpc, tFallback, restoreDraftToComposer } = deps
  const DeleteModalHost = deps.DeleteModalHost
  const appliedDraftNonces = new Map<string, number>()

  return function BranchNameModalHost(props: OverlayHostProps): ReactElement {
    const snap = useStoreValue(store)
    const holds = Array.isArray(snap.holds) ? snap.holds : []
    const [cancelingId, setCancelingId] = useState<string | null>(null)

    // Consume one-shot draft restores (abnormal Stop / unexpected abort paths).
    useEffect(() => {
      const drafts = snap.restoreDrafts || {}
      for (const [sid, d] of Object.entries(drafts)) {
        if (!d || typeof d.nonce !== 'number') continue
        if (appliedDraftNonces.get(sid) === d.nonce) continue
        appliedDraftNonces.set(sid, d.nonce)
        void restoreDraftToComposer(sid, d.text).catch(() => {})
        rpc('ack-draft', { sessionId: sid, nonce: d.nonce }).catch(() => {})
      }
    }, [snap.restoreDrafts])

    const mainSessionId = (() => {
      try {
        const byId = deps.getSessionsById() || {}
        const main = Object.values(byId).find(s => (s.retainedBy && (s.retainedBy.mainView || 0) > 0))
        return main ? main.id ?? null : null
      } catch {
        return null
      }
    })()

    const visible = holds
    const chosen = (mainSessionId && visible.find(x => x.sessionId === mainSessionId)) || visible[0] || null

    if (!chosen) {
      return (
        <>
          <style>{CSS_TEXT}</style>
          {DeleteModalHost ? <DeleteModalHost t={props.t || tFallback} /> : null}
        </>
      )
    }

    const t = props.t || tFallback
    const activeChosen = chosen

    const handleCancel = async (): Promise<void> => {
      if (cancelingId === activeChosen.sessionId) return
      setCancelingId(activeChosen.sessionId)
      try {
        const res = await rpc('cancel-send', { sessionId: activeChosen.sessionId, fallbackText: activeChosen.text })
        if (res && res.ok) {
          const value = (res.value ?? {}) as { text?: string; alreadyCreated?: boolean }
          if (!value.alreadyCreated) {
            // Refresh poll first so modal unmounts, then restore draft & focus composer.
            await store.refreshPoll()
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            const text = value.text && typeof value.text === 'string' ? value.text : activeChosen.text
            await restoreDraftToComposer(activeChosen.sessionId, text)
          } else {
            await store.refreshPoll()
          }
        } else {
          await store.refreshPoll()
        }
      } catch {
        // Keep modal open on transport failure; never hide a still-active Host hold behind user's back.
        try { await store.refreshPoll() } catch { /* ignore */ }
      } finally {
        setCancelingId(null)
      }
    }

    return (
      <>
        <style>{CSS_TEXT}</style>
        <BranchConfirmModal
          key={activeChosen.sessionId}
          hold={activeChosen}
          t={t}
          onChoose={branch => rpc('choose', { sessionId: activeChosen.sessionId, branch })}
          onRegenerate={() => rpc('regenerate', { sessionId: activeChosen.sessionId })}
          onRefreshPoll={() => store.refreshPoll()}
          onCancel={() => { void handleCancel() }}
          canceling={cancelingId === activeChosen.sessionId}
        />
        {DeleteModalHost ? <DeleteModalHost t={t} /> : null}
      </>
    )
  }
}
