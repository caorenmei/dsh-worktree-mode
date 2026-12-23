import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPollStore } from '../src/client/api'
import { DRAFT_BACKUP_PREFIX, createDraftRestorer, tryWriteDraftOnInput } from '../src/client/draft'
import { STATE_KEY_PREFIX, collectSavedWorktreeStages, readLocalState, writeLocalState } from '../src/client/storage'
import { en, zh } from '../src/client/i18n'
import { createSessionMenuContribution, executeDeleteAndArchive } from '../src/client/delete-worktree'
import { mergeStatusKeyOf, selectSessionWorktreeTarget } from '../src/shared/worktree-target'
import { localBadgePathOf, worktreeBadgeKeyOf } from '../src/shared/badge'
import type { InputMachineLike, SlotSessionSummary, StorageLike } from '../src/client/types'
import type { PollResult, RpcResult } from '../src/shared/protocol'

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    getItem: k => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => { map.set(k, String(v)) },
    removeItem: k => { map.delete(k) },
    key: i => [...map.keys()][i] ?? null,
  }
}

function flushMicrotasks(): Promise<void> {
  return Promise.resolve().then(() => undefined)
}

interface TestInput extends InputMachineLike {
  focusCount: number
  setPhase(p: string): void
  state: { getSnapshot(): { phase: string; draft: string } }
}

function makeInput(initialDraft = '', initialPhase = 'plain'): TestInput {
  let draft = initialDraft
  let phase = initialPhase
  const obj: TestInput = {
    focusCount: 0,
    setPhase(p: string) { phase = p },
    state: { getSnapshot: () => ({ phase, draft }) },
    setDraft(d: string) { draft = d },
    focus() { obj.focusCount++ },
  }
  return obj
}

afterEach(() => {
  vi.useRealTimers()
})

describe('i18n dictionaries', () => {
  it('zh and en have identical non-empty keys', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    for (const key of Object.keys(zh) as Array<keyof typeof zh>) {
      expect(zh[key].length).toBeGreaterThan(0)
      expect(en[key].length).toBeGreaterThan(0)
    }
  })
})

