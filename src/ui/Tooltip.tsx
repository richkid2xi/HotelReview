import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

type Placement = { x: number; y: number; side: 'right' | 'left' }

export function Tooltip({ label, enabled = true, children }: { label: string; enabled?: boolean; children: (id?: string) => ReactNode }) {
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [placement, setPlacement] = useState<Placement>()
  const active = enabled ? placement : undefined
  const keep = () => clearTimeout(timer.current)
  const hide = () => { keep(); setPlacement(undefined) }
  const show = () => {
    keep()
    const rect = anchor.current?.getBoundingClientRect()
    if (!rect || !enabled) return
    const gap = 10
    // Open on the side with room. Keep the label inside the viewport vertically.
    const side: Placement['side'] = rect.right + 190 <= window.innerWidth ? 'right' : 'left'
    const x = side === 'right' ? rect.right + gap : rect.left - gap
    const y = Math.min(Math.max(rect.top + rect.height / 2, 44), Math.max(44, window.innerHeight - 44))
    setPlacement({ x, y, side })
  }
  const deferHide = () => {
    keep()
    if (!anchor.current?.contains(document.activeElement)) timer.current = setTimeout(hide, 160)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!active) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') hide() }
    document.addEventListener('keydown', escape)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      document.removeEventListener('keydown', escape)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [active])
  if (!enabled) return children()
  const root = anchor.current?.closest('[data-theme]')
  return <span ref={anchor} className="block min-w-0" onPointerEnter={e => { if (e.pointerType !== 'touch') show() }} onPointerLeave={deferHide} onFocus={show} onBlur={hide} onClick={hide}>
    {children(active ? id : undefined)}
    {active && root && createPortal(<span id={id} role="tooltip" onPointerEnter={keep} onPointerLeave={deferHide} style={{ left: active.x, top: active.y, transform: active.side === 'left' ? 'translate(-100%, -50%)' : 'translateY(-50%)' }} className="fixed z-50 flex max-w-[min(14rem,calc(100vw-72px))] items-center rounded-lg border border-line bg-pop px-3 py-2 text-sm font-medium leading-snug text-fg shadow-xl motion-safe:animate-[popover-in_130ms_ease-out]"><span aria-hidden="true" className={`absolute top-1/2 size-2 -translate-y-1/2 rotate-45 border-line bg-pop ${active.side === 'left' ? '-right-1 border-r border-t' : '-left-1 border-b border-l'}`} /><span className="relative">{label}</span></span>, root)}
  </span>
}
