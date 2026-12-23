import type { ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RpcCaller, StageEnv } from '../../shared/protocol'
import type { InspectResult } from '../../shared/protocol'
import { IconLocal, WorktreeModeGlyph, WorktreeSvg } from '../icons'
import { readLocalState, writeLocalState } from '../storage'
import type {
  AgentPresetOption,
  ClientEffectContextLike,
  HeroSeatProps,
  StorageLike,
  Translator,
} from '../types'
import { Dropdown, OptionRow } from './Dropdown'
import { CSS_TEXT } from '../styles'

export interface SeatDeps {
  ctx: ClientEffectContextLike
  tFallback: Translator
  tPreset: Translator
  rpc: RpcCaller
  restoreDraftToComposer: (sessionId: string, text: string) => Promise<boolean>
  getDraftBackup: (sessionId: string) => string | null
  getStorage: () => StorageLike | undefined
}

interface RosterOption {
  id: string
  name?: string
  description?: string
}

interface RosterState {
  options: RosterOption[]
  fallback: string
}

const BUILT_IN_KEYS: Record<string, [string, string]> = {
  standard: ['presetStandardName', 'presetStandardDescription'],
  chat: ['presetChatName', 'presetChatDescription'],
  ptc: ['presetPtcName', 'presetPtcDescription'],
  minimal: ['presetMinimalName', 'presetMinimalDescription'],
  cordis: ['presetCordisName', 'presetCordisDescription'],
}

