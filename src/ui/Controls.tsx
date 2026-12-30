import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { usePhone } from './mobile'

const glyphs = {
  chevron: 'm6 9 6 6 6-6',
  calendar: 'M8 3v4m8-4v4M4 10h16M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  check: 'm5 12 4 4L19 6',
  left: 'm15 18-6-6 6-6',
  right: 'm9 18 6-6-6-6',
  upload: 'M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4',
}
function Glyph({ name }: { name: keyof typeof glyphs }) {
  return <svg className="shrink-0" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]} /></svg>
}
const triggerStyle = 'inline-flex min-h-9 min-w-0 items-center justify-between gap-2.5 rounded-lg border border-line bg-card px-3 text-left text-[13.5px] text-fg transition-colors duration-200 hover:bg-hover phone:min-h-11 phone:text-sm'
const optionStyle = 'flex min-h-9 items-center justify-between gap-2 rounded-md px-2.5 text-left text-[13.5px] text-fg transition-colors duration-200 hover:bg-hover focus:bg-hover disabled:opacity-50 phone:min-h-11 phone:text-sm'

function Picker({ name, value, calendar, className = '', children }: { name: string; value: string; calendar?: boolean; className?: string; children: (close: () => void) => ReactNode }) {
  const phone = usePhone()
  const id = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => { if (popRef.current?.matches(':popover-open')) popRef.current.hidePopover(); setOpen(false); triggerRef.current?.focus({ preventScroll: true }) }
  useEffect(() => {
    const panel = popRef.current
    if (!panel) return
    const sync = (e: Event) => setOpen((e as ToggleEvent).newState === 'open')
    panel.addEventListener('toggle', sync)
    return () => panel.removeEventListener('toggle', sync)
  }, [])
  useEffect(() => {
    if (!open) return
    const panel = popRef.current
    const outside = (e: Event) => { if (e.target instanceof Node && !panel?.contains(e.target) && !triggerRef.current?.contains(e.target) && panel?.matches(':popover-open')) { panel.hidePopover(); setOpen(false) } }
    const reposition = (e: Event) => {
      if (e.target instanceof Node && panel?.contains(e.target)) return
      panel?.hidePopover()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true) }
  }, [open])
  const toggle = () => {
    const panel = popRef.current
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!panel || !rect) return
    if (panel.matches(':popover-open')) { close(); return }
    const width = Math.min(calendar ? 346 : Math.max(176, rect.width), window.innerWidth - 16)
    const above = rect.bottom + (calendar ? 440 : 275) > window.innerHeight && rect.top > window.innerHeight - rect.bottom
    const available = above ? rect.top - 12 : window.innerHeight - rect.bottom - 12
    if (phone && (available < (calendar ? 290 : 215) || window.innerHeight < 500)) {
      // In short viewports the anchored popover may show only one row.
      Object.assign(panel.style, { width: 'min(346px, calc(100% - var(--safe-left) - var(--safe-right) - 16px))', left: '0', right: '0', top: 'calc(var(--visible-top, 0px) + var(--safe-top) + 8px)', bottom: 'auto', marginInline: 'auto', maxHeight: 'calc(var(--visible-height, 100dvh) - var(--safe-top) - var(--safe-bottom) - 16px)' })
    } else {
      Object.assign(panel.style, { width: `${width}px`, left: `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`, right: 'auto', top: above ? 'auto' : `${rect.bottom + 4}px`, bottom: above ? `${window.innerHeight - rect.top + 4}px` : 'auto', marginInline: '0', maxHeight: `${Math.max(90, available)}px` })
    }
    // The popover invoker option is supported by the browser but not in the project's DOM types yet.
    const show = panel.showPopover as (options?: { source?: HTMLElement }) => void
    show.call(panel, { source: triggerRef.current ?? undefined })
    setOpen(true)
    ;(panel.querySelector<HTMLElement>('[aria-selected="true"]') ?? panel.querySelector<HTMLElement>('button:not([disabled])'))?.focus({ preventScroll: true })
  }
  return <div className={`inline-flex min-w-0 ${className}`}>
    <button type="button" ref={triggerRef} className={`${triggerStyle} w-full`} aria-label={`${name}: ${value}`} aria-expanded={open} aria-controls={id} aria-haspopup={calendar ? 'dialog' : 'listbox'} onClick={toggle} onKeyDown={e => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); toggle() } else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close() } }}><span className="min-w-0 truncate">{value}</span><Glyph name={calendar ? 'calendar' : 'chevron'} /></button>
    <div ref={popRef} id={id} data-mobile-scroll popover="manual" className="fixed inset-auto m-0 max-h-80 overflow-auto overscroll-contain rounded-xl border border-line bg-pop p-1 text-sm text-fg shadow-xl open:animate-[popover-in_180ms_ease-out]" onKeyDown={e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
      const items = [...(popRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])]
      if (!items.length) return
      e.preventDefault()
      const i = items.indexOf(document.activeElement as HTMLButtonElement)
      items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus()
    }}>{children(close)}</div>
  </div>
}

