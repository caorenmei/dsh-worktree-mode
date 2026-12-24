/**
 * Host entry of `@caorenmei/dsh-worktree-mode`.
 *
 * - Mounts no new Agent preset. Keeps Standard mode's own roster untouched.
 * - Exposes RPC surface `/worktree-mode` for the browser dropdowns, staged bar and modal.
 * - Holds the first user message in worktree staging inside `agent.runMaintenance` until an
 *   atomic worktree transaction commits, or returns the draft when the user cancels.
 */

import { Config as ConfigSchema, resolveConfig } from './config'
import type { Config as ConfigOptions } from './config'
import { createAtomicCreator } from './host/atomic-worktree'
import { createCandidateGenerator } from './host/candidates'
import { createRepoInspector } from './host/git'
import { createHoldController } from './host/hold'
import { createRpcHandler } from './host/rpc'
import { createWorktreeDeleteController, worktreePathKey, type BaseRecord } from './host/worktree-delete'
import { RPC_CHANNEL } from './shared/protocol'
import type { ConnectionRpcLike, HostContextLike, WorkingDirectoryLike, WorktreesServiceLike } from './host/types'

export const name = 'worktree-mode'
// `connection.rpc.handle` looks up `webServer` via `ctx.get('webServer')` (strict by default),
// which returns undefined until the providing fiber is ACTIVE. Declare `webServer` as a hard
// dependency so cold-start concurrency never mounts RPC before the HTTP listener is ready.
export const inject = ['connection', 'worktrees', 'llm', 'webServer']

export const Config = ConfigSchema
export type Config = ConfigOptions

export function apply(ctx: HostContextLike, rawConfig: ConfigOptions = {}): void {
  const cfg = resolveConfig(rawConfig)
  const lifetime = new AbortController()

  const { inspectRepo, listExistingLocalBranchNames, clearCache } = createRepoInspector()
  const createWorktreeAtomic = createAtomicCreator({
    getWorktrees: () => ctx.get('worktrees') as WorktreesServiceLike | undefined,
    getWorkingDirectory: () => ctx.get('workingDirectory') as WorkingDirectoryLike | undefined,
    lifetimeSignal: lifetime.signal,
    worktreeIncludeEnabled: () => cfg.worktreeInclude,
    logger: ctx.logger,
  })
  const generateCandidates = createCandidateGenerator(ctx, cfg)
  const baseByWorktreePath = new Map<string, BaseRecord>()
  const hold = createHoldController({
    ctx,
    cfg,
    lifetime,
    createWorktreeAtomic,
    generateCandidates,
    listExistingLocalBranchNames,
    onCommitted: (info) => {
      baseByWorktreePath.set(worktreePathKey(info.worktreePath), {
        from: info.from,
        baseLabel: info.baseLabel,
      })
    },
  })
  const worktreeDelete = createWorktreeDeleteController({ ctx, hold, baseByWorktreePath })

  ctx.effect(() => () => {
    lifetime.abort(new Error('worktree-mode disposed'))
    hold.disposePending()
    clearCache()
  }, 'worktree-mode: lifetime and pending holds')

  hold.attach()

  const rpcHandler = createRpcHandler({ cfg, inspectRepo, hold, worktreeDelete })

  ctx.effect(() => {
    const connection = (ctx.connection ?? ctx.get('connection')) as ConnectionRpcLike | undefined
    const dispose = connection?.rpc.handle(RPC_CHANNEL, rpcHandler)
    return async () => {
      try {
        if (dispose) await dispose()
      } catch { /* disposal errors never block teardown */ }
    }
  }, 'worktree-mode: RPC channel')
}
