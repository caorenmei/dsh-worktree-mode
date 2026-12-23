import type { InputMachineLike, SessionBindingLike, SessionRetainRefLike, StorageLike } from './types'

export const DRAFT_BACKUP_PREFIX = 'dsh-worktree-mode.draftBackup.'

/** Write `text` into a composer input once its machine is in `plain` phase; verify by read-back. */
export function tryWriteDraftOnInput(input: InputMachineLike | null | undefined, text: string): boolean {
  if (!input || typeof input.setDraft !== 'function') return false
  try {
    const snap = input.state && typeof input.state.getSnapshot === 'function' ? input.state.getSnapshot() : undefined
    if (snap && snap.phase && snap.phase !== 'plain') return false
    const current = snap && typeof snap.draft === 'string' ? snap.draft : ''
    // Idempotent: if text already present in draft, treat as already restored.
    if (current.includes(text)) return true
    const next = current.trim() ? `${current}\n${text}` : text
    input.setDraft(next)
    const after = input.state && typeof input.state.getSnapshot === 'function' ? input.state.getSnapshot() : undefined
    const afterDraft = after && typeof after.draft === 'string' ? after.draft : ''
    if (afterDraft.includes(text)) {
      try { input.focus?.() } catch { /* focus best-effort */ }
      return true
    }
    return false
  } catch {
    return false
  }
}

export interface DraftRestorerDeps {
  storage?: StorageLike
  getBinding(sessionId: string): SessionBindingLike | undefined
  retain?(sessionId: string): SessionRetainRefLike | undefined
  inputForBinding(binding: SessionBindingLike | undefined): InputMachineLike | null
  delay?(ms: number): Promise<void>
  warn?(message: string, error: unknown): void
}

/**
 * Draft recovery with localStorage durability backup first, then verified composer write.
 * Backup is removed only after the composer state confirms the text is present.
 */
export function createDraftRestorer(deps: DraftRestorerDeps): (sessionId: string, text: string) => Promise<boolean> {
  const delay = deps.delay ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))

  return async function restoreDraftToComposer(sessionId: string, text: string): Promise<boolean> {
    if (!sessionId || typeof text !== 'string' || !text) return true
    const backupKey = DRAFT_BACKUP_PREFIX + sessionId
    try { deps.storage?.setItem(backupKey, text) } catch { /* ignore storage write failure */ }

    // 1. Fast path if session is already retained in current UI.
    try {
      const existing = deps.getBinding(sessionId)
      if (existing && tryWriteDraftOnInput(deps.inputForBinding(existing), text)) {
        try { deps.storage?.removeItem(backupKey) } catch { /* ignore */ }
        return true
      }
    } catch { /* fall through to retain */ }

    // 2. Temporary retain so restore works even when user switched away from this session.
    if (deps.retain) {
      let ref: SessionRetainRefLike | undefined
      try {
        ref = deps.retain(sessionId)
        if (ref) {
          for (let attempt = 0; attempt < 20; attempt++) {
            if (tryWriteDraftOnInput(deps.inputForBinding(ref.binding), text)) {
              try { deps.storage?.removeItem(backupKey) } catch { /* ignore */ }
              return true
            }
            await delay(150)
          }
        }
      } catch (err) {
        deps.warn?.('worktree-mode: draft restore retain retry ended', err)
      } finally {
        if (ref && typeof ref.release === 'function') {
          try { ref.release() } catch { /* ignore release error */ }
        }
      }
    }
    // Keep localStorage backup; next hero mount for this session will re-attempt and apply it.
    return false
  }
}
