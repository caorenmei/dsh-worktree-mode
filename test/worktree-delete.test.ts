import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHarness, git, sleep, type Harness } from './helpers/harness'
import { apply } from '../src/index'
import { mergeStatusKeyOf, selectSessionWorktreeTarget } from '../src/shared/worktree-target'
import type { WorktreesServiceLike } from '../src/host/types'
import type { WorktreeDeleteInspect } from '../src/shared/protocol'

const open: Harness[] = []
const extraDirs: string[] = []

afterEach(async () => {
  for (const h of open.splice(0).reverse()) await h.dispose()
  for (const d of extraDirs.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* ignore */ }
  }
})

async function boot(rawConfig: Record<string, unknown> = {}): Promise<Harness> {
  const h = await createHarness()
  open.push(h)
  apply(h.ctx, rawConfig)
  return h
}

async function createWtOnSession(h: Harness, sid: string, name: string, from = 'refs/heads/develop'): Promise<{ path: string; branch: string }> {
  const a = h.createAgent(sid)
  const wt = h.ctx.get('worktrees') as WorktreesServiceLike
  const created = await wt.create(a, { name, from }, new AbortController().signal)
  const wtPath = String(created.path)
  await sleep(30)
  return { path: wtPath, branch: String(created.branch || name) }
}

function branchListRaw(h: Harness): Promise<string> {
  return git(h.repoDir, ['branch', '--format=%(refname:short)']).then(r => r.out)
}

