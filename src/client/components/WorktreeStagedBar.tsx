import type { CSSProperties, ReactElement } from 'react'
import { useState } from 'react'
import type { PollStore } from '../api'
import { useStoreValue } from '../hooks'
import type { DockBarProps, Translator } from '../types'

export interface StagedBarDeps {
  store: PollStore
  tFallback: Translator
  onSwitchLocal: (sessionId: string) => Promise<unknown>
}

export function createWorktreeStagedBar(deps: StagedBarDeps): (props: DockBarProps) => ReactElement | null {
  const { store, tFallback } = deps

  return function WorktreeStagedBar(props: DockBarProps): ReactElement | null {
    const t = props.t || tFallback
    const snap = useStoreValue(store)
    const [switching, setSwitching] = useState(false)
    const sessionId = props.sessionId
    if (!sessionId || !snap) return null
    const st = snap.stages && snap.stages[sessionId]
    if (!st || st.env !== 'worktree') return null
    if (Array.isArray(snap.holds) && snap.holds.some(h => h.sessionId === sessionId)) return null

    const handleSwitchLocal = (): void => {
      if (switching) return
      setSwitching(true)
      void Promise.resolve(deps.onSwitchLocal(sessionId))
        .then(() => store.refreshPoll())
        .catch(() => undefined)
        .finally(() => setSwitching(false))
    }

    const outerStyle: CSSProperties = { display: 'flex', width: '100%', justifyContent: 'flex-start', marginBottom: '4px' }
    const barStyle: CSSProperties = {
      display: 'inline-flex', alignItems: 'center', gap: '8px', maxWidth: '100%',
      padding: '3px 6px 3px 10px', borderRadius: 'var(--dsw-radius-md)',
      background: 'var(--dsw-alias-bg-layer-1)', border: '0.5px solid var(--dsw-alias-border-l2)',
      fontSize: '12px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)',
    }
    const labelStyle: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }
    const buttonStyle: CSSProperties = {
      flex: 'none', padding: '1px 8px', borderRadius: 'var(--dsw-radius-sm)',
      border: '0.5px solid var(--dsw-alias-border-l2)', background: 'transparent',
      color: 'var(--dsw-alias-label-primary)', fontSize: '12px', lineHeight: '18px', cursor: 'pointer',
    }

    return (
      <div style={outerStyle}>
        <div className="wtm-staged-bar" title={t('stagedBarTip')} style={barStyle}>
          <span style={{ color: 'var(--dsw-alias-brand-primary)', fontWeight: 500, flex: 'none' }}>{t('worktreeLabel')}</span>
          <span style={labelStyle}>{t('modalBaseLabel') + (st.label || 'HEAD')}</span>
          <button
            type="button"
            data-wtm-switch-local="true"
            disabled={switching}
            onClick={handleSwitchLocal}
            style={buttonStyle}
          >
            {switching ? t('switchingText') : t('switchToLocalBtn')}
          </button>
        </div>
      </div>
    )
  }
}
