import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api } from '@/data/api'
import type { AdminList, AdminOverview, AdminProperty, AdminPropertyDetail } from '@/data/api'
import { card } from '@/ui/tokens'
import { ActionDialog, Badge, Button, Checkbox, DataList, Empty, field, label, Panel, Select } from '@/ui/workspace'
import type { DialogAction } from '@/ui/workspace'
import { Pagination, StageBadge, cedis, formatDate, formatDateTime } from './AdminUi'

type OnError = (error: unknown, setError: (message: string) => void) => void

function Stat({ label: title, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <section className={`${card} px-4 py-3`}>
    <p className="text-xs font-medium text-muted">{title}</p>
    <p className="mt-1 text-[22px] leading-none font-semibold tabular-nums">{value}</p>
    {hint && <p className="mt-1.5 text-[11px] text-muted">{hint}</p>}
  </section>
}

export function WorkspacesPage({ refreshKey, onError, notify }: { refreshKey: number; onError: OnError; notify: (message: string) => void }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [data, setData] = useState<AdminList<AdminProperty> | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [localKey, setLocalKey] = useState(0)

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(query.trim()); setPage(1) }, 300)
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([api.adminProperties({ q: search || undefined, page, pageSize: 10 }), api.adminOverview()])
      .then(([list, stats]) => { if (alive) { setData(list); setOverview(stats); setError('') } })
      .catch((err: unknown) => { if (alive) onError(err, setError) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [search, page, refreshKey, localKey, onError])

  if (selected) return <PropertyDetail hotelId={selected} refreshKey={refreshKey} onBack={() => setSelected(null)} onChanged={() => setLocalKey(k => k + 1)} notify={notify} onError={onError} />

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  return <div className="grid gap-4">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Stat label="Workspaces" value={overview?.properties ?? '—'} hint="Hotels on Revanta" />
      <Stat label="Members" value={overview?.members ?? '—'} hint="Staff across all hotels" />
      <Stat label="Spots" value={overview?.spots ?? '—'} hint="Guest QR spots" />
      <Stat label="Reviews (30 days)" value={overview?.reviews30d ?? '—'} hint="Guest reviews collected" />
      <Stat label="Reminders" value={overview?.reminders ?? '—'} hint={`${overview?.suspended ?? 0} suspended`} />
    </div>
    {overview && <section className={`${card} flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3`}>
      <h2 className="text-[13px] font-semibold">Billing stages</h2>
      {Object.entries(overview.stages).map(([stage, count]) => <span key={stage} className="flex items-center gap-1.5 text-[13px]"><StageBadge stage={stage} /><span className="tabular-nums text-muted">{count}</span></span>)}
      <span className="ml-auto text-xs text-muted">{overview.suspended} suspended</span>
    </section>}
    <section className={`${card} overflow-hidden`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <input type="search" aria-label="Search workspaces" placeholder="Search by hotel, owner, email or city…" className={`${field} w-full sm:w-80`} value={query} onChange={event => setQuery(event.target.value)} />
        {loading && <span role="status" className="text-xs text-muted">Loading…</span>}
      </div>
      {error && <p role="alert" className="px-4 py-3 text-urgent">{error}</p>}
      <div className="@container/list">
        {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading workspaces…</p> : data && <>
          <DataList columns={['Property', 'Owner', 'Plan', 'Stage', 'Usage', 'Ends']} widths="1.4fr 1.2fr .8fr .8fr 1fr .9fr"
            select={id => setSelected(String(id))}
            empty="No workspaces match this search."
            rows={data.items.map(item => ({
              id: item.id,
              cells: [
                <span className="grid"><span className="font-medium">{item.name}</span>{item.city && <span className="text-xs text-muted">{item.city}</span>}</span>,
                item.owner ? <span className="grid"><span>{item.owner.name}</span><span className="text-xs text-muted wrap-anywhere">{item.owner.email}</span></span> : '—',
                <span>{item.plan ?? '—'}{item.cycle ? <span className="block text-xs text-muted">{item.cycle.toLowerCase()}</span> : null}</span>,
                <span className="flex flex-wrap items-center gap-1"><StageBadge stage={item.stage} />{item.suspendedAt && <Badge tone="urgent">Suspended</Badge>}</span>,
                <span className="text-[13px]">{item.spotCount} spots<span className="block text-xs text-muted">{item.memberCount} members · {item.reviews30d} reviews / 30d</span></span>,
                formatDate(item.stage === 'Trial' ? item.trialEndsAt : item.paidUntil),
              ],
              mobile: <span className="grid gap-1">
                <span className="flex flex-wrap items-center justify-between gap-2"><strong>{item.name}</strong><span className="flex items-center gap-1"><StageBadge stage={item.stage} />{item.suspendedAt && <Badge tone="urgent">Suspended</Badge>}</span></span>
                <span className="wrap-anywhere text-muted">{item.owner ? `${item.owner.name} · ${item.owner.email}` : 'No owner'}</span>
                <span className="flex flex-wrap gap-x-3 text-xs text-muted"><span>{item.plan ?? '—'}{item.cycle ? ` · ${item.cycle.toLowerCase()}` : ''}</span><span>{item.spotCount} spots</span><span>{item.stage === 'Trial' ? `Trial ends ${formatDate(item.trialEndsAt)}` : `Ends ${formatDate(item.paidUntil)}`}</span></span>
              </span>,
            }))} />
          <Pagination page={data.page} pages={pages} total={data.total} label="workspaces" onPage={setPage} />
        </>}
      </div>
    </section>
  </div>
}

function DetailRow({ title, children }: { title: string; children: ReactNode }) {
  return <div className="grid gap-0.5"><dt className="text-xs text-muted">{title}</dt><dd className="wrap-anywhere">{children}</dd></div>
}

function PropertyDetail({ hotelId, refreshKey, onBack, onChanged, notify, onError }: {
  hotelId: string; refreshKey: number; onBack: () => void; onChanged: () => void; notify: (message: string) => void; onError: OnError
}) {
  const [detail, setDetail] = useState<AdminPropertyDetail | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [dialog, setDialog] = useState<'payment' | 'extend' | 'remind' | 'suspend' | null>(null)
  const [confirm, setConfirm] = useState<DialogAction>()

  const load = useCallback(() => {
    setLoading(true)
    api.adminProperty(hotelId)
      .then(result => { setDetail(result); setError('') })
      .catch((err: unknown) => onError(err, setError))
      .finally(() => setLoading(false))
  }, [hotelId, onError])

  useEffect(() => { load() }, [load, refreshKey, tick])

  const finish = (message: string) => { setDialog(null); notify(message); setTick(value => value + 1); onChanged() }
  const reactivate = (property: AdminProperty) => setConfirm({
    title: 'Reactivate workspace?',
    message: 'Clears the suspension and restores the billing stage for this workspace.',
    confirm: 'Reactivate',
    run: async () => {
      try {
        await api.adminReactivate(property.id)
        notify('Workspace reactivated')
        setTick(value => value + 1)
        onChanged()
      } catch (err) {
        onError(err, () => undefined)
        throw err
      }
    },
  })

  if (error && !detail) return <div className="grid gap-3"><div><Button icon="left" onClick={onBack}>All workspaces</Button></div><p role="alert" className="text-urgent">{error}</p></div>
  if (!detail) return <div className="grid gap-3"><div><Button icon="left" onClick={onBack}>All workspaces</Button></div><p role="status" className="text-muted">{loading ? 'Loading workspace…' : 'Workspace not found.'}</p></div>
  const property = detail.property
  const current = loading ? 'Updating…' : null

  return <div className="grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button icon="left" onClick={onBack}>All workspaces</Button>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Workspace actions">
        <Button primary icon="billing" onClick={() => setDialog('payment')}>Record payment</Button>
        <Button icon="history" onClick={() => setDialog('extend')}>Extend access</Button>
        <Button icon="bell" onClick={() => setDialog('remind')}>Send reminder</Button>
        {property.suspendedAt
          ? <Button icon="refresh" onClick={() => reactivate(property)}>Reactivate</Button>
          : <Button icon="alert" onClick={() => setDialog('suspend')}>Suspend</Button>}
      </div>
    </div>
    {current && <p role="status" className="text-xs text-muted">{current}</p>}
    {error && <p role="alert" className="text-urgent">{error}</p>}
    <section className={`${card} px-6 py-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="wrap-anywhere text-[22px] leading-tight font-semibold tracking-[-.02em]">{property.name}</h2>
          <p className="mt-1 text-muted">{property.address || property.city || 'No address'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StageBadge stage={property.stage} />
          {property.readOnly && <Badge tone="urgent">Read-only</Badge>}
          {property.suspendedAt && <Badge tone="urgent">Suspended {formatDate(property.suspendedAt)}</Badge>}
        </div>
      </div>
    </section>
    <div className="grid gap-4 lg:grid-cols-3">
      <section className={`${card} p-5`}>
        <h2 className="text-[15px] font-semibold">Contacts</h2>
        <dl className="mt-3 grid gap-2.5 text-[13px]">
          <DetailRow title="Owner">{property.owner?.name ?? '—'}</DetailRow>
          <DetailRow title="Owner email">{property.owner?.email ?? '—'}</DetailRow>
          <DetailRow title="Owner phone">{property.owner?.phone || '—'}</DetailRow>
          <DetailRow title="Hotel email">{property.contactEmail || '—'}</DetailRow>
          <DetailRow title="Hotel phone">{property.phone || '—'}</DetailRow>
        </dl>
      </section>
      <section className={`${card} p-5`}>
        <h2 className="text-[15px] font-semibold">Plan & billing</h2>
        <dl className="mt-3 grid gap-2.5 text-[13px]">
          <DetailRow title="Plan">{property.plan ?? '—'}{property.cycle ? ` · ${property.cycle.toLowerCase()}` : ''}</DetailRow>
          <DetailRow title="Trial ends">{formatDate(property.trialEndsAt)}</DetailRow>
          <DetailRow title="Paid until">{formatDate(property.paidUntil)}</DetailRow>
          <DetailRow title="Last payment">{property.lastPaymentAt ? `${formatDate(property.lastPaymentAt)} · ${cedis(property.lastPaymentAmountMinor)}` : '—'}</DetailRow>
        </dl>
      </section>
      <section className={`${card} p-5`}>
        <h2 className="text-[15px] font-semibold">Usage</h2>
        <dl className="mt-3 grid gap-2.5 text-[13px]">
          <DetailRow title="Spots">{property.spotCount}</DetailRow>
          <DetailRow title="Zones">{property.zoneCount}</DetailRow>
          <DetailRow title="Members">{property.memberCount}</DetailRow>
          <DetailRow title="Reviews (30 days)">{property.reviews30d}</DetailRow>
          <DetailRow title="Workspace created">{formatDate(property.createdAt)}</DetailRow>
        </dl>
      </section>
    </div>
    <section className={`${card} overflow-hidden`}>
      <h2 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Payment history</h2>
      {detail.invoices.length ? <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead className="text-[11px] tracking-wider text-muted/80 uppercase">
            <tr>{['Invoice', 'Method', 'Amount', 'Status', 'Reference', 'Period', 'Paid'].map(column => <th key={column} scope="col" className="border-b border-line px-4 py-2.5 font-semibold">{column}</th>)}</tr>
          </thead>
          <tbody>
            {detail.invoices.slice(0, 25).map(invoice => <tr key={invoice.id} className="border-b border-line/70 last:border-b-0">
              <td className="px-4 py-2.5 font-medium">{invoice.number}</td>
              <td className="px-4 py-2.5 text-muted">{invoice.method}</td>
              <td className="px-4 py-2.5 tabular-nums">{cedis(invoice.amountMinor)}</td>
              <td className="px-4 py-2.5"><Badge tone={invoice.status === 'paid' ? 'good' : 'neutral'}>{invoice.status}</Badge></td>
              <td className="px-4 py-2.5 wrap-anywhere text-muted">{invoice.reference || '—'}</td>
              <td className="px-4 py-2.5 whitespace-nowrap text-muted">{formatDate(invoice.periodStart)} – {formatDate(invoice.periodEnd)}</td>
              <td className="px-4 py-2.5 whitespace-nowrap text-muted">{formatDateTime(invoice.paidAt)}</td>
            </tr>)}
          </tbody>
        </table>
      </div> : <Empty icon="billing">No payments recorded yet.</Empty>}
    </section>
    <section className={`${card} overflow-hidden`}>
      <h2 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Recent reminders</h2>
      {detail.reminders.length ? <ul className="divide-y divide-line">{detail.reminders.map(reminder => <li key={reminder.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-[13px]">
        <Badge>{reminder.channel}</Badge><span className="font-medium">{reminder.kind}</span><span className="text-muted">{reminder.status}</span><span className="wrap-anywhere text-muted">{reminder.recipient}</span><span className="ml-auto text-xs text-muted">{formatDateTime(reminder.sentAt ?? reminder.createdAt)}</span>
      </li>)}</ul> : <Empty icon="bell">No reminders sent to this workspace yet.</Empty>}
    </section>
    {dialog === 'payment' && <PaymentPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'extend' && <ExtendPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'remind' && <RemindPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'suspend' && <SuspendPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {confirm && <ActionDialog action={confirm} close={() => setConfirm(undefined)} />}
  </div>
}

function PaymentPanel({ property, close, onDone, onError }: { property: AdminProperty; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'MANUAL' | 'BANK' | 'CASH' | 'MOMO'>('BANK')
  const [reference, setReference] = useState('')
  const [days, setDays] = useState('30')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const value = Number(amount)
    if (!Number.isFinite(value) || value <= 0) { setError('Enter an amount greater than zero.'); return }
    if (!reference.trim()) { setError('Enter the payment reference.'); return }
    const periodDays = Math.floor(Number(days))
    if (!Number.isFinite(periodDays) || periodDays < 1) { setError('Enter the period in days.'); return }
    setBusy(true); setError('')
    try {
      await api.adminRecordPayment(property.id, { amountMinor: Math.round(value * 100), method, reference: reference.trim(), periodDays, ...(note.trim() ? { note: note.trim() } : {}) })
      onDone('Manual payment recorded')
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Record payment — ${property.name}`} eyebrow="Manual payment" icon="billing" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-payment-form" disabled={busy}>{busy ? 'Saving…' : 'Record payment'}</Button></>}>
    <form id="admin-payment-form" className="grid gap-3" onSubmit={submit}>
      <label className={label}>Amount (GH₵)<input className={`${field} w-full`} required type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="e.g. 550" value={amount} onChange={event => setAmount(event.target.value)} /></label>
      <div className={label}>Method<Select name="Payment method" value={method} options={[['BANK', 'Bank transfer'], ['CASH', 'Cash'], ['MOMO', 'Mobile money'], ['MANUAL', 'Manual']]} onChange={value => setMethod(value as typeof method)} /></div>
      <label className={label}>Reference<input className={`${field} w-full`} required placeholder="e.g. BANK-REF-001" value={reference} onChange={event => setReference(event.target.value)} /></label>
      <label className={label}>Period (days)<input className={`${field} w-full`} required type="number" min="1" max="3660" step="1" value={days} onChange={event => setDays(event.target.value)} /></label>
      <label className={label}>Note (optional)<textarea className={`${field} min-h-20 w-full py-2`} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
      {error && <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent">{error}</p>}
    </form>
  </Panel>
}

function ExtendPanel({ property, close, onDone, onError }: { property: AdminProperty; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [days, setDays] = useState('7')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const value = Math.floor(Number(days))
    if (!Number.isFinite(value) || value < 1) { setError('Enter the number of days.'); return }
    setBusy(true); setError('')
    try {
      await api.adminExtend(property.id, { days: value, ...(note.trim() ? { note: note.trim() } : {}) })
      onDone(`Access extended by ${value} ${value === 1 ? 'day' : 'days'}`)
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Extend access — ${property.name}`} eyebrow="Extend access" icon="history" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-extend-form" disabled={busy}>{busy ? 'Saving…' : 'Extend access'}</Button></>}>
    <form id="admin-extend-form" className="grid gap-3" onSubmit={submit}>
      <p className="text-muted">Adds days to the trial or paid period without recording a payment.</p>
      <label className={label}>Days<input className={`${field} w-full`} required type="number" min="1" max="3660" step="1" value={days} onChange={event => setDays(event.target.value)} /></label>
      <label className={label}>Note (optional)<textarea className={`${field} min-h-20 w-full py-2`} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
      {error && <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent">{error}</p>}
    </form>
  </Panel>
}

function RemindPanel({ property, close, onDone, onError }: { property: AdminProperty; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [email, setEmail] = useState(true)
  const [sms, setSms] = useState(false)
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const channels: ('EMAIL' | 'SMS')[] = [...(email ? ['EMAIL' as const] : []), ...(sms ? ['SMS' as const] : [])]
    if (!channels.length) { setError('Select at least one channel.'); return }
    setBusy(true); setError('')
    try {
      const result = await api.adminSendReminders({ hotelIds: [property.id], channels, ...(subject.trim() ? { subject: subject.trim() } : {}), ...(message.trim() ? { message: message.trim() } : {}) })
      onDone(`Reminder queued · ${result.queued} ${result.queued === 1 ? 'message' : 'messages'}${result.skipped ? ` · ${result.skipped} skipped` : ''}`)
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Send reminder — ${property.name}`} eyebrow="Reminder" icon="bell" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-remind-form" disabled={busy}>{busy ? 'Sending…' : 'Queue reminder'}</Button></>}>
    <form id="admin-remind-form" className="grid gap-3" onSubmit={submit}>
      <fieldset><legend className="mb-2 text-xs font-medium text-muted">Channels</legend><div className="flex flex-wrap gap-4"><Checkbox checked={email} onChange={setEmail}>Email</Checkbox><Checkbox checked={sms} onChange={setSms}>SMS</Checkbox></div></fieldset>
      <label className={label}>Subject (optional)<input className={`${field} w-full`} maxLength={120} value={subject} onChange={event => setSubject(event.target.value)} /></label>
      <label className={label}>Message (optional)<textarea className={`${field} min-h-24 w-full py-2`} maxLength={1000} value={message} onChange={event => setMessage(event.target.value)} /></label>
      {error && <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent">{error}</p>}
    </form>
  </Panel>
}

function SuspendPanel({ property, close, onDone, onError }: { property: AdminProperty; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      await api.adminSuspend(property.id, reason.trim() ? { reason: reason.trim() } : {})
      onDone('Workspace suspended')
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Suspend workspace — ${property.name}`} eyebrow="Suspend" icon="alert" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-suspend-form" disabled={busy}>{busy ? 'Saving…' : 'Suspend workspace'}</Button></>}>
    <form id="admin-suspend-form" className="grid gap-3" onSubmit={submit}>
      <p className="text-muted">Suspending makes the workspace read-only. Guests can still submit reviews. You can reactivate it at any time.</p>
      <label className={label}>Reason (optional)<textarea className={`${field} min-h-20 w-full py-2`} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {error && <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent">{error}</p>}
    </form>
  </Panel>
}
