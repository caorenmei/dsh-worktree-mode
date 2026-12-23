import type { KeyboardEvent as ReactKeyboardEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { IconClose } from '../icons'

interface ModalLayer {
  element: HTMLDivElement | null
  close: () => void
}

const modalStack: ModalLayer[] = []

export interface ModalShellProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  closeAria?: string
  closeDisabled?: boolean
}

export function ModalShell({ title, onClose, children, footer, closeAria, closeDisabled }: ModalShellProps): ReactElement {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const doc = cardRef.current ? cardRef.current.ownerDocument : document
    const layer: ModalLayer = { element: cardRef.current, close: () => closeRef.current() }
    modalStack.push(layer)
    const previousActive = doc.activeElement as HTMLElement | null

    const focusTimer = setTimeout(() => {
      const el = cardRef.current
      if (!el) return
      const auto = el.querySelector<HTMLElement>('[data-modal-autofocus]')
      const focusable = el.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')
      ;(auto || focusable || el).focus({ preventScroll: true })
    }, 0)

    const onKeyDown = (e: KeyboardEvent): void => {
      if (modalStack[modalStack.length - 1] !== layer) return
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (!e.repeat) layer.close()
        return
      }
      if (e.key !== 'Tab') return
      const el = cardRef.current
      if (!el) return
      const items = Array.from(el.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]'))
        .filter(n => !n.closest('[inert], [hidden]'))
      if (!items.length) {
        e.preventDefault()
        el.focus({ preventScroll: true })
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = doc.activeElement
      if (e.shiftKey && (active === first || active === el || !el.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || active === el || !el.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    doc.addEventListener('keydown', onKeyDown, true)
    return () => {
      clearTimeout(focusTimer)
      doc.removeEventListener('keydown', onKeyDown, true)
      const idx = modalStack.indexOf(layer)
      if (idx !== -1) modalStack.splice(idx, 1)
      const activeNow = doc.activeElement
      const focusIsUnclaimed = !activeNow || activeNow === doc.body || activeNow === doc.documentElement
      if (focusIsUnclaimed && previousActive && typeof previousActive.focus === 'function' && previousActive.isConnected) {
        try { previousActive.focus({ preventScroll: true }) } catch { /* ignore */ }
      }
    }
  }, [])

  return createPortal(
    <div className="wtm-modal-root" role="presentation">
      <div
        className="wtm-modal-mask"
        aria-hidden={true}
        onClick={() => { if (!closeDisabled) onClose() }}
      />
      <div
        ref={cardRef}
        className="wtm-modal-card"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="wtm-modal-header">
          <h2 className="wtm-modal-title">{title}</h2>
          <button
            type="button"
            className="wtm-icon-btn"
            aria-label={closeAria || 'Close'}
            disabled={Boolean(closeDisabled)}
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>
        <div className="wtm-modal-body">{children}</div>
        {footer ? <div className="wtm-modal-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  )
}

export type { ReactKeyboardEvent }
