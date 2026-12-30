import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { card, control } from './tokens'
import { Icon } from './Icon'
import type { IconName } from './Icon'
import { defaultZoneNames as zones } from '../../shared/models'
import { phoneQuery, usePhone } from './mobile'
export { Checkbox, DatePicker, FilePicker, Select } from './Controls'

export const field = 'min-h-9 min-w-0 rounded-lg border border-line bg-card px-3 text-[13.5px] text-fg placeholder:text-muted hover:border-chart/45 phone:min-h-11 phone:text-sm'
export const label = 'grid min-w-0 gap-1.5 text-xs font-medium text-muted'
export const section = `${card} p-5`
export const toolbar = 'mb-4 flex flex-wrap items-center gap-2.5 phone:mb-3!'

export function Button({ children, icon, primary, onClick, disabled, type = 'button', title, form }: { children?: ReactNode; icon?: IconName; primary?: boolean; onClick?: () => void; disabled?: boolean; type?: 'button' | 'submit'; title?: string; form?: string }) {
  return <button type={type} form={form} aria-label={title} title={title} disabled={disabled} onClick={onClick} className={`inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-[13.5px] font-medium disabled:cursor-not-allowed disabled:opacity-55 phone:min-h-11 phone:min-w-11 phone:text-sm ${primary ? 'bg-accent font-semibold text-accent-ink shadow-sm hover:brightness-95 hover:shadow-md' : 'border border-line bg-card text-fg shadow-sm hover:bg-hover'}`}>{icon && <Icon name={icon} size={15} />}{children}</button>
}
export const zoneOptions = ['All zones', ...zones]
export function Segments({ items, active, onChange, name, counts }: { items: string[]; active: string; onChange: (value: string) => void; name: string; counts?: Record<string, number> }) {
  return <div role="group" aria-label={name} className="flex flex-wrap gap-x-2 border-b border-line px-3 sm:gap-x-4 sm:px-5 phone:hide-scrollbar phone:flex-nowrap phone:overflow-x-auto phone:overscroll-x-contain">{items.map(item => <button key={item} type="button" aria-pressed={active === item} onClick={() => onChange(item)} className={`inline-flex min-h-10 items-center gap-1.5 rounded-t-md border-b-2 px-2 text-[13.5px] whitespace-nowrap hover:bg-hover phone:min-h-11 phone:min-w-11 phone:shrink-0 phone:justify-center phone:px-2.5 ${active === item ? 'border-fg font-medium text-fg' : 'border-transparent text-muted'}`}>{item}{counts && <span className="rounded bg-pop px-1.5 py-0.5 text-[11px] tabular-nums">{counts[item] ?? 0}</span>}</button>)}</div>
}
export function Badge({ children, urgent, tone = 'neutral' }: { children: ReactNode; urgent?: boolean; tone?: 'neutral' | 'good' | 'urgent' }) {
  return <span className={`inline-flex w-fit max-w-full items-center rounded-md px-2 py-0.5 text-[11.5px] font-medium leading-4 ${urgent || tone === 'urgent' ? 'bg-urgent/12 text-urgent' : tone === 'good' ? 'bg-good/12 text-good' : 'bg-hover text-muted'}`}>{children}</span>
}
export function Avatar({ name, large }: { name: string; large?: boolean }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  const tones = ['bg-accent-soft text-accent', 'bg-good/15 text-good', 'bg-pop text-fg', 'bg-chart/18 text-fg']
  const tone = tones[Array.from(name).reduce((sum, c) => sum + c.charCodeAt(0), 0) % tones.length]
  return <span aria-hidden="true" className={`inline-grid shrink-0 place-items-center rounded-[35%] border border-line/80 font-semibold ${tone} ${large ? 'size-11 text-base' : 'size-8 text-xs'}`}>{initials || '?'}</span>
}
export function Empty({ children, icon = 'inbox', action }: { children: ReactNode; icon?: IconName; action?: ReactNode }) {
  return <div className="grid place-items-center gap-2.5 px-5 py-10 text-center" role="status">
    <span className="grid size-10 place-items-center rounded-xl bg-accent-soft/70 text-accent"><Icon name={icon} size={18} /></span>
    <p className="max-w-sm text-[13.5px] text-muted">{children}</p>
    {action}
  </div>
}
type Rows = { id: string | number; cells: ReactNode[]; mobile?: ReactNode }
export function DataList({ columns, widths, rows, select, active, empty = 'No results.' }: { columns: string[]; widths: string; rows: Rows[]; select?: (id: Rows['id']) => void; active?: Rows['id']; empty?: string }) {
  return rows.length ? <>
    <div className="hidden @min-[640px]/list:block phone:hidden!" role="table" aria-label={columns[0] === 'Guest' ? 'Reviews' : undefined}>
      <div role="row" className="grid items-center gap-3 border-b border-line px-5 py-2.5 text-xs font-medium text-muted" style={{ gridTemplateColumns: widths }}>{columns.map(name => <span key={name} role="columnheader" className="min-w-0">{name}</span>)}</div>
      {rows.map(row => <div role="row" key={row.id} style={{ gridTemplateColumns: widths }} onClick={select ? () => select(row.id) : undefined} className={`grid min-h-[52px] items-center gap-3 border-b border-line/80 px-5 py-1.5 text-[13.5px] transition-colors duration-200 last:border-b-0 motion-safe:animate-[workspace-enter_220ms_ease-out] ${active === row.id ? 'bg-accent-soft/50 ring-1 ring-inset ring-accent/25' : 'hover:bg-hover/70'} ${select ? 'cursor-pointer hover:bg-hover focus-within:bg-hover' : ''}`}>
        {row.cells.map((cell, i) => <div role="cell" key={i} className="min-w-0 break-words">{i === 0 && select ? <button type="button" onClick={e => { e.stopPropagation(); select(row.id) }} aria-pressed={active === row.id} className="min-h-9 max-w-full text-left font-medium hover:underline">{cell}</button> : cell}</div>)}
      </div>)}
    </div>
    <div className="@min-[640px]/list:hidden phone:block!">{rows.map(row => {
      const content = row.mobile ?? <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><strong className="font-medium">{row.cells[0]}</strong>{row.cells.slice(1).map((cell, i) => <span className="min-w-0 break-words text-muted" key={i}>{cell}</span>)}</span>
      return select ? <button type="button" key={row.id} aria-pressed={active === row.id} onClick={() => select(row.id)} className={`block min-h-14 w-full border-b border-line px-4 py-3 text-left hover:bg-hover ${active === row.id ? 'bg-accent-soft/50 ring-1 ring-inset ring-accent/25' : 'hover:bg-hover/70'}`}>{content}</button> : <div key={row.id} className="border-b border-line px-4 py-3">{content}</div>
    })}</div>
  </> : <Empty>{empty}</Empty>
}
export function DetailLayout({ children, detail }: { children: ReactNode; detail?: ReactNode }) {
  return <div className="min-w-0">{children}{detail}</div>
}
export function Panel({ title, close, children, footer, customFooter, eyebrow = 'Workspace', icon = 'questions', sheet = false }: { title: string; close: () => void; children: ReactNode; footer?: ReactNode; customFooter?: boolean; eyebrow?: string; icon?: IconName; sheet?: boolean }) {
  const panel = useRef<HTMLDialogElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const bounds = useRef<HTMLDivElement>(null)
  const [closing, setClosing] = useState(false)
  const titleId = useId()
  const dismiss = () => {
    if (closing) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { close(); return }
    setClosing(true)
    timer.current = setTimeout(close, window.matchMedia(phoneQuery).matches ? 220 : 180)
  }
  useLayoutEffect(() => {
    const dialog = panel.current
    const workspace = dialog?.closest('[data-workspace]')
    if (!dialog) return
    const fit = () => {
      if (window.matchMedia(phoneQuery).matches) {
        Object.assign(dialog.style, { left: '0', top: 'var(--visible-top, 0px)', width: '100%', height: 'var(--visible-height, 100dvh)' })
        return
      }
      const rect = workspace?.getBoundingClientRect()
      Object.assign(dialog.style, { left: `${rect?.left ?? 0}px`, top: `${rect?.top ?? 0}px`, width: `${rect?.width ?? innerWidth}px`, height: `${rect?.height ?? innerHeight}px` })
    }
    const observer = new ResizeObserver(fit)
    if (workspace) observer.observe(workspace)
    window.addEventListener('resize', fit)
    fit()
    dialog.showModal()
    return () => { clearTimeout(timer.current); observer.disconnect(); window.removeEventListener('resize', fit); dialog.close() }
  }, [])
  return <dialog ref={panel} data-panel aria-labelledby={titleId} onCancel={e => { e.preventDefault(); dismiss() }} className="fixed inset-auto m-0 max-h-none max-w-none overflow-hidden bg-transparent text-fg backdrop:bg-transparent">
    <div ref={bounds} className={`relative flex size-full justify-end p-2 sm:p-3 phone:p-0! ${sheet ? 'phone:items-end' : ''}`}>
      <div aria-hidden="true" onClick={dismiss} className={`absolute inset-0 bg-black/25 ${closing ? 'animate-[backdrop-in_180ms_reverse_forwards]' : 'animate-[backdrop-in_200ms_ease-out]'}`} />
      <div className={`relative flex h-full min-h-0 w-full max-w-[470px] flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-2xl phone:max-w-none ${sheet ? `phone:h-auto phone:max-h-[calc(100%-var(--safe-top)-12px)] phone:rounded-b-none ${closing ? 'phone:animate-[sheet-in_220ms_ease-in_reverse_forwards]!' : 'phone:animate-[sheet-in_240ms_ease-out]!'}` : 'phone:rounded-none phone:border-0'} ${closing ? 'animate-[drawer-out_180ms_ease-in_forwards] phone:animate-[drawer-out_220ms_ease-in_forwards]' : 'animate-[drawer-in_200ms_ease-out] phone:animate-[drawer-in_240ms_ease-out]'}`}>
        <header className={`flex shrink-0 items-center gap-3 border-b border-line bg-pop px-5 py-3.5 phone:pr-[calc(16px+var(--safe-right))]! phone:pl-[calc(16px+var(--safe-left))]! ${sheet ? '' : 'phone:pt-[calc(8px+var(--safe-top))]'}`}><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent phone:hidden"><Icon name={icon} size={17} /></span><div className="min-w-0 flex-1"><p className="text-xs font-medium text-muted">{eyebrow}</p><h2 id={titleId} className="truncate text-base leading-tight font-semibold tracking-tight phone:line-clamp-2 phone:wrap-anywhere phone:whitespace-normal" title={title}>{title}</h2></div><button type="button" aria-label={sheet ? 'Close filters' : 'Close drawer'} className={`${control} w-9 shrink-0 text-muted`} onClick={dismiss}><Icon name="close" size={18} /></button></header>
        <div data-mobile-scroll className="min-h-0 flex-1 overflow-y-auto overscroll-contain"><div className="flex min-w-0 flex-col gap-4 p-5 phone:gap-3 phone:pr-[calc(16px+var(--safe-right))]! phone:pl-[calc(16px+var(--safe-left))]!">{children}</div></div>
        <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line bg-pop px-5 py-3 phone:pr-[calc(16px+var(--safe-right))]! phone:pb-[calc(12px+var(--safe-bottom))] phone:pl-[calc(16px+var(--safe-left))]!">{!customFooter && <Button onClick={dismiss}>{footer ? 'Close' : 'Done'}</Button>}{footer}</footer>
      </div>
    </div>
  </dialog>
}
export function ResponsiveFilters({ children, name, onReset }: { children: ReactNode; name: string; onReset?: () => void }) {
  const phone = usePhone()
  const [open, setOpen] = useState(false)
  return !phone ? children : <>
    <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={`${control} border border-line bg-card px-3 font-semibold`}>Filters<span className="sr-only">: {name}</span></button>
    {open && <Panel sheet eyebrow={name} title="Filters" close={() => setOpen(false)} customFooter footer={<>{onReset && <Button onClick={onReset}>Reset filters</Button>}<Button primary onClick={() => setOpen(false)}>Show results</Button></>}>
      <div className="grid min-w-0 gap-3 [&>*]:w-full!">{children}</div>
    </Panel>}
  </>
}
export type DialogAction = { title: string; message?: string; confirm: string; run: () => void | Promise<void> }
export function ActionDialog({ action, close }: { action: DialogAction; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close() }, [])
  const destructive = /^(delete|archive|deactivate|lock)\b/i.test(action.confirm)
  return <dialog ref={ref} data-mobile-scroll className="m-auto w-[calc(100%-2rem)] max-w-sm animate-[popover-in_190ms_ease-out] rounded-[17px] border border-line bg-card p-5 text-fg backdrop:bg-black/65 phone:overflow-y-auto phone:[--dialog-width:24rem]" aria-labelledby="action-title" onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <span className={`mb-3 grid size-11 place-items-center rounded-xl ${destructive ? 'bg-urgent/12 text-urgent' : 'bg-accent-soft text-accent'}`}><Icon name={destructive ? 'alert' : 'check'} size={19} /></span><h2 className="text-lg font-semibold" id="action-title">{action.title}</h2>{action.message && <p className="mt-2 text-muted">{action.message}</p>}{error && <p role="alert" className="mt-2 text-urgent">{error}</p>}
    {busy && <p role="status" className="mt-3 text-muted">Working…</p>}
    <div className="mt-5 flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={close}>Cancel</Button><button type="button" disabled={busy} className={`min-h-11 rounded-[10px] px-3 font-semibold disabled:opacity-55 ${destructive ? 'border border-urgent/60 bg-urgent/12 text-urgent hover:bg-urgent/20' : 'bg-accent text-accent-ink hover:brightness-95'}`} onClick={async () => { setBusy(true); setError(''); try { await action.run(); close() } catch { setError('Action failed. Try again.'); setBusy(false) } }}>{action.confirm}</button></div>
  </dialog>
}
export type Prompt = (action: DialogAction) => void
export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
export function csv(filename: string, rows: (string | number)[][]) {
  const escape = (value: string | number) => {
    const text = String(value)
    return `"${(typeof value === 'string' && /^\s*[=+\-@\t\r]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`
  }
  download(new Blob([rows.map(row => row.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), filename)
}
