import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { HoldPublicView, RpcResult } from '../../shared/protocol'
import { validateBranchName } from '../../shared/branch'
import { IconCheck, WorktreeSvg } from '../icons'
import type { Translator } from '../types'
import { ModalShell } from './ModalShell'

export interface BranchConfirmModalProps {
  hold: HoldPublicView
  t: Translator
  onChoose: (branch: string) => Promise<RpcResult>
  onRegenerate: () => Promise<unknown>
  onRefreshPoll: () => Promise<unknown>
  onCancel: () => void
  canceling: boolean
}

export function BranchConfirmModal({
  hold,
  t,
  onChoose,
  onRegenerate,
  onRefreshPoll,
  onCancel,
  canceling,
}: BranchConfirmModalProps): ReactElement {
  const [inputValue, setInputValue] = useState(hold.lastBranch || '')
  const [fieldError, setFieldError] = useState('')
  const [rpcBusy, setRpcBusy] = useState(false)
  const manualEditedRef = useRef(Boolean(hold.failedBranch))
  const seenErrorSeqRef = useRef(hold.errorSeq || 0)
  const seenCandSeqRef = useRef(hold.candSeq || 0)

  useEffect(() => {
    const errSeq = hold.errorSeq || 0
    if (errSeq !== seenErrorSeqRef.current) {
      seenErrorSeqRef.current = errSeq
      setInputValue(hold.lastBranch || hold.failedBranch || '')
      manualEditedRef.current = true
      setFieldError('')
      return
    }
    const candSeq = hold.candSeq || 0
    if (candSeq !== seenCandSeqRef.current) {
      seenCandSeqRef.current = candSeq
      if (hold.phase === 'choosing-name' && hold.candidates.length > 0 && !manualEditedRef.current) {
        setInputValue(hold.candidates[0] ?? '')
      }
    }
  }, [hold.errorSeq, hold.candSeq, hold.phase, hold.candidates, hold.lastBranch, hold.failedBranch])

  const creating = hold.phase === 'creating'
  const validation = validateBranchName(inputValue, 'zh')
  const invalidShown = fieldError || (inputValue.length > 0 && !validation.ok ? validation.message : '')

  const stageText = hold.createStage === 'fetch'
    ? t('stageFetch')
    : (hold.createStage === 'checkout'
      ? t('stageCheckout')
      : (hold.createStage === 'include' ? t('stageInclude') : t('stagePrepare')))

  const handleConfirm = async (): Promise<void> => {
    if (creating || rpcBusy || canceling) return
    const check = validateBranchName(inputValue, 'zh')
    if (!check.ok) {
      setFieldError(check.message)
      return
    }
    setRpcBusy(true)
    setFieldError('')
    try {
      const res = await onChoose(inputValue)
      if (!res || !res.ok) {
        const code = res && res.error ? res.error.code : undefined
        if (code !== 'worktree-mode/busy') {
          setFieldError((res && res.error && res.error.message) || t('submitFailedFallback'))
        }
      }
      // Modal intentionally stays open: poll store keeps `hold` mounted until creation commits.
      await onRefreshPoll()
    } catch (err) {
      setFieldError(String((err as { message?: unknown } | null)?.message || err))
    } finally {
      setRpcBusy(false)
    }
  }

  const handleRegenerate = async (): Promise<void> => {
    if (creating || hold.phase !== 'choosing-name') return
    manualEditedRef.current = false
    try {
      await onRegenerate()
      void onRefreshPoll()
    } catch { /* transport errors surface on next poll state */ }
  }

  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      void handleConfirm()
    }
  }

  const footer = (
    <>
      <button
        type="button"
        className="wtm-btn wtm-btn-outline"
        disabled={canceling}
        onClick={onCancel}
      >
        {canceling ? '…' : (creating ? t('cancelCreatingBtn') : t('cancelBtn'))}
      </button>
      <button
        type="button"
        className="wtm-btn wtm-btn-primary"
        disabled={creating || rpcBusy || canceling || !validation.ok}
        onClick={() => { void handleConfirm() }}
      >
        {t('confirmBtn')}
      </button>
    </>
  )

  return (
    <ModalShell
      title={t('modalTitle')}
      onClose={() => { if (!canceling) onCancel() }}
      footer={footer}
      closeAria={t('closeAria')}
      closeDisabled={canceling}
    >
      <p className="wtm-desc">{t('modalDesc')}</p>
      <div className="wtm-base-line">
        <span>{t('modalBaseLabel')}</span>
        <span className="wtm-base-pill"><WorktreeSvg size={12} />{hold.baseLabel || 'HEAD'}</span>
      </div>
      {hold.preview ? <div className="wtm-preview">{hold.preview}</div> : null}
      {hold.error ? <div className="wtm-error-box" role="alert">{hold.error}</div> : null}

      {creating ? (
        <div className="wtm-creating-box">
          <div style={{ fontSize: '13px', color: 'var(--dsw-alias-label-primary)' }}>
            {t('creatingTitle') + '  ' + (hold.currentBranch || inputValue || '')}
          </div>
          <div className="wtm-progress-track"><div className="wtm-progress-bar" /></div>
          <div style={{ fontSize: '12px', color: 'var(--dsw-alias-label-caption)' }}>{stageText}</div>
          <div className="wtm-hint">{t('creatingHint')}</div>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="wtm-cand-head">
              <span className="wtm-cand-title">{t('modalCandidatesTitle')}</span>
              <button
                type="button"
                className="wtm-mini-btn"
                disabled={hold.phase !== 'choosing-name' || hold.busyRegen || rpcBusy || canceling}
                onClick={() => { void handleRegenerate() }}
              >
                {hold.busyRegen ? t('regenerating') : t('regenerate')}
              </button>
            </div>
            {hold.phase === 'naming'
              ? <div className="wtm-hint" style={{ padding: '6px 0' }}>{t('namingLoading')}</div>
              : (hold.candidates.length > 0
                ? (
                  <div className="wtm-cand-list" role="radiogroup" aria-label={t('modalCandidatesTitle')}>
                    {hold.candidates.map(c => (
                      <button
                        key={c}
                        type="button"
                        className="wtm-cand-item"
                        role="radio"
                        aria-checked={inputValue === c}
                        data-selected={inputValue === c ? 'true' : 'false'}
                        onClick={() => {
                          manualEditedRef.current = true
                          setInputValue(c)
                          setFieldError('')
                        }}
                      >
                        <WorktreeSvg size={13} />
                        <span className="wtm-cand-name">{c}</span>
                        {inputValue === c ? <span style={{ color: 'var(--dsw-alias-brand-primary)' }}><IconCheck /></span> : null}
                      </button>
                    ))}
                  </div>
                )
                : null)}
            <div className="wtm-hint">{t('candidatesHint')}</div>
          </div>

          <div className="wtm-input-wrap">
            <label className="wtm-input-label" htmlFor="wtm-branch-input">{t('modalInputLabel')}</label>
            <input
              id="wtm-branch-input"
              className="wtm-input"
              type="text"
              value={inputValue}
              placeholder={t('modalInputPlaceholder')}
              data-modal-autofocus={true}
              aria-invalid={invalidShown ? 'true' : 'false'}
              disabled={Boolean(rpcBusy || canceling)}
              onChange={(e) => {
                manualEditedRef.current = true
                setInputValue(e.target.value)
                setFieldError('')
              }}
              onKeyDown={onInputKeyDown}
            />
            {invalidShown ? <div className="wtm-field-err">{invalidShown}</div> : null}
            <div className="wtm-hint">{t('enterHint')}</div>
          </div>
        </>
      )}
    </ModalShell>
  )
}
