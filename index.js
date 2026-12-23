/**
 * Host half of `@caorenmei/dsh-worktree-mode`.
 *
 * - Mounts no new Agent preset. Keeps Standard mode's own roster untouched.
 * - Provides a small RPC surface (`/worktree-mode`) for the browser dropdowns and modal.
 * - Intercepts the first genuine user message of a session staged in `worktree` mode inside
 *   `agent.runMaintenance`, holds it while an auxiliary LLM proposes branch-name candidates,
 *   and keeps the hold until an ATOMIC worktree transaction commits or the user cancels.
 * - Atomic transaction wraps the built-in `ctx.worktrees.create` (which creates the branch,
 *   checkout directory and calls `workingDirectory.set` last) with pre-existence guards,
 *   per-repository serialization, compensating rollback on any failure/cancel, and verification.
 *
 * Zero runtime package imports: only `node:*` and local `./lib/core.mjs`.
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  completeCandidates,
  isPathWithin,
  normalizeSlashes,
  parseGitRefs,
  prepareCandidates,
  validateBranchName,
} from './lib/core.mjs'

export const name = 'worktree-mode'
export const inject = ['connection', 'worktrees', 'llm']

const RPC_CHANNEL = '/worktree-mode'
const INSPECT_CACHE_TTL_MS = 3000
const ROLLBACK_TIMEOUT_MS = 30_000
const GIT_PREFIX = ['--no-optional-locks', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false']
const GIT_READ_TIMEOUT_MS = 10_000
const MAX_INPUT_DEFAULT = 4000
const MIN_CANDIDATE_GOAL = 3

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function resolveConfig(raw = {}) {
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const provider = str(raw.provider)
  const model = str(raw.model)
  return {
    candidateCount: clampInt(raw.candidateCount, 2, 8, 4),
    branchPrefix: typeof raw.branchPrefix === 'string' ? raw.branchPrefix : '',
    timeoutMs: clampInt(raw.timeoutMs, 5000, 90_000, 20_000),
    maxInputChars: clampInt(raw.maxInputChars, 500, 32_000, MAX_INPUT_DEFAULT),
    fetchRemote: raw.fetchRemote === true,
    provider: provider && model ? provider : undefined,
    model: provider && model ? model : undefined,
  }
}

/** Clean git environment (no inherited GIT_DIR / GIT_WORK_TREE overrides, never prompt). */
function cleanGitEnv() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('GIT_')) continue
    env[k] = v
  }
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_OPTIONAL_LOCKS = '0'
  env.GIT_NO_LAZY_FETCH = '1'
  env.GIT_LFS_SKIP_SMUDGE = '1'
  env.LC_ALL = 'C'
  return env
}

/** Run git with literal argv (no shell); always resolves { exitCode, stdout, stderr }. */
function runGit(args, cwd, { timeoutMs = GIT_READ_TIMEOUT_MS, signal, raw = false } = {}) {
  return new Promise((resolve) => {
    let settled = false
    const finish = (res) => {
      if (settled) return
      settled = true
      resolve(res)
    }
    try {
      execFile(
        'git',
        [...GIT_PREFIX, ...args],
        {
          cwd,
          encoding: 'utf8',
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: 4 * 1024 * 1024,
          env: cleanGitEnv(),
          signal,
          killSignal: 'SIGKILL',
        },
        (error, stdout, stderr) => {
          const out = raw ? String(stdout ?? '') : String(stdout ?? '').trim()
          const err = String(stderr ?? '').trim()
          if (!error) return finish({ exitCode: 0, stdout: out, stderr: err })
          const code = typeof error.code === 'number' ? error.code : 1
          finish({ exitCode: code, stdout: out, stderr: err || String(error.message || error) })
        },
      )
    } catch (error) {
      finish({ exitCode: 1, stdout: '', stderr: String(error?.message || error) })
    }
  })
}

function isWindowsPlatform() {
  return process.platform === 'win32'
}

function canonicalizeExisting(p) {
  try {
    return fs.realpathSync.native(p)
  } catch {
    return path.resolve(p)
  }
}

async function safeLstat(p) {
  try {
    return await fs.promises.lstat(p)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    return { error: String(error?.message || error) }
  }
}

function sameDirectory(a, b) {
  if (!a || !b) return false
  const ca = normalizeSlashes(canonicalizeExisting(a))
  const cb = normalizeSlashes(canonicalizeExisting(b))
  return isWindowsPlatform() ? ca.toLowerCase() === cb.toLowerCase() : ca === cb
}

function isSessionEvents(session, predicate) {
  try {
    const events = typeof session?.snapshotEvents === 'function'
      ? session.snapshotEvents()
      : (typeof session?.ownEvents === 'function' ? session.ownEvents() : [])
    return events.some(predicate)
  } catch {
    return false
  }
}

function hasCreatedWorktreeRecord(session) {
  return isSessionEvents(session, (e) => e?.type === 'plugin:worktree/created' && e?.ignorable === true)
}

function hasStartedConversation(session) {
  return isSessionEvents(session, (e) => e?.type === 'turn/start' || e?.type === 'step/start')
}

function errorMessageOf(error) {
  if (!error) return '未知错误'
  if (typeof error.message === 'string' && error.message) return error.message
  return String(error)
}

function withTimeoutPromise(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms)
    if (typeof t.unref === 'function') t.unref()
  })
}

