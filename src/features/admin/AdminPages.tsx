import { useEffect, useState } from 'react'
import { api } from '@/data/api'
import type { AdminAuditRow, AdminFeedback, AdminList, AdminReminderRow } from '@/data/api'
import { Badge, Button, DataList, Empty, Panel, Select, field } from '@/ui/workspace'
import { Pagination, adminCard, formatDateTime, useDebounced } from './AdminUi'

type OnError = (error: unknown, setError: (message: string) => void) => void

export function RemindersPage({ refreshKey, onError }: { refreshKey: number; onError: OnError }) {
  const [channel, setChannel] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<AdminList<AdminReminderRow> | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<AdminReminderRow>()
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminReminders({ channel: channel || undefined, page, pageSize: 15 })
      .then(result => { if (alive) { setData(result); setError('') } })
      .catch((err: unknown) => { if (alive) onError(err, setError) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [channel, page, refreshKey, onError])
  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center gap-2">
      <Select name="Reminder channel" value={channel} options={[['', 'All channels'], ['EMAIL', 'Email'], ['SMS', 'SMS']]} onChange={value => { setChannel(value); setPage(1) }} />
      {loading && <span role="status" className="text-xs text-muted">Loading…</span>}
    </div>
    {error && <p role="alert" className="text-urgent">{error}</p>}
    <section aria-label="Reminders" className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading reminders…</p> : data && <>
        <DataList columns={['Created', 'Property', 'Channel', 'Kind', 'Status', 'Recipient']} widths="1fr 1.1fr .6fr .8fr .8fr 1.3fr"
          select={id => setSelected(data.items.find(item => item.id === id))} active={selected?.id}
          empty="No reminders sent yet."
          rows={data.items.map(item => ({
            id: item.id,
            cells: [formatDateTime(item.createdAt), item.hotelName, <Badge>{item.channel}</Badge>, item.kind, item.status, item.recipient],
            mobile: <span className="grid gap-1"><span className="flex flex-wrap items-center justify-between gap-2"><strong>{item.hotelName}</strong><Badge>{item.channel}</Badge></span><span className="text-muted">{item.kind} · {item.status} · {item.recipient}</span><span className="text-xs text-muted">{formatDateTime(item.createdAt)}</span></span>,
          }))} />
        <Pagination page={data.page} pages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} label="reminders" onPage={setPage} />
      </>}
    </section>
    {selected && <Panel title={`${selected.kind} · ${selected.hotelName}`} eyebrow="Reminder" icon="bell" close={() => setSelected(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">{[
        ['Channel', selected.channel], ['Status', selected.status], ['Recipient', selected.recipient],
        ['Days before expiry', selected.daysBefore === null || selected.daysBefore === undefined ? '—' : String(selected.daysBefore)],
        ['Created', formatDateTime(selected.createdAt)], ['Sent', formatDateTime(selected.sentAt)],
      ].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}</dl>
      {selected.subject && <section className="rounded-xl border border-line p-4"><h3 className="font-semibold">Subject</h3><p className="mt-2 wrap-anywhere text-muted">{selected.subject}</p></section>}
      {selected.body && <section className="rounded-xl border border-line p-4"><h3 className="font-semibold">Message</h3><p className="mt-2 wrap-anywhere whitespace-pre-wrap text-muted">{selected.body}</p></section>}
      {selected.error && <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent">{selected.error}</p>}
    </Panel>}
  </div>
}

export function FeedbackPage({ refreshKey, onError }: { refreshKey: number; onError: OnError }) {
  const [page, setPage] = useState(1)
  const [data, setData] = useState<AdminFeedback | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminSystemFeedback({ page, pageSize: 15 })
      .then(result => { if (alive) { setData(result); setError('') } })
      .catch((err: unknown) => { if (alive) onError(err, setError) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [page, refreshKey, onError])
  return <div className="grid gap-4">
    {error && <p role="alert" className="text-urgent">{error}</p>}
    <section className={`${adminCard} px-5 py-3`}>
      <p className="text-xs font-medium text-muted">Average app rating</p>
      <p className="mt-1 text-[22px] leading-none font-semibold tabular-nums">{data && data.total ? `${data.average.toFixed(1)} / 5` : 'No ratings'}</p>
      <p className="mt-1.5 text-[11px] text-muted">{data?.total ?? 0} responses from hotel staff</p>
    </section>
    <section aria-label="System feedback" className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading feedback…</p> : data && <>
        <DataList columns={['Rating', 'Comment', 'Property', 'Time']} widths=".5fr 2fr 1.1fr .9fr" empty="No system feedback yet."
          rows={data.items.map(item => ({
            id: item.id,
            cells: [`${item.rating} / 5`, item.comment || 'No comment', item.hotelId || '—', formatDateTime(item.createdAt)],
            mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{item.rating} / 5</strong><span className="text-xs text-muted">{formatDateTime(item.createdAt)}</span></span><span className="text-muted">{item.comment || 'No comment'}</span></span>,
          }))} />
        <Pagination page={data.page} pages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} label="responses" onPage={setPage} />
      </>}
    </section>
  </div>
}