export function Select({ name, value, options, onChange, className, placeholder = 'Choose an answer' }: { name: string; value: string; options: (string | [string, string])[]; onChange: (value: string) => void; className?: string; placeholder?: string }) {
  const items = options.map(option => typeof option === 'string' ? [option, option] : option)
  return <Picker name={name} className={className} value={items.find(([id]) => id === value)?.[1] ?? placeholder}>{close => <div role="listbox" aria-label={name}>{items.map(([id, text]) => <button key={id} type="button" role="option" aria-selected={id === value} className={`${optionStyle} w-full ${id === value ? 'bg-hover font-semibold' : ''}`} onClick={() => { onChange(id); close() }}>{text}{id === value && <Glyph name="check" />}</button>)}</div>}</Picker>
}

const byDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
const dateLabel = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' })
export function DatePicker({ value, onChange }: { value: number; onChange: (days: number) => void }) {
  const now = new Date()
  const [offset, setOffset] = useState(0)
  const month = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const earliest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1 - value)
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  return <Picker name="Date range" calendar value={value === 1 ? 'Today' : [7, 30, 90].includes(value) ? `Last ${value} days` : `${dateLabel.format(start)} to ${dateLabel.format(now)}`}>{close => <div role="dialog" aria-label="Choose date range" className="p-2">
    <div className="flex flex-wrap gap-1 border-b border-line pb-1">{[7, 30, 90].map(days => <button type="button" key={days} aria-pressed={days === value} className={`${optionStyle} ${days === value ? 'bg-hover font-semibold' : ''}`} onClick={() => { onChange(days); close() }}>{days} days</button>)}</div>
    <p className="mt-2 px-1 text-muted">Choose a start date. The range ends today.</p>
    <div className="flex items-center justify-between">
      <button type="button" className={`${optionStyle} min-w-9 justify-center phone:min-w-11`} aria-label="Previous month" disabled={month <= earliest} onClick={() => setOffset(v => v - 1)}><Glyph name="left" /></button>
      <span aria-live="polite" className="text-[13.5px] font-semibold">{new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(month)}</span>
      <button type="button" className={`${optionStyle} min-w-9 justify-center phone:min-w-11`} aria-label="Next month" disabled={offset === 0} onClick={() => setOffset(v => v + 1)}><Glyph name="right" /></button>
    </div>
    <div className="grid grid-cols-7 text-center">{['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(day => <span key={day} className="py-1 text-xs text-muted">{day}</span>)}
      {Array.from({ length: month.getDay() }, (_, i) => <span key={`skip-${i}`} />)}
      {Array.from({ length: count }, (_, i) => {
        const date = new Date(month.getFullYear(), month.getMonth(), i + 1)
        const days = byDay(now) - byDay(date) + 1
        return <button key={i} type="button" disabled={days < 1 || days > 90} aria-label={date.toLocaleDateString('en', { dateStyle: 'full' })} aria-pressed={days === value} className={`min-h-9 rounded-md text-[13.5px] tabular-nums transition-colors duration-200 disabled:opacity-50 phone:min-h-11 ${days === value ? 'bg-fg font-medium text-page' : 'enabled:hover:bg-hover'}`} onClick={() => { onChange(days); close() }}>{i + 1}</button>
      })}
    </div>
  </div>}</Picker>
}

export function Checkbox({ checked, onChange, children, trailing = false, name }: { checked: boolean; onChange: (value: boolean) => void; children: ReactNode; trailing?: boolean; name?: string }) {
  const check = <span className={`grid size-4 shrink-0 place-items-center rounded border transition-colors duration-200 ${checked ? 'border-fg bg-fg text-page' : 'border-muted'}`}>{checked && <Glyph name="check" />}</span>
  return <button type="button" role="checkbox" aria-label={name} aria-checked={checked} onClick={() => onChange(!checked)} className={`flex min-h-9 items-center gap-2.5 rounded-md px-2 text-left text-[13.5px] transition-colors duration-200 hover:bg-hover phone:min-h-11 phone:text-sm ${trailing ? 'w-full justify-between' : ''}`}>{trailing ? <>{children}{check}</> : <>{check}{children}</>}</button>
}

export function FilePicker({ accept, onChange, hasFile }: { accept: string; onChange: (file: File) => void; hasFile: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <input ref={input} type="file" hidden accept={accept} onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) onChange(file) }} />
    <button type="button" className={triggerStyle} onClick={() => input.current?.click()}><Glyph name="upload" />{hasFile ? 'Replace hotel logo' : 'Choose hotel logo'}</button>
    <span className="text-muted">PNG, JPEG or WebP · up to 2 MB</span>
  </div>
}