export function apply(ctx, rawConfig = {}) {
  const cfg = resolveConfig(rawConfig)
  const lifetime = new AbortController()
  const caseInsensitive = isWindowsPlatform()

  /** Session staging synced from dropdowns: sessionId -> { env, from, label }. */
  const stageBySession = new Map()
  /** Active first-message holds: sessionId -> hold. */
  const holds = new Map()
  /** Latest status per session for diagnostics. */
  const statusBySession = new Map()
  /** One-shot draft restores (for abnormal cancellation such as Stop pressed mid-hold): sessionId -> { text, nonce }. */
  const restoreDrafts = new Map()
  const inspectCache = new Map()
  const repoLocks = new Map()
  let draftNonce = 0

  ctx.effect(() => () => {
    lifetime.abort(new Error('worktree-mode disposed'))
    for (const hold of holds.values()) {
      hold.cancelRequested = true
      try { hold.createAbort.abort(new Error('plugin disposed')) } catch {}
      pushHoldAction(hold, { type: 'cancel' })
    }
    stageBySession.clear()
    inspectCache.clear()
  }, 'worktree-mode: lifetime and pending holds')

  // ── Repository inspection & branch listing ─────────────────────────────

  async function inspectRepo(cwd, { refresh = false } = {}) {
    if (typeof cwd !== 'string' || !cwd || cwd.includes('\u0000') || cwd.length > 4096 || !path.isAbsolute(cwd)) {
      return { isGit: false }
    }
    const now = Date.now()
    const cached = inspectCache.get(cwd)
    if (!refresh && cached && now - cached.at < INSPECT_CACHE_TTL_MS) return cached.promise
    const promise = (async () => {
      try {
        const st = await fs.promises.stat(cwd)
        if (!st.isDirectory()) return { isGit: false }
      } catch {
        return { isGit: false }
      }
      const top = await runGit(['rev-parse', '--show-toplevel'], cwd)
      if (top.exitCode !== 0 || !top.stdout) return { isGit: false }
      const repositoryRoot = canonicalizeExisting(top.stdout.split(/\r?\n/u)[0])
      const sym = await runGit(['symbolic-ref', '--quiet', 'HEAD'], repositoryRoot)
      let currentBranch = null
      let currentRef = null
      let headLabel = ''
      if (sym.exitCode === 0 && sym.stdout.startsWith('refs/heads/')) {
        currentBranch = sym.stdout.slice('refs/heads/'.length)
        currentRef = `refs/heads/${currentBranch}`
        headLabel = currentBranch
      } else {
        const short = await runGit(['rev-parse', '--short', 'HEAD'], repositoryRoot)
        headLabel = short.exitCode === 0 && short.stdout ? short.stdout : 'HEAD'
      }
      const remRes = await runGit(['remote'], repositoryRoot)
      const remoteNames = remRes.exitCode === 0 ? remRes.stdout.split(/\r?\n/u).map(s => s.trim()).filter(Boolean) : []
      const refsRes = await runGit(['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(symref)', 'refs/heads/', 'refs/remotes/'], repositoryRoot)
      const parsed = refsRes.exitCode === 0 ? parseGitRefs(refsRes.stdout, remoteNames) : { local: [], remotes: [], defaults: [] }
      return {
        isGit: true,
        repositoryRoot,
        currentBranch,
        currentRef,
        headLabel,
        defaults: parsed.defaults,
        local: parsed.local,
        remotes: parsed.remotes,
      }
    })()
    inspectCache.set(cwd, { at: now, promise })
    return promise
  }

  async function listExistingLocalBranchNames(cwd, signal) {
    const res = await runGit(['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], cwd, { signal })
    if (res.exitCode !== 0 || !res.stdout) return new Set()
    return new Set(res.stdout.split(/\r?\n/u).map(s => s.trim()).filter(Boolean))
  }

  // ── Per-repository serialization lock ─────────────────────────────────

  function withRepoLock(key, body) {
    const prev = repoLocks.get(key) || Promise.resolve()
    const run = prev.then(body, body)
    const tail = run.then(() => {}, () => {})
    repoLocks.set(key, tail)
    void tail.then(() => {
      if (repoLocks.get(key) === tail) repoLocks.delete(key)
    })
    return run
  }

  // ── Atomic worktree creation transaction ───────────────────────────────

  /**
   * Atomic transaction: create branch + create worktree + switch session working directory.
   * Returns { ok: true, worktree } or { ok: false, code, message, cancelled, rollback }.
   */
  async function createWorktreeAtomic(agent, { branch, from = null, fetch = false, signal, onStage, isCancelRequested }) {
    const invalid = validateBranchName(branch, 'zh')
    if (!invalid.ok) return { ok: false, code: invalid.code, message: invalid.message, cancelled: false, rollback: null }

    const worktrees = ctx.get('worktrees')
    if (!worktrees || typeof worktrees.create !== 'function') {
      return { ok: false, code: 'WORKTREE_UNAVAILABLE', message: '内置 worktrees 服务不可用', cancelled: false, rollback: null }
    }
    const workingDirectory = ctx.get('workingDirectory')
    if (!workingDirectory || typeof workingDirectory.set !== 'function') {
      return { ok: false, code: 'CWD_SERVICE_UNAVAILABLE', message: '内置 workingDirectory 服务不可用', cancelled: false, rollback: null }
    }

    const session = agent.session
    const startCwd = workingDirectory.get(session) || session?.header?.cwd
    if (typeof startCwd !== 'string' || !startCwd) {
      return { ok: false, code: 'NO_CWD', message: '无法确定会话当前工作目录', cancelled: false, rollback: null }
    }

    return withRepoLock(startCwd, async () => {
      // Compute repo root & common dir inside lock (serialize with sibling creations).
      let lockKey = startCwd
      const commonRes = await runGit(['rev-parse', '--path-format=absolute', '--git-common-dir'], startCwd, { signal })
      if (commonRes.exitCode === 0 && commonRes.stdout) {
        const commonLine = commonRes.stdout.split(/\r?\n/u)[0]
        lockKey = canonicalizeExisting(path.isAbsolute(commonLine) ? commonLine : path.resolve(startCwd, commonLine))
      }

      return withRepoLock(lockKey, async () => {
        const opSignal = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
        const originalCwd = workingDirectory.get(session) || startCwd
        let preCheckedAbsent = false

        const failEarly = (code, message) => ({ ok: false, code, message, cancelled: false, rollback: null })

        // 1. Pre-flight assertions: prove branch & target directory do not pre-exist.
        if (opSignal.aborted || isCancelRequested?.()) {
          return failEarly('CANCELLED', '创建已取消')
        }
        const poolDirCfg = String(worktrees.config?.directory || '.agents/worktrees')
        const topRes = await runGit(['rev-parse', '--show-toplevel'], originalCwd, { signal: opSignal })
        if (topRes.exitCode !== 0 || !topRes.stdout) {
          return failEarly('NOT_GIT_REPO', '当前工作区不是 Git 仓库，无法创建工作树')
        }
        const topLevel = canonicalizeExisting(topRes.stdout.split(/\r?\n/u)[0])
        const poolPath = path.resolve(topLevel, poolDirCfg)
        const targetPath = path.resolve(poolPath, branch)
        if (!isPathWithin(poolPath, targetPath, caseInsensitive) || targetPath === poolPath) {
          return failEarly('INVALID_BRANCH_PATH', '分支名解析出的工作树路径超出允许的池目录范围')
        }

        const showRef = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], topLevel, { signal: opSignal })
        if (showRef.exitCode === 0) {
          return failEarly('WORKTREE_ALREADY_EXISTS', `分支 ${branch} 已存在，请换一个分支名`)
        }
        if (opSignal.aborted || isCancelRequested?.()) return failEarly('CANCELLED', '创建已取消')

        const existingDir = await safeLstat(targetPath)
        if (existingDir !== null) {
          return failEarly('WORKTREE_ALREADY_EXISTS', `目标工作树目录已存在（${targetPath}），请换一个分支名`)
        }

        const wtList = await runGit(['worktree', 'list', '--porcelain'], topLevel, { signal: opSignal })
        if (wtList.exitCode === 0) {
          for (const line of wtList.stdout.split(/\r?\n/u)) {
            if (!line.startsWith('worktree ')) continue
            const wtPath = normalizeSlashes(canonicalizeExisting(line.slice('worktree '.length)))
            const want = normalizeSlashes(targetPath)
            const equal = caseInsensitive ? wtPath.toLowerCase() === want.toLowerCase() : wtPath === want
            if (equal) {
              return failEarly('WORKTREE_ALREADY_EXISTS', `目标路径已有 worktree 登记（${targetPath}），请先执行 git worktree prune 或换一个分支名`)
            }
          }
        }

        // Only after both branch and path are proven absent is rollback allowed to delete them.
        preCheckedAbsent = true

        const rollback = async (causeErr) => {
          const remaining = []
          // Fresh timeout signal so rollback still runs even when caller/user aborted opSignal.
          const rbSignal = AbortSignal.timeout(ROLLBACK_TIMEOUT_MS)

          // R1. Restore session working directory FIRST (releases file locks & restores sandbox root).
          try {
            const cur = workingDirectory.get(session)
            if (cur && !sameDirectory(cur, originalCwd)) {
              await workingDirectory.set(agent, originalCwd, rbSignal)
            }
          } catch (error) {
            remaining.push(`恢复工作目录失败：${errorMessageOf(error)}`)
          }

          // R2/R3. Remove checkout and branch (only because preCheckedAbsent proved they did not pre-exist).
          if (preCheckedAbsent) {
            try {
              await runGit(['worktree', 'remove', '--force', '--', targetPath], topLevel, { timeoutMs: 20_000, signal: rbSignal })
            } catch (error) {
              // Continue with filesystem fallback.
            }
            try {
              if (await safeLstat(targetPath) !== null) {
                await fs.promises.rm(targetPath, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
              }
            } catch (error) {
              remaining.push(`删除工作树目录失败（${targetPath}）：${errorMessageOf(error)}`)
            }
            try {
              await runGit(['worktree', 'prune', '--expire=now'], topLevel, { timeoutMs: 15_000, signal: rbSignal })
            } catch {
              // Verification below checks what remains.
            }
            try {
              await runGit(['branch', '-D', '--', branch], topLevel, { timeoutMs: 15_000, signal: rbSignal })
            } catch (error) {
              // Verification below checks branch state.
            }
          }

          // R4. Verify rollback outcome.
          const curAfter = workingDirectory.get(session)
          if (!curAfter || !sameDirectory(curAfter, originalCwd)) {
            remaining.push('会话工作目录尚未确认恢复原路径')
          }
          if (preCheckedAbsent && (await safeLstat(targetPath)) !== null) {
            remaining.push(`目录仍残留：${targetPath}`)
          }
          if (preCheckedAbsent) {
            const refAfter = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], topLevel, { signal: rbSignal })
            if (refAfter.exitCode === 0) remaining.push(`分支仍残留：${branch}`)
          }
          return { clean: remaining.length === 0, remaining }
        }

        try {
          opSignal.throwIfAborted()
          onStage?.('prepare')
          const req = {
            name: branch,
            ...(from ? { from } : {}),
            ...(fetch ? { fetch: true } : {}),
          }
          const created = await worktrees.create(agent, req, opSignal, (phase) => {
            try { onStage?.(phase) } catch { /* callbacks never break creation */ }
          })

          // Post-condition checks: branch exists, checkout exists, session live cwd moved inside it.
          const curCwd = workingDirectory.get(session)
          const dirStat = await safeLstat(targetPath)
          const refCheck = await runGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], topLevel, { signal: opSignal })
          const cwdSwitched = typeof curCwd === 'string' && isPathWithin(created?.path || targetPath, curCwd, caseInsensitive)

          if (isCancelRequested?.() || opSignal.aborted) {
            throw Object.assign(new Error('用户取消了工作树创建'), { code: 'WORKTREE_CANCELLED' })
          }
          if (!created || typeof created.path !== 'string') {
            throw Object.assign(new Error('worktrees 服务返回结果缺少路径'), { code: 'WORKTREE_RESULT_INVALID' })
          }
          if (!cwdSwitched || dirStat === null || refCheck.exitCode !== 0) {
            throw Object.assign(
              new Error('工作树分支、目录或会话工作目录切换未全部完成（原子性校验未通过）'),
              { code: 'WORKTREE_ATOMIC_INCOMPLETE' },
            )
          }
          return { ok: true, worktree: { ...created, path: created.path || targetPath, branch: created.branch || branch }, originalCwd }
        } catch (error) {
          const cancelled = isCancelRequested?.() === true
            || opSignal.aborted
            || error?.code === 'WORKTREE_CANCELLED'
            || error?.name === 'AbortError'
            || error?.code === 'ABORT_ERR'
          let rb
          try {
            rb = await rollback(error)
          } catch (rbError) {
            rb = { clean: false, remaining: [`回滚执行异常：${errorMessageOf(rbError)}`] }
          }
          const baseMessage = errorMessageOf(error)
          const code = error?.code && typeof error.code === 'string' ? error.code : 'WORKTREE_CREATE_FAILED'
          const message = cancelled
            ? `已取消工作树创建。${rb.clean ? '已完整回滚，原工作目录未受影响。' : `回滚存在未完成项：${rb.remaining.join('；')}`}`
            : `工作树创建失败：${baseMessage}。${rb.clean ? '已自动完整回滚（新建的分支与目录已清理，会话仍在原工作目录）。' : `已恢复原工作目录，但部分残留清理未完成：${rb.remaining.join('；')}`}`
          return { ok: false, code, message, cancelled, rollback: rb }
        }
      })
    })
  }

  // ── Auxiliary LLM candidate generation ────────────────────────────────

  function resolveModelRoute(agent) {
    if (cfg.provider && cfg.model) return { provider: cfg.provider, model: cfg.model }
    try {
      if (agent?.model && typeof agent.model.current === 'function') {
        const sel = agent.model.current()
        if (sel?.provider && sel?.model) return { provider: sel.provider, model: sel.model }
      }
    } catch {}
    const opt = agent?.options
    if (opt?.provider && opt?.model) return { provider: opt.provider, model: opt.model }
    try {
      const sel = ctx.get('agentDefaultModel')?.currentSelection?.()
      if (sel?.provider && sel?.model) return { provider: sel.provider, model: sel.model }
    } catch {}
    return null
  }

  const CANDIDATE_SYSTEM_PROMPT = [
    'You suggest Git branch names for a software task.',
    'Return ONLY a JSON array of strings with exactly the requested number of distinct branch-name suggestions.',
    'Each name must be 2 to 5 lowercase English words joined by hyphens (a-z, 0-9, "-"), at most 40 characters, no spaces, no slashes, no quotes inside names, no markdown.',
    'Translate non-English tasks into concise English keywords. Do not include any explanation outside the JSON array.',
  ].join(' ')

  async function streamCandidateText(route, system, userText, sig, sessionId) {
    try {
      const call = await ctx.llm.prepareCall(
        { provider: route.provider, model: route.model, maxTokens: 256 },
        sig,
        (controls, info) => {
          const effort = info?.reasoning?.efforts?.[0]?.id
          return effort ? { ...controls, reasoningEffort: effort } : controls
        },
      )
      let raw = ''
      let finishKind = 'stop'
      for await (const chunk of call.stream({
        ...call.config,
        messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
        system,
        sessionId,
        signal: sig,
      })) {
        if (sig.aborted) break
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') raw += chunk.text
        else if (chunk?.type === 'finish') finishKind = chunk.reason?.kind ?? 'stop'
      }
      if (finishKind === 'error' || finishKind === 'aborted') return ''
      return raw
    } catch {
      return ''
    }
  }

  /** Never rejects: always returns a full candidate list of valid, non-existing branch names. */
  async function generateCandidates(agent, text, existingNames, signal) {
    const existingLower = new Set([...existingNames].map(n => String(n).toLowerCase()))
    const slugsOnly = (rawText) => {
      if (!rawText) return []
      const prep = prepareCandidates(rawText, { prefix: cfg.branchPrefix, count: 16, existingNames: [], seedText: text })
      const seen = new Set()
      return prep.candidates.filter(c => {
        const lower = c.toLowerCase()
        if (existingLower.has(lower) || seen.has(lower)) return false
        seen.add(lower)
        return true
      })
    }

    let found = []
    const route = text.trim() ? resolveModelRoute(agent) : null
    if (route && ctx.llm && typeof ctx.llm.prepareCall === 'function') {
      const clipped = text.slice(0, cfg.maxInputChars)
      const input1 = `Task message JSON:\n${JSON.stringify([clipped])}`
      const raw1 = await streamCandidateText(route, CANDIDATE_SYSTEM_PROMPT, input1, AbortSignal.any([signal, AbortSignal.timeout(cfg.timeoutMs)]), agent.session.id)
      if (!signal.aborted) found = slugsOnly(raw1)
      if (found.length < Math.min(MIN_CANDIDATE_GOAL, cfg.candidateCount) && !signal.aborted) {
        const sys2 = `${CANDIDATE_SYSTEM_PROMPT} The previous reply had too few valid English kebab-case names. Translate into pure ASCII English words and output ONLY the JSON array.`
        const raw2 = await streamCandidateText(route, sys2, input1, AbortSignal.any([signal, AbortSignal.timeout(cfg.timeoutMs)]), agent.session.id)
        if (!signal.aborted && raw2) found = [...found, ...slugsOnly(raw2)]
      }
    }
    const completed = completeCandidates(found, text, existingNames, cfg.candidateCount, cfg.branchPrefix)
    return completed
  }

  // ── First-message hold queue & state machine ───────────────────────────

  function pushHoldAction(hold, action) {
    hold.actions.push(action)
    const wake = hold.wake
    hold.wake = null
    if (wake) wake.resolve()
  }

  async function nextHoldAction(hold) {
    // Memoize the single in-flight reader so Promise.race losers share the same reader
    // instead of spawning orphan readers that steal queued actions via shift().
    if (hold.pendingNextPromise) return hold.pendingNextPromise
    const p = (async () => {
      while (hold.actions.length === 0) {
        if (!hold.wake) hold.wake = Promise.withResolvers()
        const currentWake = hold.wake
        await currentWake.promise
      }
      return hold.actions.shift()
    })()
    hold.pendingNextPromise = p
    void p.finally(() => {
      if (hold.pendingNextPromise === p) hold.pendingNextPromise = null
    })
    return p
  }

  function holdPublicView(h) {
    return {
      sessionId: String(h.sessionId),
      phase: h.phase,
      text: h.text,
      preview: h.preview,
      candidates: [...h.candidates],
      lastBranch: h.lastBranch,
      failedBranch: h.failedBranch,
      currentBranch: h.currentBranch || h.lastBranch,
      baseLabel: h.baseLabel,
      error: h.error,
      busyRegen: h.busyRegen,
      createStage: h.createStage,
      uiSeq: h.uiSeq,
      candSeq: h.candSeq || 0,
      errorSeq: h.errorSeq || 0,
    }
  }

  /** Remove transient working-directory notices only (never user prompts). */
  function removeNoticeMessages(agent) {
    try {
      const inbox = agent.inbox
      if (!inbox) return
      for (const m of [...(inbox.nextStep || [])]) {
        if (m?.source?.kind === 'working-directory') {
          try { inbox.remove(m.id) } catch {}
        }
      }
    } catch {}
  }

  /**
   * Cancel/abort removes ONLY this hold's own held message plus stale cwd notices,
   * never messages other sessions/processes or the user queued afterwards.
   */
  function removeHeldMessageFromInbox(agent, hold) {
    try {
      if (hold?.message?.id && agent.inbox) agent.inbox.remove(hold.message.id)
    } catch {}
    removeNoticeMessages(agent)
  }

  /** On successful commit, keep at most the latest cwd notice for the first claim. */
  function keepLatestWorkingDirectoryNotice(agent) {
    try {
      const inbox = agent.inbox
      if (!inbox) return
      const notices = (inbox.nextStep || []).filter(m => m?.source?.kind === 'working-directory')
      for (let i = 0; i < notices.length - 1; i++) {
        try { inbox.remove(notices[i].id) } catch {}
      }
    } catch {}
  }

  function describeCreateFailure(res) {
    if (res.rollback && res.rollback.clean) {
      return res.message
    }
    return res.message
  }

  async function runHoldLifecycle(agent, hold, maintSignal) {
    const outerSignal = AbortSignal.any([maintSignal, lifetime.signal])
    let pendingAction = null
    // Wake the user-action wait immediately if the Agent itself is cancelled (Stop button, dispose).
    const onOuterAbort = () => {
      pushHoldAction(hold, { type: 'abort' })
    }
    outerSignal.addEventListener('abort', onOuterAbort, { once: true })
    try {
      for (;;) {
        outerSignal.throwIfAborted()
        if (hold.cancelRequested) break

        if (hold.needCandidates) {
          hold.phase = 'naming'
          hold.busyRegen = hold.candidates.length > 0
          hold.error = null
          hold.failedBranch = undefined
          hold.uiSeq++
          const llmAbort = new AbortController()
          let existing = new Set()
          try {
            existing = await listExistingLocalBranchNames(ctx.get('workingDirectory')?.get?.(agent.session) || undefined, AbortSignal.any([outerSignal, llmAbort.signal]))
          } catch {}
          if (hold.cancelRequested) {
            llmAbort.abort()
            break
          }

          const llmPromise = generateCandidates(
            agent,
            hold.text,
            existing,
            AbortSignal.any([outerSignal, llmAbort.signal]),
          ).then(
            (list) => ({ kind: 'llm', list }),
            () => ({ kind: 'llm', list: completeCandidates([], hold.text, existing, cfg.candidateCount, cfg.branchPrefix) }),
          )
          const actionPromise = nextHoldAction(hold).then((action) => ({ kind: 'action', action }))
          const first = await Promise.race([llmPromise, actionPromise])

          if (first.kind === 'action') {
            llmAbort.abort()
            pendingAction = first.action
            if (first.action.type === 'choose') {
              // User chose their own typed name before LLM finished: never re-run naming after failure.
              hold.needCandidates = false
              if (hold.candidates.length === 0) {
                hold.candidates = completeCandidates([], hold.text, existing, cfg.candidateCount, cfg.branchPrefix)
                hold.candSeq = (hold.candSeq || 0) + 1
              }
            }
          } else {
            hold.candidates = first.list
            hold.needCandidates = false
            hold.busyRegen = false
            hold.phase = 'choosing-name'
            hold.lastBranch = hold.candidates[0] || ''
            hold.candSeq = (hold.candSeq || 0) + 1
            hold.uiSeq++
          }
        }

        const action = pendingAction ?? (await nextHoldAction(hold))
        pendingAction = null

        if (hold.cancelRequested || outerSignal.aborted || action.type === 'cancel' || action.type === 'abort') break
        if (action.type === 'regenerate') {
          hold.needCandidates = true
          hold.error = null
          continue
        }
        if (action.type === 'choose') {
          hold.phase = 'creating'
          hold.currentBranch = action.branch
          hold.error = null
          hold.createStage = 'prepare'
          hold.createAbort = new AbortController()
          hold.uiSeq++
          const res = await createWorktreeAtomic(agent, {
            branch: action.branch,
            from: hold.from,
            fetch: cfg.fetchRemote && typeof hold.from === 'string' && hold.from.startsWith('refs/remotes/'),
            signal: AbortSignal.any([outerSignal, hold.createAbort.signal]),
            onStage: (phase) => {
              hold.createStage = phase
              hold.uiSeq++
            },
            isCancelRequested: () => hold.cancelRequested,
          })

          if (res.ok && !hold.cancelRequested && !outerSignal.aborted) {
            hold.succeeded = true
            keepLatestWorkingDirectoryNotice(agent)
            holds.delete(hold.sessionId)
            stageBySession.delete(hold.sessionId)
            statusBySession.set(hold.sessionId, { phase: 'ready', branch: res.worktree.branch, path: res.worktree.path })
            ctx.logger?.info?.(`worktree-mode: atomic worktree ready for ${hold.sessionId} on ${res.worktree.branch}`)
            return
          }

          if (hold.cancelRequested || outerSignal.aborted || res.cancelled) break

          // Rolled back cleanly (or reported leftover details): keep the SAME maintenance hold alive.
          // Driver remains latched, no turn/start written, modal stays open for another name or cancel.
          removeNoticeMessages(agent)
          hold.phase = 'choosing-name'
          hold.lastBranch = action.branch
          hold.failedBranch = action.branch
          hold.error = describeCreateFailure(res)
          hold.uiSeq++
          hold.errorSeq = (hold.errorSeq || 0) + 1
        }
      }
    } catch (error) {
      if (!outerSignal.aborted) {
        ctx.logger?.warn?.(`worktree-mode: hold ended unexpectedly for ${hold.sessionId}: ${errorMessageOf(error)}`)
      }
    } finally {
      outerSignal.removeEventListener('abort', onOuterAbort)
      try {
        if (!hold.succeeded) {
          // INVARIANT: without an atomic worktree commit, never leave pending inbox work that could
          // cause THIS held message to run in the source checkout once maintenance finishes.
          // Only remove our own held message (never messages queued by others meanwhile).
          removeHeldMessageFromInbox(agent, hold)
          holds.delete(hold.sessionId)
          if (!hold.cancelRequested) {
            restoreDrafts.set(hold.sessionId, { text: hold.text, nonce: ++draftNonce })
          }
          statusBySession.set(hold.sessionId, { phase: 'idle' })
        }
      } catch (cleanupError) {
        ctx.logger?.warn?.(`worktree-mode: hold cleanup error: ${errorMessageOf(cleanupError)}`)
      } finally {
        hold.finished = true
        hold.settled.resolve()
      }
    }
  }

  function attachHoldListeners() {
    ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      try {
        if (lifetime.signal.aborted || !agent) return
        if (message?.source?.kind !== 'user') return
        const session = agent.session
        const sessionId = agent.id || session?.id
        if (!session || !sessionId) return
        const staged = stageBySession.get(sessionId)
        if (!staged || staged.env !== 'worktree') return
        if (holds.has(sessionId)) return
        let currentPreset = session.header?.agentPreset || null
        try { currentPreset = ctx.get('agentPresets')?.presetForSession?.(session) ?? currentPreset } catch {}
        if (currentPreset && currentPreset !== 'standard') return
        const nextTurn = agent.inbox?.nextTurn || []
        if (!nextTurn.some(m => m.id === message.id) || nextTurn.length !== 1) return
        if (hasStartedConversation(session) || hasCreatedWorktreeRecord(session)) return

        const text = (message.content || [])
          .filter(block => block?.type === 'text' && typeof block.text === 'string')
          .map(block => block.text)
          .join('\n')
          .trim()
        const preview = text.length > 160 ? `${text.slice(0, 160)}…` : text

        const hold = {
          sessionId,
          message,
          text,
          preview,
          from: staged.from || null,
          baseLabel: staged.label || 'HEAD',
          candidates: [],
          lastBranch: '',
          phase: 'naming',
          error: null,
          createStage: null,
          busyRegen: false,
          needCandidates: true,
          deferred: null,
          actions: [],
          wake: null,
          cancelRequested: false,
          succeeded: false,
          createAbort: new AbortController(),
          uiSeq: 1,
          candSeq: 0,
          errorSeq: 0,
          finished: false,
          settled: Promise.withResolvers(),
        }
        holds.set(sessionId, hold)

        // Auto-cancel hold if the Agent scope is disposed (e.g. session archived/released while modal open).
        try {
          if (agent.ctx && typeof agent.ctx.effect === 'function') {
            agent.ctx.effect(() => () => {
              if (!hold.finished && !hold.succeeded) {
                pushHoldAction(hold, { type: 'abort' })
                try { hold.createAbort.abort(new Error('agent disposed')) } catch {}
              }
            }, 'worktree-mode: auto-cancel hold on agent disposal')
          }
        } catch {}

        let task
        try {
          task = agent.runMaintenance((maintSignal) => runHoldLifecycle(agent, hold, maintSignal))
        } catch (error) {
          // Agent was not idle: release placeholder and let pre-step fallback handle it safely.
          holds.delete(sessionId)
          ctx.logger?.debug?.(`worktree-mode: runMaintenance unavailable for ${sessionId}, falling back to pre-step: ${errorMessageOf(error)}`)
          return
        }
        void Promise.resolve(task).catch((error) => {
          ctx.logger?.warn?.(`worktree-mode: maintenance task rejected: ${errorMessageOf(error)}`)
        }).finally(() => {
          hold.settled.resolve()
        })
      } catch (error) {
        ctx.logger?.warn?.(`worktree-mode: inbox listener error: ${errorMessageOf(error)}`)
      }
    })
  }

  // ── pre-step safety net (Host restart mid-hold / non-maintenance path) ──

  function attachPreStepGuard() {
    ctx.on('agent/pre-step', async ({ agent, messages, turn, step, signal, modelSelection }, next) => {
      const sessionId = agent?.id || agent?.session?.id
      const session = agent?.session
      if (!session || !sessionId) return next()
      if (hasCreatedWorktreeRecord(session)) return next()
      if (holds.has(sessionId)) {
        // Normally unreachable because driver only wakes after maintenance ends.
        const hold = holds.get(sessionId)
        return hold?.succeeded ? next() : { kind: 'reject' }
      }
      const staged = stageBySession.get(sessionId)
      if (!staged || staged.env !== 'worktree') return next()
      let currentPreset = session.header?.agentPreset || null
      try { currentPreset = ctx.get('agentPresets')?.presetForSession?.(session) ?? currentPreset } catch {}
      if (currentPreset && currentPreset !== 'standard') return next()
      if (turn !== 1 || step !== 1) return { kind: 'reject' }

      // Recovering after a restart that lost the in-memory hold: run atomic create non-interactively
      // with the best LLM candidate name rather than ever running the task in the source checkout.
      const text = extractMessagesText(messages) || extractPromptTextFromAgent(agent)
      let branch = completeCandidates([], text || 'task', [], cfg.candidateCount, cfg.branchPrefix)[0]
      try {
        const existing = await listExistingLocalBranchNames(ctx.get('workingDirectory')?.get?.(session) || undefined, signal)
        const generated = await generateCandidates(agent, text || 'task', existing, signal)
        branch = generated[0] || branch
      } catch {}

      const res = await createWorktreeAtomic(agent, {
        branch,
        from: staged.from || null,
        fetch: cfg.fetchRemote && typeof staged.from === 'string' && staged.from.startsWith('refs/remotes/'),
        signal,
        isCancelRequested: () => false,
      })
      if (!res.ok) {
        throw new Error(res.message || '工作树原子创建失败')
      }
      stageBySession.delete(sessionId)
      statusBySession.set(sessionId, { phase: 'ready', branch: res.worktree.branch, path: res.worktree.path })
      const decision = await next()
      if (decision.kind === 'reject' || decision.messages.length === 0) return decision
      const notices = agent.inbox.nextStep.filter(m => m?.source?.kind === 'working-directory')
      for (const notice of notices) agent.inbox.remove(notice.id)
      return notices.length === 0 ? decision : { ...decision, messages: [...decision.messages, ...notices] }
    })
  }

  function extractMessagesText(messages) {
    try {
      const list = Array.isArray(messages) ? messages : []
      return list
        .filter(m => m?.source?.kind === 'user')
        .flatMap(m => (Array.isArray(m.content) ? m.content : []))
        .filter(b => b?.type === 'text' && typeof b.text === 'string')
        .map(b => b.text)
        .join('\n')
        .trim()
    } catch {
      return ''
    }
  }

  function extractPromptTextFromAgent(agent) {
    try {
      const queued = agent.inbox?.nextTurn?.[0]
      if (!queued) return ''
      return (queued.content || []).filter(b => b?.type === 'text').map(b => b.text).join('\n').trim()
    } catch {
      return ''
    }
  }

  attachHoldListeners()
  attachPreStepGuard()

  // ── RPC bridge for Client dropdowns and modal ──────────────────────────

  const ok = (value) => ({ ok: true, value })
  const fail = (code, message, details = {}) => ({ ok: false, error: { code, message, details } })

  function isValidFrom(from) {
    if (from === null || from === undefined) return true
    if (typeof from !== 'string' || from.length > 200) return false
    if (!from.startsWith('refs/heads/') && !from.startsWith('refs/remotes/')) return false
    return true
  }

  function stageOne(entry) {
    if (!entry || typeof entry !== 'object') return false
    const sessionId = typeof entry.sessionId === 'string' ? entry.sessionId : ''
    if (!sessionId || sessionId.length > 200) return false
    const env = entry.env === 'worktree' ? 'worktree' : (entry.env === 'local' ? 'local' : null)
    if (!env || !isValidFrom(entry.from ?? null)) return false
    return { sessionId, env, from: entry.from ?? null, label: typeof entry.label === 'string' ? entry.label.slice(0, 120) : '' }
  }

  const rpcHandler = async (endpoint, payload, signal) => {
    try {
      switch (endpoint) {
        case 'inspect': {
          const cwd = payload?.cwd
          const refresh = payload?.refresh === true
          const info = await inspectRepo(cwd, { refresh })
          return ok(info)
        }
        case 'stage': {
          const clean = stageOne(payload)
          if (!clean) return fail('worktree-mode/invalid-stage', '无效的暂存参数')
          if (envSessionLocked(clean.sessionId)) return ok({ accepted: false, reason: 'started' })
          if (clean.env === 'local') {
            stageBySession.delete(clean.sessionId)
          } else {
            stageBySession.set(clean.sessionId, { env: clean.env, from: clean.from, label: clean.label })
          }
          return ok({ accepted: true })
        }
        case 'stage-all': {
          const items = Array.isArray(payload?.items) ? payload.items.slice(0, 200) : []
          for (const raw of items) {
            const clean = stageOne(raw)
            if (!clean || envSessionLocked(clean.sessionId)) continue
            if (clean.env === 'local') stageBySession.delete(clean.sessionId)
            else stageBySession.set(clean.sessionId, { env: clean.env, from: clean.from, label: clean.label })
          }
          return ok({ accepted: true })
        }
        case 'poll': {
          const holdViews = []
          for (const h of holds.values()) holdViews.push(holdPublicView(h))
          const drafts = {}
          for (const [sid, d] of restoreDrafts.entries()) drafts[sid] = { ...d }
          const stages = {}
          for (const [sid, s] of stageBySession.entries()) {
            if (s && s.env === 'worktree') stages[sid] = { env: 'worktree', label: s.label || 'HEAD', from: s.from || null }
          }
          return ok({ holds: holdViews, restoreDrafts: drafts, stages })
        }
        case 'ack-draft': {
          const sid = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
          const nonce = Number(payload?.nonce)
          const current = restoreDrafts.get(sid)
          if (current && current.nonce === nonce) restoreDrafts.delete(sid)
          return ok({ cleared: true })
        }
        case 'choose': {
          const sid = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
          const hold = holds.get(sid)
          if (!hold || (hold.phase !== 'choosing-name' && hold.phase !== 'naming') || hold.cancelRequested) {
            return fail('worktree-mode/busy', '当前不在可确认分支名的阶段，请稍候')
          }
          const branch = payload?.branch
          const check = validateBranchName(branch, 'zh')
          if (!check.ok) return fail(`worktree-mode/${check.code}`, check.message)

          // Flip phase synchronously before queueing so a double-click cannot enqueue twice.
          hold.phase = 'creating'
          pushHoldAction(hold, { type: 'choose', branch })
          return ok({ accepted: true })
        }
        case 'regenerate': {
          const sid = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
          const hold = holds.get(sid)
          if (!hold || hold.phase !== 'choosing-name' || hold.cancelRequested) {
            return fail('worktree-mode/busy', '当前不在可重新生成候选的阶段')
          }
          hold.phase = 'naming'
          pushHoldAction(hold, { type: 'regenerate' })
          return ok({ accepted: true })
        }
        case 'cancel-send': {
          const sid = typeof payload?.sessionId === 'string' ? payload.sessionId : ''
          if (!holds.has(sid) && statusBySession.get(sid)?.phase === 'ready') {
            // Worktree committed right before cancel arrived; turn is already starting, do not restore duplicate draft.
            return ok({ accepted: false, alreadyCreated: true, text: '' })
          }
          const hold = holds.get(sid)
          if (!hold) {
            return ok({ accepted: false, text: typeof payload?.fallbackText === 'string' ? payload.fallbackText : '' })
          }
          hold.cancelRequested = true
          restoreDrafts.delete(sid)
          try { hold.createAbort.abort(new Error('user cancelled')) } catch {}
          pushHoldAction(hold, { type: 'cancel' })
          await Promise.race([hold.settled.promise, withTimeoutPromise(35_000)])
          const text = hold.text
          return ok({ text, settled: Boolean(hold.finished) })
        }
        default:
          return fail('worktree-mode/unknown-endpoint', `未知的 RPC 端点：${String(endpoint)}`)
      }
    } catch (error) {
      return fail('worktree-mode/internal', errorMessageOf(error))
    }
  }

  function envSessionLocked(sessionId) {
    // Look up live agent if present without retaining/resuming anything.
    const agent = ctx.get('agents')?.get?.(sessionId)
    const session = agent?.session
    if (!session) return false
    return hasCreatedWorktreeRecord(session) || hasStartedConversation(session)
  }

  ctx.effect(() => {
    const dispose = ctx.connection.rpc.handle(RPC_CHANNEL, rpcHandler)
    return async () => {
      try {
        await dispose()
      } catch {}
    }
  }, 'worktree-mode: RPC channel')

}
