import type { Translator } from './types'
import type { ConversationServiceLike, InputMachineLike, SessionBindingLike, SessionsServiceLike, StorageLike } from './types'
import { createPollStore, createRpcCaller } from './api'
import { DRAFT_BACKUP_PREFIX, createDraftRestorer } from './draft'
import { dictionaries } from './i18n'
import { collectSavedWorktreeStages } from './storage'
import { createBranchNameModalHost } from './components/BranchNameModalHost'
import { createDeleteWorktreeModalHost } from './components/DeleteWorktreeModal'
import { createStandardWorktreeSeat } from './components/StandardWorktreeSeat'
import { createWorktreeIndicators } from './components/WorktreeRowIndicators'
import {
  archiveViaWorkspaceController,
  createDeleteWorktreeStore,
  createSessionMenuContribution,
  executeDeleteAndArchive,
  initialDeleteModalState,
} from './delete-worktree'
import type { ClientEffectContextLike, ContextMenusLike } from './types'

export const inject = ['slots', 'sessions', 'locale', 'connection', 'remote', 'remote.agentPresets']

function getGlobalStorage(): StorageLike | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined
  } catch {
    return undefined
  }
}

export function apply(ctx: ClientEffectContextLike): void {
  const bindOrKey = (ns: string): Translator => {
    try {
      const bound = ctx.locale?.bind?.(ns)
      if (typeof bound === 'function') return (key, params) => bound(key, params)
    } catch { /* fall back to key */ }
    return key => key
  }
  const tFallback = bindOrKey('worktreeMode')
  const tPreset = bindOrKey('settings.agentPreset')

  const rpc = createRpcCaller(ctx.connection)
  const store = createPollStore(rpc, ctx.sessions?.list ?? null)

  ctx.effect(() => {
    const doc = typeof document !== 'undefined' ? document : undefined
    return store.attachTriggers(doc)
  }, 'worktree-mode: poll timer and push triggers')

  ctx.effect(() => () => store.dispose(), 'worktree-mode: poll store dispose')

  const restoreDraftToComposer = createDraftRestorer({
    storage: getGlobalStorage(),
    getBinding: (sessionId) => {
      const sessions = (ctx.sessions ?? ctx.get('sessions')) as SessionsServiceLike | undefined
      return sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined
    },
    retain: (sessionId) => {
      const sessions = (ctx.sessions ?? ctx.get('sessions')) as SessionsServiceLike | undefined
      if (sessions && typeof sessions.retain === 'function') {
        try { return sessions.retain(sessionId, { source: 'gateway' }) } catch { return undefined }
      }
      return undefined
    },
    inputForBinding: (binding: SessionBindingLike | undefined): InputMachineLike | null => {
      const conv = ctx.get('conversation') as ConversationServiceLike | undefined
      if (!binding || !conv || !conv.input || typeof conv.input.for !== 'function') return null
      try { return conv.input.for(binding.ctx) ?? null } catch { return null }
    },
    warn: (message, error) => {
      // Non-fatal: localStorage backup remains for next mount retry.
      void message
      void error
    },
  })

  const syncAllStage = (): void => {
    const items = collectSavedWorktreeStages(getGlobalStorage())
    if (items.length) void rpc('stage-all', { items }).catch(() => {})
  }

  ctx.effect(() => {
    syncAllStage()
    const off = ctx.on('connection/reset', syncAllStage)
    return () => {
      if (typeof off === 'function') {
        try { (off as () => unknown)() } catch { /* ignore */ }
      }
    }
  }, 'worktree-mode: re-sync persisted worktree staging')

  ctx.effect(() => {
    const dispose = ctx.locale?.register?.('worktreeMode', dictionaries)
    return () => {
      if (typeof dispose === 'function') {
        try { (dispose as () => unknown)() } catch { /* ignore */ }
      }
    }
  }, 'worktree-mode: locale dictionaries')

  const StandardWorktreeSeat = createStandardWorktreeSeat({
    ctx,
    tFallback,
    tPreset,
    rpc,
    restoreDraftToComposer,
    getDraftBackup: (sessionId) => {
      try { return getGlobalStorage()?.getItem(DRAFT_BACKUP_PREFIX + sessionId) ?? null } catch { return null }
    },
    getStorage: getGlobalStorage,
  })

  const deleteStore = createDeleteWorktreeStore()
  const archiveSessionViaHost = archiveViaWorkspaceController((name) => ctx.get(name))

  const openDeleteModal = async (sessionId: string): Promise<void> => {
    const cur = deleteStore.getSnapshot()
    if (cur.deleting) return
    deleteStore.set({ ...initialDeleteModalState(), open: true, sessionId, loading: true })
    try {
      const res = await rpc('inspect-worktree-delete', { sessionId })
      const snap = deleteStore.getSnapshot()
      if (!snap.open || snap.sessionId !== sessionId || snap.deleting) return
      if (res && res.ok && res.value) {
        deleteStore.set({ ...snap, loading: false, info: res.value as NonNullable<typeof snap.info>, error: null })
      } else {
        const msg = res && !res.ok && res.error?.message ? res.error.message : tFallback('deleteWorktreeFailed')
        deleteStore.set({ ...snap, loading: false, error: msg })
      }
    } catch (e) {
      const snap = deleteStore.getSnapshot()
      if (!snap.open || snap.sessionId !== sessionId) return
      deleteStore.set({ ...snap, loading: false, error: String((e as { message?: unknown })?.message || e) })
    }
  }

  const closeDeleteModal = (): void => {
    if (deleteStore.getSnapshot().deleting) return
    deleteStore.set(initialDeleteModalState())
  }

  const confirmDeleteModal = async (): Promise<void> => {
    const st = deleteStore.getSnapshot()
    if (!st.open || !st.info || st.deleting || st.loading || st.info.locked) return
    deleteStore.set({ ...st, deleting: true, error: null })
    const result = await executeDeleteAndArchive({
      sessionId: st.sessionId,
      rpc,
      archiveSession: archiveSessionViaHost,
      skipWorktreeDelete: st.worktreeDeleted,
    })
    const latest = deleteStore.getSnapshot()
    if (result.stage === 'done') {
      deleteStore.set(initialDeleteModalState())
      try { await store.refreshPoll() } catch { /* ignore */ }
      try {
        const cm = ctx.get('contextMenus') as ContextMenusLike | undefined
        cm?.notify?.(tFallback('deleteWorktreeSuccess'), true)
      } catch { /* optional toast */ }
      return
    }
    if (result.stage === 'worktree-deleted-archive-failed') {
      const prefix = tFallback('worktreeDeletedArchiveFailedPrefix')
      deleteStore.set({ ...latest, deleting: false, worktreeDeleted: true, error: `${prefix}${result.message}` })
    } else {
      deleteStore.set({ ...latest, deleting: false, error: result.message })
    }
  }

  const DeleteWorktreeModalHost = createDeleteWorktreeModalHost({
    store: deleteStore,
    tFallback,
    onClose: closeDeleteModal,
    onConfirm: () => { void confirmDeleteModal() },
  })

  ctx.effect(() => {
    const cm = ctx.get('contextMenus') as ContextMenusLike | undefined
    if (!cm || typeof cm.register !== 'function') return () => undefined
    const contribution = createSessionMenuContribution({
      getSummary: (sessionId) => {
        try { return ctx.sessions?.list?.getSnapshot().byId?.[sessionId] } catch { return undefined }
      },
      onOpen: (sessionId) => { void openDeleteModal(sessionId) },
      tFallback,
    })
    const dispose = cm.register(contribution)
    return () => {
      try { if (typeof dispose === 'function') dispose() } catch { /* ignore */ }
    }
  }, 'worktree-mode: session delete-worktree menu item')

  const BranchNameModalHost = createBranchNameModalHost({
    store,
    rpc,
    tFallback,
    restoreDraftToComposer,
    getSessionsById: () => {
      try { return ctx.sessions?.list?.getSnapshot().byId ?? {} } catch { return {} }
    },
    DeleteModalHost: DeleteWorktreeModalHost,
  })

  const { WorktreeRowIcon, WorktreeRowHoverInfo } = createWorktreeIndicators({ tFallback })

  ctx.slots.inject('conversation.hero.agentPreset', () => ctx.slots.register({
    name: 'conversation.hero.agentPreset',
    priority: -1,
    locale: 'worktreeMode',
  }, StandardWorktreeSeat))

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay',
    id: 'worktree-mode.name-modal',
    order: 50,
    locale: 'worktreeMode',
  }, BranchNameModalHost))

  ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
    name: 'sidebar.session.row.trailing',
    id: 'worktree-mode.row-icon',
    order: -5,
    locale: 'worktreeMode',
  }, WorktreeRowIcon))

  ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
    name: 'sidebar.session.row.hover',
    id: 'worktree-mode.hover-info',
    order: -10,
    locale: 'worktreeMode',
  }, WorktreeRowHoverInfo))
}
