import type { StagePayload, StageEnv } from '../shared/protocol'
import type { StorageLike } from './types'

export const STATE_KEY_PREFIX = 'dsh-worktree-mode.state.'

export interface LocalSeatState {
  env: StageEnv
  from: string | null
  label: string
  hasSaved: boolean
}

export function readLocalState(storage: StorageLike | undefined, sessionId: string | undefined): LocalSeatState {
  if (storage && sessionId) {
    try {
      const raw = storage.getItem(STATE_KEY_PREFIX + sessionId)
      if (raw) {
        const p: unknown = JSON.parse(raw)
        if (p && typeof p === 'object' && ((p as { env?: unknown }).env === 'local' || (p as { env?: unknown }).env === 'worktree')) {
          const obj = p as { env: StageEnv; from?: unknown; label?: unknown }
          return {
            env: obj.env,
            from: typeof obj.from === 'string' ? obj.from : null,
            label: typeof obj.label === 'string' ? obj.label : '',
            hasSaved: true,
          }
        }
      }
    } catch { /* fall back to default */ }
  }
  return { env: 'local', from: null, label: '', hasSaved: false }
}

export function writeLocalState(storage: StorageLike | undefined, sessionId: string | undefined, value: Omit<LocalSeatState, 'hasSaved'>): void {
  if (!storage || !sessionId) return
  try {
    storage.setItem(STATE_KEY_PREFIX + sessionId, JSON.stringify(value))
  } catch { /* storage full or unavailable */ }
}

export function collectSavedWorktreeStages(storage: StorageLike | undefined): StagePayload[] {
  const items: StagePayload[] = []
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') return items
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (!k || !k.startsWith(STATE_KEY_PREFIX)) continue
      const sid = k.slice(STATE_KEY_PREFIX.length)
      const st = readLocalState(storage, sid)
      if (st.hasSaved && st.env === 'worktree') {
        items.push({ sessionId: sid, env: 'worktree', from: st.from, label: st.label })
      }
    }
  } catch { /* ignore storage iteration errors */ }
  return items
}
