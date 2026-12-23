import type { ReactElement } from 'react'

export function SvgIcon({ paths, size = 14 }: { paths: string[]; size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={true}
      style={{ display: 'block', flex: 'none' }}
    >
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  )
}

export function WorktreeSvg({ size = 14 }: { size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      aria-hidden={true}
      style={{ display: 'block', flex: 'none' }}
    >
      <path d="M4.5 3.8v8.4M4.5 6.8c0-1.3 1-2.3 2.3-2.3h3.7" strokeWidth={1.35} strokeLinecap="round" />
      <circle cx={4.5} cy={3} r={1.5} strokeWidth={1.3} />
      <circle cx={4.5} cy={13} r={1.5} strokeWidth={1.3} />
      <circle cx={11.8} cy={4.5} r={1.5} strokeWidth={1.3} />
      <circle cx={10} cy={11.5} r={1.4} strokeWidth={1.2} opacity={0.75} />
      <path d="M4.5 10c0 1.2 1 2 2.2 2H8" strokeWidth={1.2} strokeLinecap="round" opacity={0.75} />
    </svg>
  )
}

export function IconLocal({ size = 14 }: { size?: number } = {}): ReactElement {
  return <SvgIcon paths={['M2.2 4.2h4l1.3 1.6h6.3v6.4H2.2z']} size={size} />
}

export function IconChevron({ open }: { open: boolean }): ReactElement {
  return <SvgIcon paths={[open ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4']} size={12} />
}

export function IconCheck(): ReactElement {
  return <SvgIcon paths={['M3.2 8.3l3 3 6.6-6.6']} size={14} />
}

export function IconClose(): ReactElement {
  return <SvgIcon paths={['M4 4l8 8M12 4l-8 8']} size={14} />
}

export function WorktreeModeGlyph(): ReactElement {
  return <SvgIcon paths={['M8 2.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2zM3.2 13.2c.6-2.3 2.4-3.5 4.8-3.5s4.2 1.2 4.8 3.5']} size={14} />
}