describe('poll store', () => {
  it('deduplicates concurrent polls and performs one trailing refresh when pushed during inflight', async () => {
    const deferreds: Array<{ resolve: (v: unknown) => void }> = []
    let concurrent = 0
    let maxConcurrent = 0
    let calls = 0
    const store = createPollStore(async (): Promise<RpcResult> => {
      calls++
      concurrent++
      maxConcurrent = Math.max(maxConcurrent, concurrent)
      return new Promise<RpcResult>((resolve) => {
        deferreds.push({
          resolve: (v: unknown) => {
            concurrent--
            resolve(v as RpcResult)
          },
        })
      })
    })

    const p1 = store.refreshPoll()
    expect(calls).toBe(1)
    void store.refreshPoll()
    void store.refreshPoll()
    expect(store.getSnapshot().holds).toEqual([])

    const pollPayload: PollResult = {
      holds: [{ sessionId: 'x' } as unknown as PollResult['holds'][number]],
      restoreDrafts: {},
      stages: {},
    }
    deferreds[0]!.resolve({ ok: true, value: pollPayload })
    await p1
    await flushMicrotasks()
    await flushMicrotasks()

    // Exactly ONE trailing poll for all pushes during inflight.
    expect(calls).toBe(2)
    expect(maxConcurrent).toBe(1)
    expect(store.getSnapshot().holds.length).toBe(1)

    deferreds[1]!.resolve({ ok: true, value: { holds: [], restoreDrafts: {}, stages: {} } })
    await vi.waitFor(() => expect(store.getSnapshot().holds.length).toBe(0))
    store.dispose()
  })

  it('runs a Host-paced poll loop while subscribed and stops it once last subscriber leaves and current tick settles', async () => {
    const pending: Array<{ payload: Record<string, unknown>; resolve: (v: unknown) => void }> = []
    const store = createPollStore(async (_ep, payload) => {
      return new Promise<unknown>((resolve) => {
        pending.push({ payload: (payload ?? {}) as Record<string, unknown>, resolve })
      }).then(value => value as never)
    })

    const off1 = store.subscribe(() => {})
    await flushMicrotasks()
    expect(pending.length).toBe(1) // immediate initial poll on first subscribe

    // Initial immediate poll finishes; loop starts next Host-paced tick with waitMs > 0.
    pending[0]!.resolve({ ok: true, value: { holds: [], restoreDrafts: {}, stages: {} } })
    for (let i = 0; i < 10 && pending.length < 2; i++) await flushMicrotasks()
    expect(pending.length).toBe(2)
    expect(Number(pending[1]!.payload.waitMs)).toBeGreaterThan(0)

    // Unsubscribe while loop tick is pending: after resolving it, loop must exit (no new poll).
    off1()
    pending[1]!.resolve({ ok: true, value: { holds: [], restoreDrafts: {}, stages: {} } })
    for (let i = 0; i < 10; i++) await flushMicrotasks()
    await new Promise(r => setTimeout(r, 20))
    expect(pending.length).toBe(2)
    store.dispose()
  })

  it('push triggers use microtasks (independent of recurring timers), and visibilitychange refreshes immediately', async () => {
    let calls = 0
    const listeners = new Set<() => void>()
    const docListeners = new Map<string, Set<() => void>>()
    const store = createPollStore(async () => {
      calls++
      return { ok: true, value: { holds: [], restoreDrafts: {}, stages: {} } }
    }, {
      subscribe(fn) {
        listeners.add(fn)
        return () => { listeners.delete(fn) }
      },
    })
    const fakeDoc = {
      visibilityState: 'hidden',
      addEventListener(type: string, fn: () => void) {
        const s = docListeners.get(type) ?? new Set()
        s.add(fn)
        docListeners.set(type, s)
      },
      removeEventListener(type: string, fn: () => void) {
        docListeners.get(type)?.delete(fn)
      },
    }

    const detach = store.attachTriggers(fakeDoc)
    expect(listeners.size).toBe(1)
    expect(calls).toBe(0)

    for (const fn of listeners) fn()
    expect(calls).toBe(0) // scheduled via microtask, not synchronous burst
    await flushMicrotasks()
    await flushMicrotasks()
    expect(calls).toBe(1)

    // Burst within 120ms is coalesced by rate guard.
    await new Promise(r => setTimeout(r, 30))
    for (const fn of listeners) fn()
    await flushMicrotasks()
    await flushMicrotasks()
    expect(calls).toBe(1)

    // After >120ms another push triggers immediately.
    await new Promise(r => setTimeout(r, 120))
    for (const fn of listeners) fn()
    await flushMicrotasks()
    await flushMicrotasks()
    expect(calls).toBe(2)

    // visibilitychange to visible refreshes without waiting for interval.
    fakeDoc.visibilityState = 'visible'
    for (const fn of docListeners.get('visibilitychange') ?? []) fn()
    await flushMicrotasks()
    await flushMicrotasks()
    expect(calls).toBe(3)

    detach()
    expect(listeners.size).toBe(0)
    store.dispose()
  })
})

