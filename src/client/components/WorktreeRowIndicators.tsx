import type { ReactElement } from 'react'
import { worktreeBadgeKeyOf } from '../../shared/badge'
import { WorktreeSvg } from '../icons'
import type { RowIndicatorProps, Translator } from '../types'

export function createWorktreeIndicators(deps: { tFallback: Translator }): {
  WorktreeRowIcon: (props: RowIndicatorProps) => ReactElement | null
  WorktreeRowHoverInfo: (props: RowIndicatorProps) => ReactElement | null
} {
  const { tFallback } = deps

  function WorktreeRowIcon(props: RowIndicatorProps): ReactElement | null {
    const t = props.t || tFallback
    const sessionId = props.sessionId ?? ''
    const key = props.useSessions(s => worktreeBadgeKeyOf(s.byId[sessionId]?.projectionValues))
    if (!key) return null
    const nl = key.indexOf('\n')
    const branch = nl === -1 ? key : key.slice(0, nl)
    const path = nl === -1 ? '' : key.slice(nl + 1)
    const tip = `${t('iconTipPrefix')}：${branch}${path ? `\n${path}` : ''}`
    return (
      <span className="wtm-row-icon" title={tip} aria-label={t('iconAria')}>
        <WorktreeSvg size={13} />
      </span>
    )
  }

  function WorktreeRowHoverInfo(props: RowIndicatorProps): ReactElement | null {
    const t = props.t || tFallback
    const sessionId = props.sessionId ?? ''
    const key = props.useSessions(s => worktreeBadgeKeyOf(s.byId[sessionId]?.projectionValues))
    if (!key) return null
    const nl = key.indexOf('\n')
    const branch = nl === -1 ? key : key.slice(0, nl)
    const path = nl === -1 ? '' : key.slice(nl + 1)
    return (
      <div className="wtm-hover-line" title={path || branch}>
        <div className="wtm-hover-main">
          <WorktreeSvg size={12} />
          <span>{`${t('hoverWorktreePrefix')}${branch}`}</span>
        </div>
        {path ? <div className="wtm-hover-path">{path}</div> : null}
      </div>
    )
  }

  return { WorktreeRowIcon, WorktreeRowHoverInfo }
}
