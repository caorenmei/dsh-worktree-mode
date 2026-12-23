import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { IconCheck, IconChevron } from '../icons'

export interface DropdownProps {
  label: ReactNode
  icon?: ReactNode
  title?: string
  open: boolean
  onToggle: () => void
  onClose: () => void
  accent?: boolean
  disabled?: boolean
  children: ReactNode
  menuWidth?: number
  ariaLabel?: string
}

export function Dropdown({
  label,
  icon,
  title,
  open,
  onToggle,
  onClose,
  accent,
  disabled,
  children,
  menuWidth = 220,
  ariaLabel,
}: DropdownProps): ReactElement {
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const triggerBtnRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null)

  useEffect(() => {
    if (!open) {
      setPos(null)
      return undefined
    }
    const onPointerDown = (e: PointerEvent): void => {
      const target = e.target
      if (!(target instanceof Node)) return
      if (anchorRef.current && anchorRef.current.contains(target)) return
      if (menuRef.current && menuRef.current.contains(target)) return
      onClose()
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
        queueMicrotask(() => {
          try { triggerBtnRef.current?.focus({ preventScroll: true }) } catch { /* ignore */ }
        })
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, onClose])

  useLayoutEffect(() => {
    if (!open) return undefined
    const place = (): void => {
      const anchor = anchorRef.current
      if (!anchor) return
      const rect = anchor.getBoundingClientRect()
      const menuEl = menuRef.current
      const mw = menuEl ? menuEl.offsetWidth : menuWidth
      const mh = menuEl ? menuEl.offsetHeight : 220
      let left = rect.left
      left = Math.max(8, Math.min(left, window.innerWidth - mw - 8))
      const spaceBelow = window.innerHeight - rect.bottom - 8
      let top = rect.bottom + 4
      let maxHeight = Math.max(140, Math.min(380, spaceBelow))
      if (mh + 8 > spaceBelow && rect.top - 8 > spaceBelow) {
        maxHeight = Math.max(140, Math.min(380, rect.top - 8))
        top = Math.max(8, rect.top - Math.min(mh, maxHeight) - 4)
      } else {
        maxHeight = Math.max(140, Math.min(maxHeight, 380))
      }
      setPos(prev => (prev && prev.top === top && prev.left === left && prev.maxHeight === maxHeight
        ? prev
        : { top, left, maxHeight }))
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, menuWidth])

  const menuStyle: CSSProperties = pos
    ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight, minWidth: menuWidth, visibility: 'visible' }
    : { top: 0, left: 0, minWidth: menuWidth, visibility: 'hidden' }

  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const target = e.target as HTMLElement | null
    if (target && target.tagName === 'INPUT' && e.key === 'ArrowUp') return
    const items = Array.from(menuRef.current
      ? menuRef.current.querySelectorAll<HTMLElement>('button[role="menuitemradio"]:not(:disabled)')
      : [])
    if (!items.length) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    e.preventDefault()
    let nextIdx = 0
    if (e.key === 'ArrowDown') nextIdx = idx === -1 || idx >= items.length - 1 ? 0 : idx + 1
    else nextIdx = idx <= 0 ? items.length - 1 : idx - 1
    const item = items[nextIdx]
    try { item?.focus({ preventScroll: true }) } catch { /* ignore */ }
  }

  const focusMenuItem = (fromEnd: boolean): void => {
    const menuEl = menuRef.current
    if (!menuEl) return
    const input = menuEl.querySelector<HTMLInputElement>('input:not(:disabled)')
    if (!fromEnd && input) {
      try { input.focus({ preventScroll: true }) } catch { /* ignore */ }
      return
    }
    const items = Array.from(menuEl.querySelectorAll<HTMLElement>('button[role="menuitemradio"]:not(:disabled)'))
    const target = fromEnd ? items[items.length - 1] : items[0]
    try { target?.focus({ preventScroll: true }) } catch { /* ignore */ }
  }

  return (
    <span ref={anchorRef} className="wtm-dd-anchor">
      <button
        ref={triggerBtnRef}
        type="button"
        className={'wtm-trigger' + (accent ? ' is-accent' : '')}
        data-open={open ? 'true' : 'false'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel || (typeof label === 'string' ? label : undefined)}
        title={title}
        disabled={Boolean(disabled)}
        onClick={onToggle}
        onKeyDown={(e: ReactKeyboardEvent<HTMLButtonElement>) => {
          if (!open || e.ctrlKey || e.altKey || e.metaKey) return
          if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
            e.preventDefault()
            focusMenuItem(false)
          } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
            e.preventDefault()
            focusMenuItem(true)
          }
        }}
      >
        {icon || null}
        <span className="wtm-trigger-label">{label}</span>
        <span className="wtm-chevron"><IconChevron open={open} /></span>
      </button>
      {open ? createPortal(
        <div ref={menuRef} className="wtm-menu" role="menu" style={menuStyle} onKeyDown={onMenuKeyDown}>
          {children}
        </div>,
        document.body,
      ) : null}
    </span>
  )
}

export interface OptionRowProps {
  selected?: boolean
  disabled?: boolean
  onSelect: () => void
  name: ReactNode
  desc?: ReactNode
  tag?: ReactNode
  icon?: ReactNode
}

export function OptionRow({ selected, disabled, onSelect, name, desc, tag, icon }: OptionRowProps): ReactElement {
  return (
    <button
      type="button"
      className="wtm-option"
      role="menuitemradio"
      aria-checked={Boolean(selected)}
      aria-disabled={disabled ? 'true' : undefined}
      disabled={Boolean(disabled)}
      onClick={() => { if (!disabled) onSelect() }}
    >
      {icon || null}
      <span className="wtm-option-main">
        <span className="wtm-option-name">{name}</span>
        {desc ? <span className="wtm-option-desc">{desc}</span> : null}
      </span>
      {tag ? <span className="wtm-tag">{tag}</span> : null}
      {selected ? <span className="wtm-option-check"><IconCheck /></span> : null}
    </button>
  )
}