describe('Host worktree deletion (directory removed, branch kept) and merge status inspect', () => {
  it('rejects non-worktree sessions on inspect and delete', async () => {
    const h = await boot()
    const a = h.createAgent('plain-session')
    void a
    const ins = await h.rpcRaw('inspect-worktree-delete', { sessionId: 'plain-session' })
    expect(ins.ok).toBe(false)
    expect(ins.error?.code).toBe('worktree-mode/not-worktree')

    const del = await h.rpcRaw('delete-worktree', { sessionId: 'plain-session' })
    expect(del.ok).toBe(false)
    expect(del.error?.code).toBe('worktree-mode/not-worktree')
    expect(fs.existsSync(h.repoDir)).toBe(true)
  })

  it('reports unmerged status against recorded creation base branch (develop) with exact unmerged commit count', async () => {
    const h = await boot()
    const a = h.createAgent('wt-unmerged')
    await h.stage('wt-unmerged', 'worktree', 'refs/heads/develop', 'develop')
    h.sendUserText(a, 'implement logging feature')
    // Wait for naming modal and confirm creation via plugin hold so onCommitted records develop base.
    const start = Date.now()
    while (Date.now() - start < 8000) {
      const p = await h.poll()
      const hold = p.holds.find(x => x.sessionId === 'wt-unmerged')
      if (hold && hold.phase === 'choosing-name') {
        await h.rpcCall('choose', { sessionId: 'wt-unmerged', branch: 'feat-log-unmerged' })
        break
      }
      await sleep(30)
    }
    const endWait = Date.now() + 10000
    while (Date.now() < endWait) {
      const p = await h.poll()
      if (!p.holds.some(x => x.sessionId === 'wt-unmerged') && a.session.cwdLive !== h.repoDir) break
      await sleep(50)
    }
    expect(a.session.cwdLive).not.toBe(h.repoDir)
    const worktreePath = a.session.cwdLive

    // Commit one extra file in worktree so branch is ahead of develop by exactly 1 commit.
    fs.writeFileSync(path.join(worktreePath, 'extra.txt'), 'unmerged change\n')
    await git(worktreePath, ['add', 'extra.txt'])
    await git(worktreePath, ['commit', '-m', 'unmerged commit'])

    const ins = await h.rpcCall('inspect-worktree-delete', { sessionId: 'wt-unmerged' }) as unknown as WorktreeDeleteInspect
    expect(ins.branch).toBe('feat-log-unmerged')
    expect(ins.baselineBranch).toBe('develop')
    expect(ins.mergeState).toBe('unmerged')
    expect(ins.unmergedCount).toBe(1)
    expect(ins.dirtyCount).toBe(0)
    expect(mergeStatusKeyOf(ins.mergeState)).toBe('mergeStatusUnmerged')
    expect(selectSessionWorktreeTarget({ worktree: [{ worktree: { path: worktreePath, branch: 'feat-log-unmerged', repositoryRoot: h.repoDir, baseCommit: 'x' } }], workingDirectory: worktreePath })?.path).toBe(worktreePath)
  })

  it('reports merged status when branch tip is ancestor of baseline', async () => {
    const h = await boot()
    const { path: worktreePath } = await createWtOnSession(h, 'wt-merged', 'wt-already-merged', 'refs/heads/main')
    expect(fs.existsSync(worktreePath)).toBe(true)
    // Branch created from refs/heads/main has no extra commits vs main.
    const ins = await h.rpcCall('inspect-worktree-delete', { sessionId: 'wt-merged' }) as unknown as WorktreeDeleteInspect
    expect(ins.mergeState).toBe('merged')
    expect(ins.unmergedCount).toBe(0)
    expect(ins.baselineBranch).toBe('main')
    expect(mergeStatusKeyOf(ins.mergeState)).toBe('mergeStatusMerged')
  })

  it('confirm deletion removes worktree directory, moves live cwd to repositoryRoot FIRST, keeps branch ref', async () => {
    const h = await boot()
    const { path: worktreePath, branch } = await createWtOnSession(h, 'wt-del', 'wt-to-delete', 'refs/heads/develop')
    // Add an unmerged commit AND an untracked dirty file — deletion still keeps branch ref intact.
    fs.writeFileSync(path.join(worktreePath, 'work.txt'), 'committed work\n')
    await git(worktreePath, ['add', 'work.txt'])
    await git(worktreePath, ['commit', '-m', 'work commit'])
    fs.writeFileSync(path.join(worktreePath, 'dirty-note.txt'), 'untracked dirty note\n')

    const a = h.agents.get('wt-del')
    expect(a).toBeDefined()
    expect(a!.session.cwdLive).toBe(worktreePath)

    const res = await h.rpcCall('delete-worktree', { sessionId: 'wt-del' })
    expect(res.removed).toBe(true)
    expect(res.branchKept).toBe(true)

    // Directory and git registration removed.
    expect(fs.existsSync(worktreePath)).toBe(false)
    const wl = (await git(h.repoDir, ['worktree', 'list', '--porcelain'])).out.replace(/\\/g, '/').toLowerCase()
    expect(wl.includes(worktreePath.replace(/\\/g, '/').toLowerCase())).toBe(false)

    // Branch ref and its unmerged commit KEPT!
    expect((await branchListRaw(h)).split(/\r?\n/)).toContain(branch)
    const logCheck = await git(h.repoDir, ['log', '-1', '--format=%s', branch])
    expect(logCheck.out).toBe('work commit')

    // Session still exists (Host did not delete it), live cwd switched back to repositoryRoot.
    expect(h.agents.get('wt-del')).toBeDefined()
    expect(a!.session.cwdLive).toBe(h.repoDir)
  })

  it('deletes non-live session worktree via sessionQuery and keeps branch', async () => {
    const h = await boot()
    const { path: worktreePath, branch } = await createWtOnSession(h, 'wt-cold', 'wt-cold-branch', 'refs/heads/main')
    // Remove from live agents registry to simulate an unopened / non-live sidebar session.
    h.agents.delete('wt-cold')

    const res = await h.rpcCall('delete-worktree', { sessionId: 'wt-cold' })
    expect(res.removed).toBe(true)
    expect(fs.existsSync(worktreePath)).toBe(false)
    expect((await branchListRaw(h)).split(/\r?\n/)).toContain(branch)
  })

  it('stops a running live session via cancel + whenIdle before removing its worktree', async () => {
    const h = await boot()
    const { path: worktreePath } = await createWtOnSession(h, 'wt-busy', 'wt-busy-branch', 'refs/heads/main')
    const a = h.agents.get('wt-busy')!
    a.status = 'running'
    let cancelCalled = false
    let idleCalled = false
    a.cancel = () => {
      cancelCalled = true
      a.status = 'idle'
    }
    a.whenIdle = async () => { idleCalled = true }

    const res = await h.rpcCall('delete-worktree', { sessionId: 'wt-busy' })
    expect(res.removed).toBe(true)
    expect(cancelCalled).toBe(true)
    expect(idleCalled).toBe(true)
    expect(fs.existsSync(worktreePath)).toBe(false)
  })

  it('refuses to force-remove a git-locked worktree', async () => {
    const h = await boot()
    const { path: worktreePath } = await createWtOnSession(h, 'wt-locked', 'wt-locked-branch', 'refs/heads/main')
    await git(h.repoDir, ['worktree', 'lock', worktreePath])

    const res = await h.rpcRaw('delete-worktree', { sessionId: 'wt-locked' })
    expect(res.ok).toBe(false)
    expect(res.error?.code).toBe('worktree-mode/worktree-locked')
    expect(fs.existsSync(worktreePath)).toBe(true)

    await git(h.repoDir, ['worktree', 'unlock', worktreePath])
  })

  it('rejects unsafe forged worktree paths (outside repo or equal to repo root) without deleting them', async () => {
    const h = await boot()
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'wtm-outside-test-'))
    extraDirs.push(outside)
    const sentinel = path.join(outside, 'KEEP.txt')
    fs.writeFileSync(sentinel, 'do not delete')

    const a = h.createAgent('wt-forged')
    a.session.events.push({
      type: 'plugin:worktree/created',
      ignorable: true,
      data: { path: outside, branch: 'forged', baseCommit: 'abc123', repositoryRoot: h.repoDir },
    })
    a.session.cwdLive = outside

    const ins = await h.rpcRaw('inspect-worktree-delete', { sessionId: 'wt-forged' })
    expect(ins.ok).toBe(false)
    expect(ins.error?.code).toBe('worktree-mode/unsafe-path')

    const del = await h.rpcRaw('delete-worktree', { sessionId: 'wt-forged' })
    expect(del.ok).toBe(false)
    expect(del.error?.code).toBe('worktree-mode/unsafe-path')
    expect(fs.existsSync(sentinel)).toBe(true)

    // Also forged path equal to repositoryRoot must be refused.
    a.session.events.push({
      type: 'plugin:worktree/created',
      ignorable: true,
      data: { path: h.repoDir, branch: 'forged-root', baseCommit: 'abc123', repositoryRoot: h.repoDir },
    })
    a.session.cwdLive = h.repoDir
    const rootIns = await h.rpcRaw('inspect-worktree-delete', { sessionId: 'wt-forged' })
    expect(rootIns.ok).toBe(false)
    expect(rootIns.error?.code).toBe('worktree-mode/unsafe-path')
    expect(fs.existsSync(path.join(h.repoDir, 'base.txt'))).toBe(true)
  })

  it('is idempotent when worktree directory was already removed externally', async () => {
    const h = await boot()
    const { path: worktreePath } = await createWtOnSession(h, 'wt-gone', 'wt-gone-branch', 'refs/heads/main')
    // External manual removal of the worktree while session record still points at it.
    await git(h.repoDir, ['worktree', 'remove', '--force', worktreePath])
    expect(fs.existsSync(worktreePath)).toBe(false)

    const del = await h.rpcCall('delete-worktree', { sessionId: 'wt-gone' })
    expect(del.removed).toBe(true)
  })
})