const auditActions: (string | [string, string])[] = [['', 'All actions'], 'property.create', 'property.update', 'property.plan', 'property.extend', 'property.suspend', 'property.reactivate', 'property.archive', 'property.restore', 'property.invite', 'payment.record', 'reminder.send', 'view-as.start', 'view-as.end', 'admin.create', 'admin.update', 'admin.deactivate', 'user.reset-link', 'user.one-time-password', 'user.resend-verification', 'user.unlock', 'user.revoke-sessions', 'ticket.create', 'ticket.update', 'ticket.note', 'announcement.send', 'template.save', 'template.update', 'template.delete', 'abuse.flag', 'abuse.unflag', 'abuse.spot-update', 'abuse.spot-regenerate']

export function AuditPage({ refreshKey, onError }: { refreshKey: number; onError: OnError }) {
  const [page, setPage] = useState(1)
  const [query, setQuery] = useState('')
  const search = useDebounced(query)
  const [action, setAction] = useState('')
  const [data, setData] = useState<AdminList<AdminAuditRow> | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<AdminAuditRow>()
  useEffect(() => { setPage(1) }, [search, action])
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminAudit({ q: search || undefined, action: action || undefined, page, pageSize: 15 })
      .then(result => { if (alive) { setData(result); setError('') } })
      .catch((err: unknown) => { if (alive) onError(err, setError) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [search, action, page, refreshKey, onError])
  const exportCsv = () => { api.adminDownload(`/admin/audit/export?${new URLSearchParams({ ...(search ? { q: search } : {}), ...(action ? { action } : {}) }).toString()}`, 'revanta-audit-log.csv').catch((err: unknown) => onError(err, setError)) }
  return <div className="grid gap-4">
    <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-3`}>
      <input type="search" aria-label="Search audit log" placeholder="Search admin, target or details…" className={`${field} w-full sm:w-72`} value={query} onChange={event => setQuery(event.target.value)} />
      <Select name="Audit action" value={action} options={auditActions} onChange={setAction} />
      <div className="ml-auto"><Button icon="download" onClick={exportCsv}>Export CSV</Button></div>
    </section>
    {error && <p role="alert" className="text-urgent">{error}</p>}
    <section aria-label="Admin audit log" className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading audit log…</p> : data && <>
        <DataList columns={['Time', 'Admin', 'Action', 'Target', 'Details']} widths="1fr 1.2fr 1.1fr 1fr 1.5fr"
          select={id => setSelected(data.items.find(item => item.id === id))} active={selected?.id}
          empty="No admin activity matches these filters."
          rows={data.items.map(item => ({
            id: item.id,
            cells: [formatDateTime(item.time), item.adminEmail, <Badge>{item.action}</Badge>, item.target, <span className="line-clamp-2 text-muted">{item.details || '—'}</span>],
            mobile: <span className="grid gap-1"><span className="flex flex-wrap items-center justify-between gap-2"><strong>{item.target}</strong><Badge>{item.action}</Badge></span><span className="line-clamp-2 text-muted">{item.details || '—'}</span><span className="text-xs text-muted">{formatDateTime(item.time)} · {item.adminEmail}</span></span>,
          }))} />
        <Pagination page={data.page} pages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} label="events" onPage={setPage} />
      </>}
    </section>
    {selected && <Panel title={selected.action} eyebrow="Admin audit log" icon="history" close={() => setSelected(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">{[
        ['Time', formatDateTime(selected.time)], ['Admin', selected.adminEmail], ['Target', selected.target],
      ].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}</dl>
      <section className="rounded-xl border border-line p-4"><h3 className="font-semibold">Details</h3><p className="mt-2 wrap-anywhere text-muted">{selected.details || '—'}</p>
        {(selected.before || selected.after) && <dl className="mt-3 grid gap-2">{[['Before', selected.before], ['After', selected.after]].map(([title, value]) => value ? <div key={title} className="rounded-lg bg-pop px-3 py-2"><dt className="text-xs text-muted">{title}</dt><dd className="wrap-anywhere text-[13px]">{value}</dd></div> : null)}</dl>}
      </section>
    </Panel>}
  </div>
}

export function EmptyState({ children }: { children: string }) {
  return <Empty>{children}</Empty>
}