describe('draft input write and restoration', () => {
  it('refuses writing when composer phase is not plain, appends cleanly when plain, and is idempotent', () => {
    const input = makeInput('existing draft', 'sending')
    expect(tryWriteDraftOnInput(input, 'restored text')).toBe(false)
    expect(input.state.getSnapshot?.().draft).toBe('existing draft')

    input.setPhase('plain')
    expect(tryWriteDraftOnInput(input, 'restored text')).toBe(true)
    expect(input.state.getSnapshot?.().draft).toBe('existing draft\nrestored text')
    expect(input.focusCount).toBe(1)

    // Re-applying same text does not duplicate it.
    expect(tryWriteDraftOnInput(input, 'restored text')).toBe(true)
    expect(input.state.getSnapshot?.().draft).toBe('existing draft\nrestored text')
  })

  it('fast path restores via existing binding and removes localStorage backup on verified success', async () => {
    const storage = createMemoryStorage()
    const input = makeInput()
    const binding = { sessionId: 's1', ctx: {} }
    const restore = createDraftRestorer({
      storage,
      getBinding: () => binding,
      inputForBinding: b => (b ? input : null),
    })
    await expect(restore('s1', 'first draft text')).resolves.toBe(true)
    expect(input.state.getSnapshot?.().draft).toContain('first draft text')
    expect(storage.getItem(DRAFT_BACKUP_PREFIX + 's1')).toBeNull()
  })

  it('retains temporary reference when session not visible, waits for plain phase, releases ref and clears backup', async () => {
    const storage = createMemoryStorage()
    const input = makeInput('old', 'sending')
    let releaseCount = 0
    let attemptDelays = 0
    const restore = createDraftRestorer({
      storage,
      getBinding: () => undefined,
      retain: () => ({
        binding: { sessionId: 's2', ctx: {} },
        release() { releaseCount++ },
      }),
      inputForBinding: () => input,
      delay: async () => {
        attemptDelays++
        if (attemptDelays === 3) input.setPhase('plain')
      },
    })
    await expect(restore('s2', 'draft for hidden session')).resolves.toBe(true)
    expect(attemptDelays).toBe(3)
    expect(releaseCount).toBe(1)
    expect(input.state.getSnapshot?.().draft).toContain('draft for hidden session')
    expect(storage.getItem(DRAFT_BACKUP_PREFIX + 's2')).toBeNull()
  })

  it('keeps localStorage backup and always releases ref when restore cannot be verified', async () => {
    const storage = createMemoryStorage()
    const input = makeInput('', 'sending') // never becomes plain
    let releaseCount = 0
    const restore = createDraftRestorer({
      storage,
      getBinding: () => undefined,
      retain: () => ({
        binding: { sessionId: 's3', ctx: {} },
        release() { releaseCount++ },
      }),
      inputForBinding: () => input,
      delay: async () => undefined,
    })
    await expect(restore('s3', 'important unsent message')).resolves.toBe(false)
    expect(releaseCount).toBe(1)
    expect(storage.getItem(DRAFT_BACKUP_PREFIX + 's3')).toBe('important unsent message')
  })

  it('survives retain exceptions and still keeps backup', async () => {
    const storage = createMemoryStorage()
    const restore = createDraftRestorer({
      storage,
      getBinding: () => undefined,
      retain: () => { throw new Error('retain unavailable') },
      inputForBinding: () => null,
      delay: async () => undefined,
    })
    await expect(restore('s4', 'preserve me')).resolves.toBe(false)
    expect(storage.getItem(DRAFT_BACKUP_PREFIX + 's4')).toBe('preserve me')
  })
})

describe('local seat storage helpers', () => {
  it('roundtrips worktree state and collects only worktree stages', () => {
    const storage = createMemoryStorage()
    writeLocalState(storage, 'a', { env: 'worktree', from: 'refs/heads/develop', label: 'develop' })
    writeLocalState(storage, 'b', { env: 'local', from: null, label: 'main' })
    storage.setItem('other-plugin.key', 'unrelated')

    expect(readLocalState(storage, 'a')).toEqual({ env: 'worktree', from: 'refs/heads/develop', label: 'develop', hasSaved: true })
    expect(readLocalState(storage, 'missing').hasSaved).toBe(false)

    const stages = collectSavedWorktreeStages(storage)
    expect(stages).toEqual([{ sessionId: 'a', env: 'worktree', from: 'refs/heads/develop', label: 'develop' }])

    storage.setItem(STATE_KEY_PREFIX + 'corrupt', '{not-json')
    expect(readLocalState(storage, 'corrupt').env).toBe('local')
  })
})