export function createStandardWorktreeSeat(deps: SeatDeps): (props: HeroSeatProps) => ReactElement {
  const { ctx, rpc, tFallback, tPreset } = deps
  const stagedPreset: { id: string | undefined } = { id: undefined }

  function presetText(option: { id: string; name?: string; description?: string }): { name: string; description: string } {
    if (option && option.name === undefined && BUILT_IN_KEYS[option.id]) {
      const pair = BUILT_IN_KEYS[option.id]
      if (pair) return { name: tPreset(pair[0]), description: tPreset(pair[1]) }
    }
    return {
      name: (option && (option.name || option.id)) || '',
      description: option && option.description ? option.description : tPreset('noDescription'),
    }
  }

  return function StandardWorktreeSeat(props: HeroSeatProps): ReactElement {
    const t = props.t || tFallback
    const sessionId = props.sessionId
    const useProj = props.useProjection
    const liveCwdProj = typeof useProj === 'function'
      ? useProj<string | null>('workingDirectory', v => (typeof v === 'string' ? v : null))
      : null
    const projPreset = typeof useProj === 'function'
      ? useProj<string | null>('agentPreset', v => (typeof v === 'string' ? v : null))
      : null

    const summaryPreset = props.useSessions<string | null>((s) => {
      if (!sessionId) return null
      const v = s.byId[sessionId]?.projectionValues
      return v && typeof v.agentPreset === 'string' ? v.agentPreset : null
    })
    const summaryBlank = props.useSessions<boolean | null>((s) => {
      if (!sessionId) return null
      const row = s.byId[sessionId]
      if (!row) return null
      // Prefer turn/start-derived sessionListMetadata.blank over optimistic list-row blank.
      const meta = row.projectionValues?.sessionListMetadata as { blank?: unknown } | undefined
      const metaBlank = meta && typeof meta.blank === 'boolean' ? meta.blank : null
      if (typeof metaBlank === 'boolean') return metaBlank
      return Boolean(row.blank)
    })
    const fallbackCwd = props.useSessions<string | null>(s => (sessionId && typeof s.byId[sessionId]?.cwd === 'string' ? s.byId[sessionId].cwd ?? null : null))
    const cwd = liveCwdProj || fallbackCwd || null

    const [roster, setRoster] = useState<RosterState>({ options: [], fallback: 'standard' })
    const [optimisticPreset, setOptimisticPreset] = useState<string | null>(null)
    const [seatError, setSeatError] = useState<string | null>(null)
    const [modeMenuOpen, setModeMenuOpen] = useState(false)
    const [envMenuOpen, setEnvMenuOpen] = useState(false)
    const [branchMenuOpen, setBranchMenuOpen] = useState(false)
    const [developerTools, setDeveloperTools] = useState(true)
    const [gitInfo, setGitInfo] = useState<InspectResult | null>(null)

    const initialLocal = readLocalState(deps.getStorage(), sessionId)
    const [env, setEnv] = useState<StageEnv>(initialLocal.env)
    const [baseFrom, setBaseFrom] = useState<string | null>(initialLocal.hasSaved ? initialLocal.from : null)
    const [baseLabel, setBaseLabel] = useState<string>(initialLocal.label || '')
    const [branchQuery, setBranchQuery] = useState('')
    const [branchMenuLoading, setBranchMenuLoading] = useState(false)

    // Reset per-session staged selection when switching to a different session id.
    const lastSidRef = useRef<string | undefined>(sessionId)
    useEffect(() => {
      if (lastSidRef.current === sessionId) return
      lastSidRef.current = sessionId
      const st = readLocalState(deps.getStorage(), sessionId)
      setEnv(st.env)
      setBaseFrom(st.hasSaved ? st.from : null)
      setBaseLabel(st.label || '')
      setOptimisticPreset(null)
      setSeatError(null)
      setEnvMenuOpen(false)
      setBranchMenuOpen(false)
      setBranchQuery('')
    }, [sessionId])

    const loadRoster = useCallback(async (): Promise<void> => {
      try {
        const res = await ctx.remote?.agentPresets?.list()
        if (res && res.ok && res.value && Array.isArray(res.value.presets)) {
          const all = res.value.presets
          const healthy = all.filter(p => p && p.broken === undefined)
          const fb = (all.find(p => p.isDefault) || healthy.find(p => p.id === 'standard') || healthy[0])?.id || 'standard'
          setRoster({
            options: healthy.map((p: AgentPresetOption) => ({ id: p.id, name: p.name, description: p.description })),
            fallback: fb,
          })
        }
      } catch { /* keep previous roster */ }
    }, [])

    useEffect(() => { void loadRoster() }, [loadRoster])

    // Developer tools gate (hide ptc/minimal when developer tools are off, matching stock).
    useEffect(() => {
      const cf = ctx.get('configForms') as { developerTools?: { enabled?: { getSnapshot?: () => unknown; subscribe?: (fn: () => void) => () => void } } } | undefined
      const dt = cf?.developerTools?.enabled
      if (!dt || !dt.getSnapshot) return undefined
      const read = (): void => {
        const snap = typeof dt.getSnapshot === 'function' ? dt.getSnapshot() : true
        setDeveloperTools(Boolean(snap))
      }
      read()
      if (typeof dt.subscribe === 'function') return dt.subscribe(read)
      return undefined
    }, [])

    // Inspect current directory for git repository & branches.
    useEffect(() => {
      let cancelled = false
      if (!cwd) {
        setGitInfo(null)
        return undefined
      }
      setBranchMenuLoading(true)
      rpc('inspect', { cwd }).then((res) => {
        if (cancelled) return
        setBranchMenuLoading(false)
        if (res && res.ok && res.value) setGitInfo(res.value as InspectResult)
        else setGitInfo({ isGit: false })
      }).catch(() => {
        if (!cancelled) {
          setBranchMenuLoading(false)
          setGitInfo({ isGit: false })
        }
      })
      return () => { cancelled = true }
    }, [cwd])

    // Re-apply any pending localStorage draft backup for this session.
    useEffect(() => {
      if (!sessionId) return
      const backup = deps.getDraftBackup(sessionId)
      if (backup) void deps.restoreDraftToComposer(sessionId, backup).catch(() => {})
    }, [sessionId])

    // Auto switch env back to local if workspace is not a git repository.
    const isGitRepo = Boolean(gitInfo && gitInfo.isGit)
    useEffect(() => {
      if (gitInfo && !gitInfo.isGit && env === 'worktree') setEnv('local')
    }, [gitInfo, env])

    // Leave worktree staging as soon as mode is not Standard or session is no longer blank.
    const isStandardModeEarly = (optimisticPreset || summaryPreset || projPreset || stagedPreset.id || roster.fallback || 'standard') === 'standard'
    useEffect(() => {
      if ((!isStandardModeEarly || summaryBlank === false) && env === 'worktree') setEnv('local')
    }, [isStandardModeEarly, summaryBlank, env])

    // Persist & stage env/base branch to Host per session.
    const baseFromEffective = baseFrom
    useEffect(() => {
      if (!sessionId) return undefined
      const label = baseFromEffective
        ? (baseLabel || baseFromEffective.replace(/^refs\/(heads|remotes)\//, ''))
        : (gitInfo && gitInfo.headLabel ? gitInfo.headLabel : 'HEAD')
      writeLocalState(deps.getStorage(), sessionId, { env, from: baseFromEffective, label })
      const timer = setTimeout(() => {
        rpc('stage', {
          sessionId,
          env,
          from: env === 'worktree' ? baseFromEffective : null,
          label: env === 'worktree' ? label : '',
        }).catch(() => {})
      }, 30)
      return () => clearTimeout(timer)
    }, [sessionId, env, baseFromEffective, baseLabel, gitInfo])

    // Commit preset selection to a blank session (stock `agentPresets.select` Remote).
    const commitToSession = useCallback(async (targetSessionId: string, presetId: string): Promise<boolean> => {
      const res = await ctx.remote?.agentPresets?.select(targetSessionId, presetId)
      if (!res || !res.ok) {
        const msg = res && res.error ? (res.error.message || String(res.error.code)) : 'unknown'
        setOptimisticPreset(null)
        setSeatError(t('switchRefused', { reason: msg }))
        return false
      }
      return true
    }, [t])

    // Apply staged preset when a blank session becomes available (cold start without sessionId).
    useEffect(() => {
      if (sessionId && summaryBlank !== false && stagedPreset.id) {
        const wanted = stagedPreset.id
        stagedPreset.id = undefined
        void commitToSession(sessionId, wanted)
      }
    }, [sessionId, summaryBlank, commitToSession, optimisticPreset])

    const selectPreset = async (id: string): Promise<void> => {
      setModeMenuOpen(false)
      setOptimisticPreset(id)
      setSeatError(null)
      let targetId: string | undefined = sessionId
      if (!targetId) {
        try {
          const byId = ctx.sessions?.list?.getSnapshot().byId || {}
          const found = Object.values(byId).find(s => s.blank && (s.retainedBy && (s.retainedBy.mainView || 0) > 0))
          targetId = found ? found.id : undefined
        } catch { /* ignore lookup errors */ }
      }
      if (targetId && summaryBlank !== false) {
        await commitToSession(targetId, id)
      } else {
        stagedPreset.id = id
      }
    }

    // Clear refusal bubble after 6s.
    useEffect(() => {
      if (!seatError) return undefined
      const timer = setTimeout(() => setSeatError(null), 6000)
      return () => clearTimeout(timer)
    }, [seatError])

    const shownPreset = optimisticPreset || summaryPreset || projPreset || stagedPreset.id || roster.fallback || 'standard'
    const isStandardMode = shownPreset === 'standard'
    const isBlankSession = summaryBlank === null ? Boolean(sessionId) : Boolean(summaryBlank)

    const chosenOption: RosterOption = roster.options.find(o => o.id === shownPreset) ?? { id: shownPreset }
    const chosenLabel = presetText(chosenOption).name || shownPreset
    const optionsShown = roster.options.filter(o => developerTools || (o.id !== 'ptc' && o.id !== 'minimal'))

    const groupNodes: ReactNode[] = []

    // Mode dropdown (rendered always so chip position never jumps; null only if roster failed to load).
    if (roster.options.length > 0) {
      groupNodes.push(
        <Dropdown
          key="mode"
          label={chosenLabel}
          title={seatError || t('seatHint')}
          open={modeMenuOpen}
          onToggle={() => setModeMenuOpen(v => !v)}
          onClose={() => setModeMenuOpen(false)}
          menuWidth={280}
          icon={<span className="wtm-seat-icon" aria-hidden={true}><WorktreeModeGlyph /></span>}
        >
          {optionsShown.map(o => {
            const tx = presetText(o)
            return (
              <OptionRow
                key={o.id}
                selected={o.id === shownPreset}
                name={tx.name}
                desc={tx.description}
                onSelect={() => { void selectPreset(o.id) }}
              />
            )
          })}
        </Dropdown>,
      )
    }

    if (isStandardMode && isBlankSession) {
      const envLabel = env === 'worktree' ? t('worktreeLabel') : t('localLabel')
      groupNodes.push(
        <Dropdown
          key="env"
          label={envLabel}
          title={t('envMenuHint')}
          open={envMenuOpen}
          onToggle={() => setEnvMenuOpen(v => !v)}
          onClose={() => setEnvMenuOpen(false)}
          accent={env === 'worktree'}
          menuWidth={236}
          icon={env === 'worktree' ? <WorktreeSvg size={14} /> : <IconLocal />}
        >
          <div className="wtm-menu-head">{t('envMenuHint')}</div>
          <OptionRow
            selected={env === 'local'}
            name={t('localLabel')}
            desc={t('localDesc')}
            icon={<IconLocal />}
            onSelect={() => {
              setEnv('local')
              setEnvMenuOpen(false)
              if (sessionId) rpc('stage', { sessionId, env: 'local', from: null, label: '' }).catch(() => {})
            }}
          />
          <OptionRow
            selected={env === 'worktree'}
            disabled={!gitInfo || !isGitRepo}
            name={t('worktreeLabel')}
            desc={gitInfo ? (isGitRepo ? t('worktreeDesc') : t('nonGitDesc')) : t('checkingGitDesc')}
            icon={<WorktreeSvg size={14} />}
            onSelect={() => {
              setEnv('worktree')
              setEnvMenuOpen(false)
              if (sessionId) {
                const label = baseLabel || gitInfo?.headLabel || 'HEAD'
                void rpc('stage', { sessionId, env: 'worktree', from: baseFrom, label })
              }
            }}
          />
        </Dropdown>,
      )

      if (gitInfo) {
        const displayBaseLabel = baseFrom
          ? (baseLabel || baseFrom.replace(/^refs\/(heads|remotes)\//, ''))
          : (gitInfo.headLabel || 'HEAD')
        const queryLower = branchQuery.trim().toLowerCase()
        const matches = (name: string): boolean => !queryLower || String(name).toLowerCase().includes(queryLower)

        const listContent: ReactNode[] = []
        const headLabelText = `${gitInfo.headLabel || 'HEAD'} (HEAD)`
        if (matches(headLabelText) || matches('HEAD')) {
          listContent.push(
            <OptionRow
              key="__head__"
              selected={baseFrom === null}
              name={headLabelText}
              tag={t('currentTag')}
              onSelect={() => {
                setBaseFrom(null)
                setBaseLabel(gitInfo.headLabel || 'HEAD')
                setBranchMenuOpen(false)
                if (sessionId && env === 'worktree') {
                  void rpc('stage', { sessionId, env: 'worktree', from: null, label: gitInfo.headLabel || 'HEAD' })
                }
              }}
            />,
          )
        }

        const defaults = Array.isArray(gitInfo.defaults) ? gitInfo.defaults.filter(d => matches(d.name)) : []
        if (defaults.length > 0) {
          listContent.push(<div key="lg1" className="wtm-group-label">{t('remoteDefaultGroup')}</div>)
        }
        for (const d of defaults) {
          listContent.push(
            <OptionRow
              key={'def:' + d.ref}
              selected={baseFrom === d.ref}
              name={d.name}
              onSelect={() => {
                setBaseFrom(d.ref)
                setBaseLabel(d.name)
                setBranchMenuOpen(false)
                if (sessionId && env === 'worktree') void rpc('stage', { sessionId, env: 'worktree', from: d.ref, label: d.name })
              }}
            />,
          )
        }

        const localBranches = (Array.isArray(gitInfo.local) ? gitInfo.local : []).filter(b => matches(b.name))
        if (localBranches.length > 0) {
          listContent.push(<div key="lg2" className="wtm-group-label">{t('localGroup')}</div>)
        }
        for (const b of localBranches) {
          listContent.push(
            <OptionRow
              key={b.ref}
              selected={baseFrom === b.ref}
              name={b.name}
              onSelect={() => {
                setBaseFrom(b.ref)
                setBaseLabel(b.name)
                setBranchMenuOpen(false)
                if (sessionId && env === 'worktree') void rpc('stage', { sessionId, env: 'worktree', from: b.ref, label: b.name })
              }}
            />,
          )
        }

        for (const group of (Array.isArray(gitInfo.remotes) ? gitInfo.remotes : [])) {
          const rows = group.branches.filter(b => matches(b.name))
          if (!rows.length) continue
          listContent.push(<div key={'rg-label:' + group.name} className="wtm-group-label">{group.name}</div>)
          for (const b of rows) {
            listContent.push(
              <OptionRow
                key={b.ref}
                selected={baseFrom === b.ref}
                name={b.name}
                onSelect={() => {
                  setBaseFrom(b.ref)
                  setBaseLabel(b.name)
                  setBranchMenuOpen(false)
                  if (sessionId && env === 'worktree') void rpc('stage', { sessionId, env: 'worktree', from: b.ref, label: b.name })
                }}
              />,
            )
          }
        }

        groupNodes.push(
          <Dropdown
            key="branch"
            label={t('baseTriggerPrefix') + displayBaseLabel}
            title={env === 'local' ? t('baseInLocalTip') : t('baseTip')}
            open={branchMenuOpen}
            onToggle={() => {
              setBranchQuery('')
              setBranchMenuOpen(v => !v)
            }}
            onClose={() => setBranchMenuOpen(false)}
            accent={env === 'worktree'}
            menuWidth={270}
            icon={<WorktreeSvg size={14} />}
          >
            <div className="wtm-menu-head">{t('baseMenuHint')}</div>
            <div className="wtm-search-wrap">
              <input
                className="wtm-search"
                type="text"
                autoFocus={true}
                value={branchQuery}
                placeholder={t('branchSearchPlaceholder')}
                onChange={e => setBranchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    setBranchMenuOpen(false)
                  }
                }}
              />
            </div>
            <div className="wtm-menu-scroll" style={{ maxHeight: '260px' }}>
              {listContent.length === 0
                ? <div className="wtm-menu-status">{branchMenuLoading ? t('checkingGitDesc') : t('branchEmpty')}</div>
                : listContent}
            </div>
            <div className="wtm-menu-foot">{t('baseFooterNote')}</div>
          </Dropdown>,
        )
      }
    }

    return (
      <span className="wtm-seat-group">
        <style>{CSS_TEXT}</style>
        {groupNodes}
        {seatError ? <div className="wtm-inline-error" role="alert">{seatError}</div> : null}
      </span>
    )
  }
}
