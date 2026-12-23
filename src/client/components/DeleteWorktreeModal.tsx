import type { ReactElement } from 'react'
import { mergeStatusKeyOf } from '../../shared/worktree-target'
import { useStoreValue } from '../hooks'
import type { StoreLike, Translator } from '../types'
import type { DeleteModalState } from '../delete-worktree'
import { ModalShell } from './ModalShell'

export interface DeleteWorktreeModalProps {
  state: DeleteModalState
  t: Translator
  onClose: () => void
  onConfirm: () => void
}

export function DeleteWorktreeModal(props: DeleteWorktreeModalProps): ReactElement | null {
  const { state, t } = props
  if (!state.open) return null

  const info = state.info
  const canConfirm = Boolean(info) && !state.deleting && !Boolean(info?.locked) && !state.loading

  const footer = (
    <>
      <button
        type="button"
        className="wtm-btn wtm-btn-outline"
        onClick={props.onClose}
        disabled={state.deleting}
        data-wtm-delete-cancel="true"
      >
        {t('cancelBtn')}
      </button>
      <button
        type="button"
        className="wtm-btn wtm-btn-danger"
        onClick={props.onConfirm}
        disabled={!canConfirm}
        data-wtm-delete-confirm="true"
        data-modal-autofocus={canConfirm ? 'true' : undefined}
      >
        {state.deleting ? t('deletingWorktreeText') : t('menuDeleteWorktree')}
      </button>
    </>
  )

  return (
    <ModalShell
      title={t('deleteModalTitle')}
      onClose={() => { if (!state.deleting) props.onClose() }}
      closeAria={t('closeAria')}
      closeDisabled={state.deleting}
      footer={footer}
    >
      {state.loading && !info ? <p className="wtm-hint">{t('loadingInspectState')}</p> : null}
      {info ? (
        <>
          <div className="wtm-info-list">
            <div className="wtm-info-row">
              <span className="wtm-info-label">{t('branchFieldLabel')}</span>
              <span className="wtm-info-value">{info.branch}</span>
            </div>
            <div className="wtm-info-row">
              <span className="wtm-info-label">{t('worktreeDirLabel')}</span>
              <span className="wtm-info-value">{info.worktreePath}</span>
            </div>
            <div className="wtm-info-row">
              <span className="wtm-info-label">{t('baselineBranchLabel')}</span>
              <span className="wtm-info-value">{info.baselineBranch}</span>
            </div>
          </div>

          <div className="wtm-merge-card" data-merge-state={info.mergeState}>
            <div className="wtm-merge-status-line">{t(mergeStatusKeyOf(info.mergeState))}</div>
            {info.mergeState === 'unmerged'
              ? <div className="wtm-merge-sub">{t('unmergedCommitCountLabel', { count: info.unmergedCount })}</div>
              : null}
          </div>

          <div className="wtm-info-list">
            <div className="wtm-info-row">
              <span className="wtm-info-label">{t('worktreeDirtyLabel')}</span>
              <span className="wtm-info-value">
                {info.dirtyCount > 0 ? t('dirtyCountText', { count: info.dirtyCount }) : t('worktreeCleanState')}
              </span>
            </div>
            {info.running ? (
              <div className="wtm-info-row">
                <span className="wtm-info-label">{t('sessionStateLabel')}</span>
                <span className="wtm-info-value">{t('sessionRunningState')}</span>
              </div>
            ) : null}
            {info.locked ? (
              <div className="wtm-info-row">
                <span className="wtm-info-label">{t('sessionStateLabel')}</span>
                <span className="wtm-info-value">{t('lockedState')}</span>
              </div>
            ) : null}
          </div>

          <p className="wtm-hint">{t('deleteArchiveFactNote', { branch: info.branch })}</p>
        </>
      ) : null}
      {state.error ? <div className="wtm-error-box" role="alert">{state.error}</div> : null}
    </ModalShell>
  )
}

export function createDeleteWorktreeModalHost(deps: {
  store: StoreLike<DeleteModalState>
  tFallback: Translator
  onClose: () => void
  onConfirm: () => void
}): () => ReactElement | null {
  const { store, tFallback, onClose, onConfirm } = deps
  return function DeleteWorktreeModalHost(props?: { t?: Translator }): ReactElement | null {
    const state = useStoreValue(store)
    const t = props?.t || tFallback
    return <DeleteWorktreeModal state={state} t={t} onClose={onClose} onConfirm={onConfirm} />
  }
}
