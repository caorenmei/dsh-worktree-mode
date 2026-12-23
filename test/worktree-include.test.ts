import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createHarness, git, sleep, type Harness } from './helpers/harness'
import { apply, Config } from '../src/index'
import { applyWorktreeIncludes, readWorktreeIncludeRules } from '../src/host/worktree-include'

const open: Harness[] = []

afterEach(async () => {
  for (const h of open.splice(0).reverse()) await h.dispose()
})

async function boot(rawConfig: Record<string, unknown> = {}): Promise<Harness> {
  const h = await createHarness()
  open.push(h)
  apply(h.ctx, rawConfig)
  return h
}

async function makeWorktreeDir(h: Harness, name: string): Promise<string> {
  const dir = path.join(h.repoDir, '.agents', 'worktrees', name)
  const res = await git(h.repoDir, ['worktree', 'add', '-b', name, '--', dir, 'HEAD'])
  if (res.code !== 0) throw new Error('git worktree add failed: ' + res.err)
  return dir
}

function writeRepoFile(repo: string, rel: string, content: string): void {
  const abs = path.join(repo, ...rel.split('/'))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content, 'utf8')
}

async function ignoreInGit(repo: string, patterns: string[]): Promise<void> {
  fs.appendFileSync(path.join(repo, '.gitignore'), patterns.join('\n') + '\n', 'utf8')
  await git(repo, ['add', '.gitignore'])
  await git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-m', 'ignore rules'])
}

