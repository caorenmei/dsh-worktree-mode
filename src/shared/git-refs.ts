import type { BranchRefItem, DefaultRefItem, RemoteRefGroup } from './protocol'

export interface ParsedGitRefs {
  local: BranchRefItem[]
  remotes: RemoteRefGroup[]
  defaults: DefaultRefItem[]
}

/**
 * Parse `git for-each-ref --format=%(refname)%00%(symref) refs/heads/ refs/remotes/`.
 * Symref entries (such as refs/remotes/origin/HEAD) become defaults, not branch rows.
 * Remote group order preserves `git remote` order; prefix matching uses longest-first.
 */
export function parseGitRefs(stdout: string, remoteNames: readonly string[] = []): ParsedGitRefs {
  const remotesOriginal = [...remoteNames].filter(Boolean)
  const remotesByLength = [...remotesOriginal].sort((a, b) => b.length - a.length)
  const local: BranchRefItem[] = []
  const defaults: DefaultRefItem[] = []
  const byRemote = new Map<string, BranchRefItem[]>()
  const defaultSeen = new Set<string>()

  const matchRemote = (ref: string): { name: string; shortBranch: string } => {
    const body = ref.slice('refs/remotes/'.length)
    for (const name of remotesByLength) {
      if (body.startsWith(name + '/')) return { name, shortBranch: body.slice(name.length + 1) }
    }
    const slash = body.indexOf('/')
    if (slash > 0) return { name: body.slice(0, slash), shortBranch: body.slice(slash + 1) }
    return { name: '', shortBranch: body }
  }

  for (const line of String(stdout ?? '').split(/\r?\n/u)) {
    if (!line) continue
    const [ref = '', symref = ''] = line.split('\u0000')
    if (!ref) continue
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice('refs/heads/'.length)
      if (name) local.push({ ref, name })
      continue
    }
    if (ref.startsWith('refs/remotes/')) {
      const { name: remote, shortBranch } = matchRemote(ref)
      if (symref.startsWith('refs/remotes/')) {
        const targetBody = symref.slice('refs/remotes/'.length)
        if (!defaultSeen.has(symref) && remote) {
          defaultSeen.add(symref)
          defaults.push({ ref: symref, name: targetBody, remote })
        }
        continue
      }
      if (!remote || !shortBranch) continue
      const list = byRemote.get(remote)
      const item = { ref, name: ref.slice('refs/remotes/'.length) }
      if (list) list.push(item)
      else byRemote.set(remote, [item])
    }
  }

  const orderedRemoteNames: string[] = []
  for (const r of remotesOriginal) {
    if (byRemote.has(r) && !orderedRemoteNames.includes(r)) orderedRemoteNames.push(r)
  }
  for (const r of byRemote.keys()) {
    if (!orderedRemoteNames.includes(r)) orderedRemoteNames.push(r)
  }

  const remotes: RemoteRefGroup[] = orderedRemoteNames.map(name => ({ name, branches: byRemote.get(name) ?? [] }))
  return { local, remotes, defaults }
}
