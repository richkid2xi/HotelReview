import { useState } from 'react'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import type { AuditEntry } from '../../../shared/models'
import { Badge, Button, csv, DataList, DatePicker, field, Panel, ResponsiveFilters, Select } from '@/ui/workspace'

const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const size = 8

export default function AuditLog({ entries }: { entries: AuditEntry[] }) {
  const [query, setQuery] = useState('')
  const [user, setUser] = useState('')
  const [action, setAction] = useState('')
  const [days, setDays] = useState(90)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<AuditEntry>()
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - days + 1)
  const list = entries.filter(row => row.time >= +start && (!user || row.user === user) && (!action || row.action === action) && `${row.user} ${row.action} ${row.item} ${row.details}`.toLowerCase().includes(query.trim().toLowerCase()))
  const pages = Math.max(1, Math.ceil(list.length / size))
  const current = Math.min(pages, page)
  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" aria-label="Search audit log" placeholder="Search activity…" className={`${field} w-full sm:w-44`} value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} />
      <ResponsiveFilters name="Audit log" onReset={() => { setQuery(''); setUser(''); setAction(''); setDays(90); setPage(1) }}>
      <DatePicker value={days} onChange={v => { setDays(v); setPage(1) }} />
      <Select name="Audit user" value={user} options={[[ '', 'All users'], ...[...new Set(entries.map(e => e.user))].sort()]} onChange={v => { setUser(v); setPage(1) }} />
      <Select name="Audit action" value={action} options={[[ '', 'All actions'], ...[...new Set(entries.map(e => e.action))].sort()]} onChange={v => { setAction(v); setPage(1) }} />
      </ResponsiveFilters>
      <Button icon="download" disabled={!list.length} onClick={() => csv('revanta-audit-log.csv', [['Time', 'User', 'Action', 'Item', 'Details'], ...list.map(e => [new Date(e.time).toISOString(), e.user, e.action, e.item, e.details])])}>Export</Button>
    </div>
    <section aria-label="Audit entries" className={`${card} @container/list overflow-hidden border border-line`}>
      <DataList columns={['Time', 'User', 'Action', 'Item', 'Details']} widths="1.1fr .9fr .9fr 1fr 1.55fr" select={id => setSelected(list.find(e => e.id === id))} active={selected?.id} empty="No activity matches these filters." rows={list.slice((current - 1) * size, current * size).map(e => {
        const time = <time dateTime={new Date(e.time).toISOString()}>{format.format(e.time)}</time>
        return { id: e.id, cells: [time, e.user, <Badge>{e.action}</Badge>, e.item, <span className="line-clamp-2 text-muted">{e.details}</span>], mobile: <span className="grid gap-1"><span className="flex flex-wrap items-center justify-between gap-1"><strong>{e.item}</strong><span className="flex items-center gap-2"><Badge>{e.action}</Badge><Icon name="next" size={14} /></span></span><span className="block line-clamp-2 text-muted">{e.details}</span><span className="text-muted">{time} · {e.user}</span></span> }
      })} />
      {list.length > 0 && <div className="flex items-center justify-between gap-2 px-4 py-2"><span aria-live="polite" className="flex items-center gap-2 text-muted"><Icon name="questions" />{list.length} {list.length === 1 ? 'event' : 'events'} · Page {current} of {pages}</span><div className="flex gap-1"><Button icon="left" title="Previous audit page" disabled={current === 1} onClick={() => setPage(current - 1)} /><Button icon="next" title="Next audit page" disabled={current === pages} onClick={() => setPage(current + 1)} /></div></div>}
    </section>
    {selected && <Panel title={selected.action} eyebrow="Audit log" close={() => setSelected(undefined)}><dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4">{[
      ['Event time', new Date(selected.time).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' })],
      ['Performed by', selected.user], ['Item', selected.item], ['Event ID', selected.id],
    ].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}</dl><section className="rounded-xl border border-line p-4"><h3 className="font-semibold">What changed</h3><p className="mt-2 wrap-anywhere text-muted">{selected.details}</p>{(selected.before || selected.after) && <dl className="mt-3 grid gap-2">{[['Before', selected.before], ['After', selected.after]].map(([title, value]) => value ? <div key={title} className="rounded-lg bg-pop px-3 py-2"><dt className="text-xs text-muted">{title}</dt><dd className="wrap-anywhere text-[13px]">{value}</dd></div> : null)}</dl>}</section></Panel>}
  </div>
}