describe('delete-worktree session menu and delete+archive flow', () => {
  const tZh = (key: string, params?: Record<string, unknown>): string => {
    let text = (zh as Record<string, string>)[key] ?? key
    for (const [k, v] of Object.entries(params ?? {})) text = text.split(`{${k}}`).join(String(v))
    return text
  }

  const worktreeSummary = {
    id: 's-wt',
    projectionValues: {
      workingDirectory: 'C:/repo/.agents/worktrees/feat-a',
      worktree: [{ worktree: { path: 'C:/repo/.agents/worktrees/feat-a', branch: 'feat-a', repositoryRoot: 'C:/repo', baseCommit: 'abc' } }],
    },
  }

  it('menu contribution is synchronous and visible only when session workingDirectory is inside a worktree', () => {
    const byId: Record<string, SlotSessionSummary | undefined> = {
      's-wt': worktreeSummary,
      's-local': { id: 's-local', projectionValues: { workingDirectory: 'C:/repo', worktree: [{ worktree: { path: 'C:/repo/.agents/worktrees/feat-a', branch: 'feat-a' } }] } },
      's-none': { id: 's-none', projectionValues: { workingDirectory: 'C:/repo' } },
    }
    const contrib = createSessionMenuContribution({
      getSummary: sid => byId[sid],
      onOpen: () => undefined,
      tFallback: tZh,
    })
    expect(contrib.target).toBe('session')
    expect(contrib.id).toBe('worktree-mode.delete-worktree')

    const actions = contrib.resolve({ sessionId: 's-wt', displayTitle: 'wt session' })
    expect(Array.isArray(actions)).toBe(true)
    expect(actions.length).toBe(1)
    expect(actions[0]).toMatchObject({ id: 'delete-worktree', label: '删除工作树', danger: true, separatorBefore: true })
    expect(contrib.resolve({ sessionId: 's-local' }).length).toBe(0)
    expect(contrib.resolve({ sessionId: 's-none' }).length).toBe(0)
    expect(selectSessionWorktreeTarget(worktreeSummary.projectionValues)?.branch).toBe('feat-a')
  })

  it('merge status key maps unmerged to exact status label 未合并到基线分支', () => {
    expect(mergeStatusKeyOf('unmerged')).toBe('mergeStatusUnmerged')
    expect(tZh(mergeStatusKeyOf('unmerged'))).toBe('未合并到基线分支')
    expect(mergeStatusKeyOf('merged')).toBe('mergeStatusMerged')
    expect(tZh(mergeStatusKeyOf('merged'))).toBe('已合并到基线分支')
  })

  it('executeDeleteAndArchive runs Host worktree deletion THEN archiveSession, and never archives when deletion fails', async () => {
    const calls: string[] = []
    const okRpc = async (ep: string) => {
      calls.push(`rpc:${ep}`)
      return { ok: true as const, value: { removed: true, branchKept: true } }
    }
    const archive = async (sid: string) => { calls.push(`archive:${sid}`) }

    const done = await executeDeleteAndArchive({ sessionId: 's1', rpc: okRpc, archiveSession: archive })
    expect(done.stage).toBe('done')
    expect(calls).toEqual(['rpc:delete-worktree', 'archive:s1'])

    calls.length = 0
    const failRpc = async () => ({ ok: false as const, error: { code: 'worktree-mode/remove-failed', message: 'git failed', details: {} } })
    const failed = await executeDeleteAndArchive({ sessionId: 's1', rpc: failRpc, archiveSession: archive })
    expect(failed.stage).toBe('failed-before-delete')
    expect(calls).toEqual([])
  })

  it('executeDeleteAndArchive reports partial archive failure and retry with skipWorktreeDelete only re-archives', async () => {
    const calls: string[] = []
    let archiveAttempts = 0
    const rpc = async (ep: string) => { calls.push(`rpc:${ep}`); return { ok: true as const, value: { removed: true } } }
    const archive = async () => {
      archiveAttempts++
      if (archiveAttempts === 1) throw new Error('archive controller busy')
      calls.push('archive:ok')
    }

    const first = await executeDeleteAndArchive({ sessionId: 's2', rpc, archiveSession: archive })
    expect(first.stage).toBe('worktree-deleted-archive-failed')
    expect(calls).toEqual(['rpc:delete-worktree'])

    const second = await executeDeleteAndArchive({ sessionId: 's2', rpc, archiveSession: archive, skipWorktreeDelete: true })
    expect(second.stage).toBe('done')
    expect(calls).toEqual(['rpc:delete-worktree', 'archive:ok'])
  })
})

describe('localBadgePathOf aligns local icon with worktree icon', () => {
  const fixtures = [
    null,
    undefined,
    {},
    { workingDirectory: 'D:/repo' },
    { workingDirectory: '', worktree: [] },
    {
      workingDirectory: 'D:/repo/.agents/worktrees/feat-x',
      worktree: [{ worktree: { path: 'D:/repo/.agents/worktrees/feat-x', branch: 'feat-x' } }],
    },
    {
      workingDirectory: 'D:/repo',
      worktree: [{ worktree: { path: 'D:/repo/.agents/worktrees/feat-x', branch: 'feat-x' } }],
    },
  ]

  it('local icon is null exactly when worktree icon shows, and otherwise returns local path (or empty string)', () => {
    for (const pv of fixtures) {
      const wt = worktreeBadgeKeyOf(pv)
      const local = localBadgePathOf(pv)
      // Strict mutual exclusion and full coverage (every row has exactly one of the two states).
      expect(wt !== null).toBe(local === null)
      expect(typeof (local === null ? wt : local)).toBe('string')
    }

    expect(localBadgePathOf({ workingDirectory: 'D:/repo' })).toBe('D:/repo')
    expect(localBadgePathOf({})).toBe('')
    expect(localBadgePathOf({
      workingDirectory: 'D:/repo/.agents/worktrees/feat-x',
      worktree: [{ worktree: { path: 'D:/repo/.agents/worktrees/feat-x', branch: 'feat-x' } }],
    })).toBeNull()
  })
})