describe('.worktreeinclude protocol', () => {
  it('does nothing when .worktreeinclude does not exist (even with gitignored .env present)', async () => {
    const h = await boot()
    await ignoreInGit(h.repoDir, ['.env'])
    writeRepoFile(h.repoDir, '.env', 'SECRET=123\n')

    const wtDir = await makeWorktreeDir(h, 'wi-none')
    const report = await applyWorktreeIncludes({ repositoryRoot: h.repoDir, worktreePath: wtDir })
    expect(report.found).toBe(false)
    expect(report.copied).toBe(0)
    expect(fs.existsSync(path.join(wtDir, '.env'))).toBe(false)
  })

  it('follows full gitignore semantics (! negation, dir rules, nested depth) and copies ONLY matched gitignored untracked files', async () => {
    const h = await boot()
    await ignoreInGit(h.repoDir, [
      '.env', 'certs/', 'packages/*/config.local.json', 'ignored-unlisted.log', 'tracked-forced.env', 'sub-secret.dir/',
    ])
    // Tracked file forced into git despite gitignore — must NEVER be copied or overwritten from dirty source.
    writeRepoFile(h.repoDir, 'tracked-forced.env', 'TRACKED-ORIGINAL\n')
    await git(h.repoDir, ['add', '-f', 'tracked-forced.env'])
    await git(h.repoDir, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-m', 'track forced env'])

    // Untracked AND matched by rule but NOT gitignored (not in .gitignore) -> must NOT copy.
    writeRepoFile(h.repoDir, 'untracked-not-ignored.env', 'NOT-IGNORED\n')

    // Worktree list of source content in main checkout.
    writeRepoFile(h.repoDir, '.env', 'ROOT_ENV=1\n')
    writeRepoFile(h.repoDir, 'apps/web/.env', 'NESTED_ENV=1\n')
    writeRepoFile(h.repoDir, 'certs/a.pem', 'CERT_A')
    writeRepoFile(h.repoDir, 'certs/sub/b.pem', 'CERT_B_SUB')
    writeRepoFile(h.repoDir, 'packages/web/config.local.json', '{"pkg":"web"}')
    writeRepoFile(h.repoDir, 'packages/api/config.local.json', '{"pkg":"api"}')
    writeRepoFile(h.repoDir, 'ignored-unlisted.log', 'SHOULD NOT COPY')
    // Dirty modification to the force-tracked file in main checkout.
    writeRepoFile(h.repoDir, 'tracked-forced.env', 'DIRTY-LOCAL-CHANGE\n')

    // Write .worktreeinclude with BOM + CRLF + comments + ! negation.
    const incContent = '\uFEFF# local config include\r\n.env\r\ncerts/\r\npackages/*/config.local.json\r\n!packages/api/config.local.json\r\nuntracked-not-ignored.env\r\ntracked-forced.env\r\n'
    writeRepoFile(h.repoDir, '.worktreeinclude', incContent)
    await git(h.repoDir, ['add', '.worktreeinclude'])
    await git(h.repoDir, ['-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '-m', 'add .worktreeinclude'])

    const readRules = readWorktreeIncludeRules(h.repoDir)
    expect(readRules.exists).toBe(true)
    expect(readRules.rules).toHaveLength(6)

    const wtDir = await makeWorktreeDir(h, 'wi-rules')
    const report = await applyWorktreeIncludes({ repositoryRoot: h.repoDir, worktreePath: wtDir })
    expect(report.found).toBe(true)
    expect(report.error).toBeUndefined()
    expect(report.limitExceeded).toBe(false)

    // Expected copied files: .env, apps/web/.env, certs/a.pem, certs/sub/b.pem, packages/web/config.local.json = 5.
    expect(report.copied).toBe(5)
    expect(fs.readFileSync(path.join(wtDir, '.env'), 'utf8')).toBe('ROOT_ENV=1\n')
    expect(fs.readFileSync(path.join(wtDir, 'apps/web/.env'), 'utf8')).toBe('NESTED_ENV=1\n')
    expect(fs.readFileSync(path.join(wtDir, 'certs/a.pem'), 'utf8')).toBe('CERT_A')
    expect(fs.readFileSync(path.join(wtDir, 'certs/sub/b.pem'), 'utf8')).toBe('CERT_B_SUB')
    expect(fs.readFileSync(path.join(wtDir, 'packages/web/config.local.json'), 'utf8')).toBe('{"pkg":"web"}')

    // Excluded / not eligible files.
    expect(fs.existsSync(path.join(wtDir, 'packages/api/config.local.json'))).toBe(false) // ! negation
    expect(fs.existsSync(path.join(wtDir, 'untracked-not-ignored.env'))).toBe(false) // matched rule but not gitignored
    expect(fs.existsSync(path.join(wtDir, 'ignored-unlisted.log'))).toBe(false) // not listed in rules (and only .env etc. matched)

    // Force-tracked file is NOT overwritten by dirty source content (already in worktree checkout -> skippedExisting).
    const trackedContent = fs.readFileSync(path.join(wtDir, 'tracked-forced.env'), 'utf8').replace(/\r\n/g, '\n')
    expect(trackedContent).toBe('TRACKED-ORIGINAL\n')

    // Main checkout .env stays in place; worktree git status stays clean (copied files are ignored).
    expect(fs.readFileSync(path.join(h.repoDir, '.env'), 'utf8')).toBe('ROOT_ENV=1\n')
    expect((await git(wtDir, ['status', '--porcelain'])).out).toBe('')
  })

  it('never overwrites existing destination files or links and skips symlinked destination parents', async () => {
    const h = await boot()
    await ignoreInGit(h.repoDir, ['inc1.txt', 'subinc/'])
    writeRepoFile(h.repoDir, 'inc1.txt', 'FROM-SOURCE')
    writeRepoFile(h.repoDir, 'subinc/deep.txt', 'DEEP-CONTENT')
    writeRepoFile(h.repoDir, '.worktreeinclude', 'inc1.txt\nsubinc/\n')

    const wtDir = await makeWorktreeDir(h, 'wi-no-overwrite')
    writeRepoFile(wtDir, 'inc1.txt', 'ALREADY-THERE')
    // Create an external directory to verify symlinked dest parent isn't written through.
    const outside = path.join(h.rootDir, 'outside-dest')
    fs.mkdirSync(outside, { recursive: true })
    try {
      fs.symlinkSync(outside, path.join(wtDir, 'subinc'), 'junction')
    } catch { /* Windows symlink privilege unavailable -> skip link assertion */ }

    const report = await applyWorktreeIncludes({ repositoryRoot: h.repoDir, worktreePath: wtDir })
    expect(report.copied).toBe(0)
    expect(report.skippedExisting).toBe(1)
    expect(fs.readFileSync(path.join(wtDir, 'inc1.txt'), 'utf8')).toBe('ALREADY-THERE')
    if (fs.existsSync(path.join(wtDir, 'subinc')) && fs.lstatSync(path.join(wtDir, 'subinc')).isSymbolicLink()) {
      expect(report.skippedUnsafe).toBeGreaterThanOrEqual(1)
      expect(fs.existsSync(path.join(outside, 'deep.txt'))).toBe(false)
    }
  })

  it('skips entire batch when file count or total byte limits exceeded', async () => {
    const h = await boot()
    await ignoreInGit(h.repoDir, ['big1.bin', 'big2.bin'])
    writeRepoFile(h.repoDir, 'big1.bin', '123456')
    writeRepoFile(h.repoDir, 'big2.bin', '123456')
    writeRepoFile(h.repoDir, '.worktreeinclude', 'big1.bin\nbig2.bin\n')

    const wtDir = await makeWorktreeDir(h, 'wi-limit')
    const r1 = await applyWorktreeIncludes({ repositoryRoot: h.repoDir, worktreePath: wtDir, maxFiles: 1 })
    expect(r1.limitExceeded).toBe(true)
    expect(r1.copied).toBe(0)

    const r2 = await applyWorktreeIncludes({ repositoryRoot: h.repoDir, worktreePath: wtDir, maxTotalBytes: 5 })
    expect(r2.limitExceeded).toBe(true)
    expect(r2.copied).toBe(0)
    expect(fs.existsSync(path.join(wtDir, 'big1.bin'))).toBe(false)
    expect(fs.existsSync(path.join(wtDir, 'big2.bin'))).toBe(false)
  })

  it('treats symlink .worktreeinclude file as nonexistent and ignores BOM/comment-only files', async () => {
    const h = await boot()
    await ignoreInGit(h.repoDir, ['.env'])
    writeRepoFile(h.repoDir, '.env', 'X=1')
    const realInclude = path.join(h.rootDir, 'real-include.txt')
    fs.writeFileSync(realInclude, '.env\n')
    const incPath = path.join(h.repoDir, '.worktreeinclude')
    let symlinkMade = false
    try {
      fs.symlinkSync(realInclude, incPath, 'file')
      symlinkMade = true
    } catch { /* skip symlink check on Windows without privilege */ }
    if (symlinkMade) {
      const r = readWorktreeIncludeRules(h.repoDir)
      expect(r.exists).toBe(false)
      const wtDir = await makeWorktreeDir(h, 'wi-sym-inc')
      const rep = await applyWorktreeIncludes({ repositoryRoot: h.repoDir, worktreePath: wtDir })
      expect(rep.found).toBe(false)
      expect(rep.copied).toBe(0)
    }

    // Comment-only / empty file produces 0 rules and copies nothing.
    if (fs.existsSync(incPath)) fs.unlinkSync(incPath)
    writeRepoFile(h.repoDir, '.worktreeinclude', '\uFEFF# only comments\r\n\r\n   \n')
    const rules = readWorktreeIncludeRules(h.repoDir)
    expect(rules.exists).toBe(true)
    expect(rules.rules).toHaveLength(0)
  })

  it('integrated with hold flow: Config.worktreeInclude defaults true, respects false toggle, reports via poll.includes', async () => {
    expect(Config({}).worktreeInclude).toBe(true)
    expect(Config({ worktreeInclude: false }).worktreeInclude).toBe(false)

    const runOnce = async (label: string, enabled: boolean): Promise<{ wtCwd: string; sid: string; poll: Record<string, unknown> }> => {
      const h = await boot({ worktreeInclude: enabled })
      await ignoreInGit(h.repoDir, ['.env'])
      writeRepoFile(h.repoDir, '.env', `ENV-FOR-${label}`)
      writeRepoFile(h.repoDir, '.worktreeinclude', '.env\n')

      const a = h.createAgent(label)
      const sid = label
      await h.stage(sid, 'worktree')
      h.sendUserText(a, `create branch for ${label}`)
      const start = Date.now()
      while (Date.now() - start < 8000) {
        const p = await h.poll()
        const hold = p.holds.find(x => x.sessionId === sid)
        if (hold && hold.phase === 'choosing-name') {
          await h.rpcCall('choose', { sessionId: sid, branch: `branch-${label}` })
          break
        }
        await sleep(25)
      }
      const deadline = Date.now() + 12000
      while (Date.now() < deadline) {
        const p = await h.poll()
        if (!p.holds.some(x => x.sessionId === sid) && a.session.cwdLive !== h.repoDir) break
        await sleep(40)
      }
      await sleep(80)
      const poll = await h.poll() as unknown as Record<string, unknown>
      return { wtCwd: a.session.cwdLive, sid, poll }
    }

    const onRes = await runOnce('wi-on', true)
    expect(fs.existsSync(onRes.wtCwd)).toBe(true)
    expect(fs.readFileSync(path.join(onRes.wtCwd, '.env'), 'utf8')).toBe('ENV-FOR-wi-on')
    const includesOn = onRes.poll.includes as Record<string, { copied: number }> | undefined
    expect(includesOn?.[onRes.sid]?.copied).toBe(1)

    const offRes = await runOnce('wi-off', false)
    expect(fs.existsSync(path.join(offRes.wtCwd, '.env'))).toBe(false)
  })
})
