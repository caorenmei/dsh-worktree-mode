import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createHarness, git, type Harness } from './helpers/harness'
import { createAtomicCreator } from '../src/host/atomic-worktree'
import { createRepoInspector } from '../src/host/git'
import { sameDirectory } from '../src/host/git'

const openHarnesses: Harness[] = []

afterEach(async () => {
  for (const h of openHarnesses.splice(0).reverse()) {
    await h.dispose()
  }
})

async function setup(options?: { poolDir?: string }): Promise<Harness> {
  const h = await createHarness(options)
  openHarnesses.push(h)
  return h
}

function makeAtomic(h: Harness, lifetime = new AbortController()) {
  return createAtomicCreator({
    getWorktrees: () => h.ctx.get('worktrees') as Parameters<typeof createAtomicCreator>[0]['getWorktrees'] extends () => infer R ? R : never,
    getWorkingDirectory: () => h.ctx.get('workingDirectory') as Parameters<typeof createAtomicCreator>[0]['getWorkingDirectory'] extends () => infer R ? R : never,
    lifetimeSignal: lifetime.signal,
  })
}

describe('repository inspection', () => {
  it('detects git repositories, branches, HEAD and remote defaults', async () => {
    const h = await setup()
    const inspector = createRepoInspector()
    const nonGitDir = path.join(h.rootDir, 'plain-dir')
    fs.mkdirSync(nonGitDir)
    expect((await inspector.inspectRepo(nonGitDir)).isGit).toBe(false)
    expect((await inspector.inspectRepo('relative/not/allowed')).isGit).toBe(false)

    const info = await inspector.inspectRepo(h.repoDir)
    expect(info.isGit).toBe(true)
    expect(info.headLabel).toBe('main')
    expect(info.currentRef).toBe('refs/heads/main')
    expect(info.local?.map(x => x.name)).toEqual(expect.arrayContaining(['main', 'develop']))
    expect(info.defaults?.some(d => d.remote === 'origin')).toBe(true)

    const existing = await inspector.listExistingLocalBranchNames(h.repoDir)
    expect(existing.has('develop')).toBe(true)
    expect(existing.has('nonexistent-branch')).toBe(false)
  })
})

describe('atomic worktree creation transaction', () => {
  it('creates branch, checkout and switches cwd from selected base branch in configured pool dir', async () => {
    const h = await setup({ poolDir: '.custom-pool' })
    const create = makeAtomic(h)
    const agent = h.createAgent('atomic-1')
    const developSha = (await git(h.repoDir, ['rev-parse', 'refs/heads/develop'])).out

    const res = await create(agent, { branch: 'feat-from-develop', from: 'refs/heads/develop' })
    expect(res.ok).toBe(true)
    if (!res.ok) return

    const expectedPath = path.resolve(h.repoDir, '.custom-pool', 'feat-from-develop')
    expect(sameDirectory(res.worktree.path, expectedPath)).toBe(true)
    expect(sameDirectory(agent.session.cwdLive, expectedPath)).toBe(true)
    // develop has dev.txt while main does not -> proves from ref base commit used.
    expect(fs.existsSync(path.join(expectedPath, 'dev.txt'))).toBe(true)
    const wtHead = (await git(expectedPath, ['rev-parse', 'HEAD'])).out
    expect(wtHead).toBe(developSha)
  })

  it('rejects a pre-existing branch name without deleting it', async () => {
    const h = await setup()
    const create = makeAtomic(h)
    const agent = h.createAgent('atomic-2')
    const res = await create(agent, { branch: 'develop' })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.code).toBe('WORKTREE_ALREADY_EXISTS')
    expect(res.rollback).toBeNull()
    expect((await git(h.repoDir, ['branch', '--list', 'develop'])).out).toContain('develop')
    expect(sameDirectory(agent.session.cwdLive, h.repoDir)).toBe(true)
  })

  it('rejects a pre-existing target directory without deleting it', async () => {
    const h = await setup()
    const create = makeAtomic(h)
    const agent = h.createAgent('atomic-3')
    const target = path.resolve(h.repoDir, '.agents/worktrees/occupied-dir')
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, 'keep.txt'), 'do not delete')

    const res = await create(agent, { branch: 'occupied-dir' })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.code).toBe('WORKTREE_ALREADY_EXISTS')
    expect(fs.existsSync(path.join(target, 'keep.txt'))).toBe(true)
  })

  it('rolls back branch and directory when failure happens after allocation before cwd switch', async () => {
    const h = await setup()
    const create = makeAtomic(h)
    const agent = h.createAgent('atomic-4')
    h.state.fault = 'fail-after-add-before-cwd'

    const res = await create(agent, { branch: 'fail-before-cwd' })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.cancelled).toBe(false)
    expect(res.rollback?.clean).toBe(true)
    expect((await git(h.repoDir, ['branch', '--list', 'fail-before-cwd'])).out).toBe('')
    expect(fs.existsSync(path.resolve(h.repoDir, '.agents/worktrees/fail-before-cwd'))).toBe(false)
    expect(sameDirectory(agent.session.cwdLive, h.repoDir)).toBe(true)
  })

  it('restores original cwd and cleans artifacts when failure happens after cwd switch', async () => {
    const h = await setup()
    const create = makeAtomic(h)
    const agent = h.createAgent('atomic-5')
    h.state.fault = 'fail-after-cwd'

    const res = await create(agent, { branch: 'fail-after-cwd' })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.rollback?.clean).toBe(true)
    expect(sameDirectory(agent.session.cwdLive, h.repoDir)).toBe(true)
    expect((await git(h.repoDir, ['branch', '--list', 'fail-after-cwd'])).out).toBe('')
    expect(fs.existsSync(path.resolve(h.repoDir, '.agents/worktrees/fail-after-cwd'))).toBe(false)
  })

  it('aborts and rolls back cleanly when cancelled mid-creation', async () => {
    const h = await setup()
    const create = makeAtomic(h)
    const agent = h.createAgent('atomic-6')
    h.state.createDelayMs = 1000
    const ac = new AbortController()
    // Abort after pre-flight git checks have completed and creation is in progress.
    setTimeout(() => ac.abort(new Error('user cancelled mid-create')), 400)

    const res = await create(agent, { branch: 'cancel-mid-create', signal: ac.signal })
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.cancelled).toBe(true)
    expect(res.rollback?.clean).toBe(true)
    expect(sameDirectory(agent.session.cwdLive, h.repoDir)).toBe(true)
    expect((await git(h.repoDir, ['branch', '--list', 'cancel-mid-create'])).out).toBe('')
    expect(fs.existsSync(path.resolve(h.repoDir, '.agents/worktrees/cancel-mid-create'))).toBe(false)
  })

  it('serializes concurrent atomic creations in the same repository', async () => {
    const h = await setup()
    const create = makeAtomic(h)
    const a1 = h.createAgent('serial-1')
    const a2 = h.createAgent('serial-2')
    h.state.createDelayMs = 120

    const [r1, r2] = await Promise.all([
      create(a1, { branch: 'serial-branch-1' }),
      create(a2, { branch: 'serial-branch-2' }),
    ])
    expect(r1.ok).toBe(true)
    expect(r2.ok).toBe(true)
    expect(h.state.maxConcurrentCreates).toBe(1)
  })
})
