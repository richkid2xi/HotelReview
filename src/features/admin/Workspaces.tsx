import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { api } from '@/data/api'
import type { AdminList, AdminProperty, AdminPropertyDetail, AdminProfile, AdminViewSession } from '@/data/api'
import { card } from '@/ui/tokens'
import { ActionDialog, Badge, Button, Checkbox, DataList, Empty, field, label, Panel, Select } from '@/ui/workspace'
import type { DialogAction } from '@/ui/workspace'
import { DetailRow, ErrorLine, Pagination, StageBadge, adminCan, cedis, formatDate, formatDateTime, useDebounced } from './AdminUi'

type OnError = (error: unknown, setError: (message: string) => void) => void
type SavedView = { name: string; q: string; stage: string; plan: string; archived: string }
const VIEWS_KEY = 'revanta.admin.hotelViews'

export function WorkspacesPage({ admin, refreshKey, onError, notify, initialHotelId, onViewAs }: {
  admin: AdminProfile; refreshKey: number; onError: OnError; notify: (message: string) => void; initialHotelId?: string | null; onViewAs: (session: AdminViewSession) => void
}) {
  const [data, setData] = useState<AdminList<AdminProperty> | null>(null)
  const [query, setQuery] = useState('')
  const search = useDebounced(query)
  const [stage, setStage] = useState('')
  const [plan, setPlan] = useState('')
  const [archived, setArchived] = useState('false')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(initialHotelId ?? null)
  const [localKey, setLocalKey] = useState(0)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulkOpen, setBulkOpen] = useState(false)
  const [views, setViews] = useState<SavedView[]>(() => { try { const raw = localStorage.getItem(VIEWS_KEY); return raw ? JSON.parse(raw) as SavedView[] : [] } catch { return [] } })
  const [viewName, setViewName] = useState('')

  useEffect(() => { if (initialHotelId) setSelected(initialHotelId) }, [initialHotelId])
  useEffect(() => { setPage(1) }, [search, stage, plan, archived])

  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminProperties({ q: search || undefined, stage: stage || undefined, plan: plan || undefined, archived, page, pageSize: 10 })
      .then(list => { if (alive) { setData(list); setError('') } })
      .catch((err: unknown) => { if (alive) onError(err, setError) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [search, stage, plan, archived, page, refreshKey, localKey, onError])

  const saveView = () => {
    const name = viewName.trim()
    if (!name) return
    const next = [...views.filter(view => view.name !== name), { name, q: query, stage, plan, archived }]
    setViews(next); setViewName('')
    try { localStorage.setItem(VIEWS_KEY, JSON.stringify(next)) } catch { /* Storage may be unavailable. */ }
  }
  const removeView = (name: string) => {
    const next = views.filter(view => view.name !== name)
    setViews(next)
    try { localStorage.setItem(VIEWS_KEY, JSON.stringify(next)) } catch { /* Storage may be unavailable. */ }
  }
  const applyView = (view: SavedView) => { setQuery(view.q); setStage(view.stage); setPlan(view.plan); setArchived(view.archived); setPage(1) }
  const togglePick = (id: string) => setPicked(old => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next })
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const canWrite = adminCan(admin, 'hotels.write')

  return <div className="grid gap-4">
    <section className={`${card} px-4 py-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search hotels" placeholder="Search hotel, owner, email or city…" className={`${field} w-full sm:w-72`} value={query} onChange={event => setQuery(event.target.value)} />
        <Select name="Stage" value={stage} options={[['', 'All stages'], ['Active', 'Active'], ['Trial', 'Trial'], ['Expiring', 'Expiring in 7 days'], ['Past due', 'Past due'], ['Read-only', 'Read-only'], ['Suspended', 'Suspended'], ['Archived', 'Archived']]} onChange={setStage} />
        <Select name="Plan" value={plan} options={[['', 'All plans'], ['STARTER', 'Starter'], ['GROWTH', 'Growth'], ['PRO', 'Pro']]} onChange={setPlan} />
        <Select name="Archived" value={archived} options={[['false', 'Active hotels'], ['true', 'Archived only'], ['all', 'All hotels']]} onChange={setArchived} />
        {loading && <span role="status" className="text-xs text-muted">Loading…</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input aria-label="Saved view name" placeholder="Save view name" className={`${field} w-36`} value={viewName} onChange={event => setViewName(event.target.value)} />
          <Button icon="plus" disabled={!viewName.trim()} onClick={saveView}>Save view</Button>
        </div>
      </div>
      {views.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted">Saved views:</span>
        {views.map(view => <span key={view.name} className="inline-flex items-center gap-1 rounded-md bg-hover px-2 py-0.5 text-xs">
          <button type="button" className="font-medium hover:underline" onClick={() => applyView(view)}>{view.name}</button>
          <button type="button" aria-label={`Remove view ${view.name}`} className="text-muted hover:text-urgent" onClick={() => removeView(view.name)}>×</button>
        </span>)}
      </div>}
    </section>
    {picked.size > 0 && <section className={`${card} flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]`}>
      <strong>{picked.size} selected</strong>
      <Button icon="bell" disabled={!canWrite} onClick={() => setBulkOpen(true)}>Send reminder</Button>
      <Button onClick={() => setPicked(new Set())}>Clear</Button>
    </section>}
    {error && <ErrorLine message={error} />}
    <section aria-label="Hotels" className={`${card} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading hotels…</p> : data && <>
        <DataList columns={['Hotel', 'Owner', 'Plan', 'Stage', 'Usage', 'Ends', 'Pick']} widths="1.4fr 1.2fr .8fr 1fr 1.1fr .8fr .5fr"
          select={id => setSelected(String(id))} active={selected ?? undefined}
          empty="No hotels match these filters."
          rows={data.items.map(item => ({
            id: item.id,
            cells: [
              <span className="grid"><span className="font-medium">{item.name}</span>{(item.city || item.archivedAt) && <span className="text-xs text-muted">{item.archivedAt ? 'Archived' : item.city}</span>}</span>,
              item.owner ? <span className="grid"><span>{item.owner.name}</span><span className="text-xs text-muted wrap-anywhere">{item.owner.email}</span></span> : '—',
              <span>{item.plan ?? '—'}{item.cycle ? <span className="block text-xs text-muted">{item.cycle.toLowerCase()}</span> : null}</span>,
              <span className="flex flex-wrap items-center gap-1"><StageBadge stage={item.stage} />{item.suspendedAt && <Badge tone="urgent">Suspended</Badge>}{item.archivedAt && <Badge>Archived</Badge>}</span>,
              <span className="text-[13px]">{item.spotCount} spots<span className="block text-xs text-muted">{item.memberCount} members · {item.reviews30d} reviews / 30d</span></span>,
              formatDate(item.stage === 'Trial' ? item.trialEndsAt : item.paidUntil),
              <button type="button" aria-label={`Select ${item.name}`} aria-pressed={picked.has(item.id)} onClick={event => { event.stopPropagation(); togglePick(item.id) }} className={`grid size-6 place-items-center rounded border ${picked.has(item.id) ? 'border-fg bg-fg text-page' : 'border-line text-transparent hover:border-muted'}`}>✓</button>,
            ],
            mobile: <span className="grid gap-1">
              <span className="flex flex-wrap items-center justify-between gap-2"><strong>{item.name}</strong><span className="flex items-center gap-1"><StageBadge stage={item.stage} />{item.suspendedAt && <Badge tone="urgent">Suspended</Badge>}</span></span>
              <span className="wrap-anywhere text-muted">{item.owner ? `${item.owner.name} · ${item.owner.email}` : 'No owner'}</span>
              <span className="flex flex-wrap gap-x-3 text-xs text-muted"><span>{item.plan ?? '—'}{item.cycle ? ` · ${item.cycle.toLowerCase()}` : ''}</span><span>{item.spotCount} spots</span><span>{item.stage === 'Trial' ? `Trial ends ${formatDate(item.trialEndsAt)}` : `Ends ${formatDate(item.paidUntil)}`}</span></span>
            </span>,
          }))} />
        <Pagination page={data.page} pages={pages} total={data.total} label="hotels" onPage={setPage} />
      </>}
    </section>
    {selected && <PropertyDrawer admin={admin} hotelId={selected} refreshKey={refreshKey} onClose={() => setSelected(null)} onChanged={() => setLocalKey(value => value + 1)} notify={notify} onError={onError} onViewAs={onViewAs} />}
    {bulkOpen && <BulkRemindPanel hotelIds={[...picked]} close={() => setBulkOpen(false)} onDone={message => { setBulkOpen(false); setPicked(new Set()); notify(message) }} onError={onError} />}
  </div>
}

function DetailSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="rounded-xl border border-line">
    <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5"><h3 className="text-[13.5px] font-semibold">{title}</h3>{action}</div>
    <div className="p-4">{children}</div>
  </section>
}

function PropertyDrawer({ admin, hotelId, refreshKey, onClose, onChanged, notify, onError, onViewAs }: {
  admin: AdminProfile; hotelId: string; refreshKey: number; onClose: () => void; onChanged: () => void; notify: (message: string) => void; onError: OnError; onViewAs: (session: AdminViewSession) => void
}) {
  const [detail, setDetail] = useState<AdminPropertyDetail | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const [dialog, setDialog] = useState<'payment' | 'extend' | 'remind' | 'suspend' | 'edit' | 'plan' | 'note' | 'view' | null>(null)
  const [confirm, setConfirm] = useState<DialogAction>()
  const [note, setNote] = useState('')

  const load = useCallback(() => {
    setLoading(true)
    api.adminProperty(hotelId).then(result => { setDetail(result); setError('') }).catch((err: unknown) => onError(err, setError)).finally(() => setLoading(false))
  }, [hotelId, onError])
  useEffect(() => { load() }, [load, refreshKey, tick])

  const finish = (message: string) => { setDialog(null); notify(message); setTick(value => value + 1); onChanged() }
  const canWrite = adminCan(admin, 'hotels.write')
  const canBilling = adminCan(admin, 'billing.write')
  const property = detail?.property
  const reactivate = (id: string) => setConfirm({
    title: 'Reactivate hotel?', message: 'Clears the suspension and restores the billing stage.', confirm: 'Reactivate',
    run: async () => { try { await api.adminReactivate(id); notify('Hotel reactivated'); setTick(value => value + 1); onChanged() } catch (err) { onError(err, () => undefined); throw err } },
  })
  const archive = (p: AdminProperty) => setConfirm({
    title: 'Archive hotel?', message: 'Archived hotels stay in the database. They are hidden from the active list and can be restored.', confirm: 'Archive',
    run: async () => { try { await api.adminArchive(p.id); notify('Hotel archived'); setTick(value => value + 1); onChanged() } catch (err) { onError(err, () => undefined); throw err } },
  })
  const restore = async (id: string) => { try { await api.adminRestore(id); notify('Hotel restored'); setTick(value => value + 1); onChanged() } catch (err) { onError(err, () => undefined) } }
  const sendInvite = async (id: string) => { try { const res = await api.adminInviteOwner(id); notify(`Owner invite sent · temporary password: ${res.temporaryPassword}`); setTick(value => value + 1) } catch (err) { onError(err, () => undefined) } }
  const addNote = async (event: FormEvent) => {
    event.preventDefault()
    if (!note.trim()) return
    try { await api.adminAddNote(hotelId, note.trim()); setNote(''); setDialog(null); notify('Admin note added'); setTick(value => value + 1) } catch (err) { onError(err, () => undefined) }
  }
  const removeNote = async (noteId: string) => { try { await api.adminDeleteNote(hotelId, noteId); notify('Admin note deleted'); setTick(value => value + 1) } catch (err) { onError(err, () => undefined) } }

  if (error && !detail) return <Panel title="Hotel" eyebrow="Hotel" icon="inbox" close={onClose}><ErrorLine message={error} /></Panel>
  if (!detail || !property) return <Panel title="Loading hotel" eyebrow="Hotel" icon="inbox" close={onClose}><p role="status" className="text-muted">Loading hotel…</p></Panel>

  return <>
    <Panel title={property.name} eyebrow="Hotel details" icon="inbox" close={onClose}>
      <div className="flex flex-wrap items-center gap-1.5">
        <StageBadge stage={property.stage} />
        {property.readOnly && <Badge tone="urgent">Read-only</Badge>}
        {property.suspendedAt && <Badge tone="urgent">Suspended {formatDate(property.suspendedAt)}</Badge>}
        {property.archivedAt && <Badge>Archived {formatDate(property.archivedAt)}</Badge>}
        <span className="ml-auto text-xs text-muted">{loading ? 'Updating…' : `Last login ${formatDate(detail.lastLoginAt)}`}</span>
      </div>
      <ErrorLine message={error} />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Hotel actions">
        {canBilling && <Button primary icon="billing" onClick={() => setDialog('payment')}>Record payment</Button>}
        {canWrite && <Button icon="history" onClick={() => setDialog('extend')}>Extend</Button>}
        {canWrite && <Button icon="bell" onClick={() => setDialog('remind')}>Remind</Button>}
        {canWrite && (property.suspendedAt
          ? <Button icon="refresh" onClick={() => reactivate(property.id)}>Reactivate</Button>
          : <Button icon="alert" onClick={() => setDialog('suspend')}>Suspend</Button>)}
        {canWrite && <Button icon="edit" onClick={() => setDialog('edit')}>Edit</Button>}
        {canBilling && <Button icon="switch" onClick={() => setDialog('plan')}>Change plan</Button>}
        {canWrite && <Button icon="team" onClick={() => void sendInvite(property.id)}>Send owner invite</Button>}
        {adminCan(admin, 'view-as') && <Button icon="dashboard" onClick={() => setDialog('view')}>View as hotel</Button>}
        {canWrite && (property.archivedAt ? <Button icon="refresh" onClick={() => void restore(property.id)}>Restore</Button> : <Button icon="trash" onClick={() => archive(property)}>Archive</Button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="rounded-xl border border-line p-4"><h3 className="text-[13.5px] font-semibold">Contacts</h3>
          <dl className="mt-3 grid gap-2 text-[13px]">
            <DetailRow title="Owner">{property.owner?.name ?? '—'}</DetailRow>
            <DetailRow title="Owner email">{property.owner?.email ?? '—'}</DetailRow>
            <DetailRow title="Owner phone">{property.owner?.phone || '—'}</DetailRow>
            <DetailRow title="Hotel email">{property.contactEmail || '—'}</DetailRow>
            <DetailRow title="Hotel phone">{property.phone || '—'}</DetailRow>
            <DetailRow title="Address">{property.address || property.city || '—'}</DetailRow>
          </dl></section>
        <section className="rounded-xl border border-line p-4"><h3 className="text-[13.5px] font-semibold">Subscription</h3>
          <dl className="mt-3 grid gap-2 text-[13px]">
            <DetailRow title="Plan">{property.plan ?? '—'}{property.cycle ? ` · ${property.cycle.toLowerCase()}` : ''}</DetailRow>
            <DetailRow title="Trial ends">{formatDate(property.trialEndsAt)}</DetailRow>
            <DetailRow title="Paid until">{formatDate(property.paidUntil)}</DetailRow>
            <DetailRow title="Last payment">{property.lastPaymentAt ? `${formatDate(property.lastPaymentAt)} · ${cedis(property.lastPaymentAmountMinor)}` : '—'}</DetailRow>
          </dl></section>
        <section className="rounded-xl border border-line p-4 sm:col-span-2"><h3 className="text-[13.5px] font-semibold">Usage</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-3">
            <DetailRow title="Spots">{detail.usage.spots}</DetailRow>
            <DetailRow title="Zones">{detail.usage.zones}</DetailRow>
            <DetailRow title="Team">{detail.usage.members}</DetailRow>
            <DetailRow title="Reviews total">{detail.usage.reviewsTotal}</DetailRow>
            <DetailRow title="Reviews (30 days)">{detail.usage.reviews30d}</DetailRow>
            <DetailRow title="Scans (30 days)">{detail.usage.scans30d}</DetailRow>
          </div></section>
      </div>
      <DetailSection title={`Team (${detail.team.length})`}>
        {detail.team.length ? <ul className="grid gap-2 text-[13px]">{detail.team.map(user => <li key={user.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium">{user.name}</span><Badge>{user.role}</Badge><Badge tone={user.status === 'ACTIVE' ? 'good' : 'neutral'}>{user.status}</Badge>
          <span className="wrap-anywhere text-muted">{user.email}</span>
          <span className="ml-auto text-xs text-muted">Last login {formatDate(user.lastLoginAt)}</span>
        </li>)}</ul> : <Empty icon="team">No team members yet.</Empty>}
      </DetailSection>
      <DetailSection title={`Zones & QR codes (${detail.zones.length} zones · ${detail.spots.length} spots)`}>
        {detail.spots.length ? <ul className="grid max-h-60 gap-2 overflow-y-auto text-[13px]">{detail.spots.map(spot => <li key={spot.id} className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{spot.name}</span><span className="text-muted">{spot.zoneName}</span>
          <Badge tone={spot.active ? 'good' : 'neutral'}>{spot.active ? 'Active' : 'Disabled'}</Badge>
          <span className="text-xs text-muted">{spot.scans} scans · {spot.hourlyLimit}/hr</span>
          <span className="wrap-anywhere ml-auto font-mono text-[11px] text-muted">{spot.publicToken}</span>
        </li>)}</ul> : <Empty icon="qr">No QR codes yet.</Empty>}
      </DetailSection>
      <DetailSection title={`Payments (${detail.invoices.length})`}>
        {detail.invoices.length ? <ul className="grid max-h-56 gap-2 overflow-y-auto text-[13px]">{detail.invoices.map(invoice => <li key={invoice.id} className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{invoice.number}</span><Badge tone={invoice.status === 'paid' ? 'good' : 'neutral'}>{invoice.status}</Badge>
          <span className="text-muted">{invoice.method}</span><span className="tabular-nums">{cedis(invoice.amountMinor)}</span>
          <span className="wrap-anywhere text-xs text-muted">{invoice.reference || '—'}</span>
          <span className="ml-auto text-xs text-muted">{formatDateTime(invoice.paidAt ?? invoice.createdAt)}</span>
        </li>)}</ul> : <Empty icon="billing">No payments recorded yet.</Empty>}
      </DetailSection>
      <DetailSection title={`Private admin notes (${detail.notes.length})`} action={canWrite ? <Button icon="plus" onClick={() => setDialog('note')}>Add note</Button> : undefined}>
        {detail.notes.length ? <ul className="grid gap-2 text-[13px]">{detail.notes.map(item => <li key={item.id} className="rounded-lg bg-page px-3 py-2">
          <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted">{item.adminEmail} · {formatDateTime(item.createdAt)}</span>
            {canWrite && <button type="button" aria-label="Delete note" className="text-xs text-urgent hover:underline" onClick={() => void removeNote(item.id)}>Delete</button>}</div>
          <p className="mt-1 wrap-anywhere">{item.body}</p>
        </li>)}</ul> : <p className="text-[13px] text-muted">No admin notes yet. Notes are private to admins.</p>}
      </DetailSection>
      <DetailSection title="Activity history">
        {detail.activity.length ? <ul className="grid gap-2 text-[13px]">{detail.activity.slice(0, 12).map(item => <li key={item.id}>
          <div className="flex flex-wrap items-center gap-2"><Badge>{item.action}</Badge><span className="text-xs text-muted">{item.adminEmail} · {formatDateTime(item.time)}</span></div>
          {item.details && <p className="mt-0.5 wrap-anywhere text-muted">{item.details}</p>}
        </li>)}</ul> : <Empty icon="history">No activity yet.</Empty>}
      </DetailSection>
      {detail.reminders.length ? <DetailSection title={`Reminders (${detail.reminders.length})`}>
        <ul className="grid gap-2 text-[13px]">{detail.reminders.slice(0, 8).map(item => <li key={item.id} className="flex flex-wrap items-center gap-2">
          <Badge>{item.channel}</Badge><span>{item.kind}</span><span className="text-muted">{item.status}</span><span className="ml-auto text-xs text-muted">{formatDateTime(item.sentAt ?? item.createdAt)}</span>
        </li>)}</ul>
      </DetailSection> : null}
    </Panel>
    {dialog === 'payment' && <PaymentPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'extend' && <ExtendPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'remind' && <RemindPanel hotelIds={[property.id]} title={`Send reminder — ${property.name}`} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'suspend' && <SuspendPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'edit' && <EditPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'plan' && <PlanPanel property={property} close={() => setDialog(null)} onDone={finish} onError={onError} />}
    {dialog === 'note' && <Panel title="Add private note" eyebrow="Admin note" icon="edit" close={() => setDialog(null)}><form className="grid gap-3" onSubmit={addNote}>
      <label className={label}>Note<textarea className={`${field} min-h-28 w-full py-2`} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} /></label>
      <Button primary type="submit" disabled={!note.trim()}>Save note</Button>
    </form></Panel>}
    {dialog === 'view' && <ViewAsPanel hotelId={property.id} hotelName={property.name} close={() => setDialog(null)} onStart={session => { setDialog(null); onViewAs(session) }} onError={onError} />}
    {confirm && <ActionDialog action={confirm} close={() => setConfirm(undefined)} />}
  </>
}

export function PaymentPanel({ property, close, onDone, onError }: { property: { id: string; name: string }; close: () => void; onDone: (message: string) => void; onError: OnError }) {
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
      <ErrorLine message={error} />
    </form>
  </Panel>
}

function ExtendPanel({ property, close, onDone, onError }: { property: { id: string; name: string }; close: () => void; onDone: (message: string) => void; onError: OnError }) {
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
    try { await api.adminExtend(property.id, { days: value, ...(note.trim() ? { note: note.trim() } : {}) }); onDone(`Access extended by ${value} ${value === 1 ? 'day' : 'days'}`) }
    catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Extend access — ${property.name}`} eyebrow="Extend access" icon="history" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-extend-form" disabled={busy}>{busy ? 'Saving…' : 'Extend access'}</Button></>}>
    <form id="admin-extend-form" className="grid gap-3" onSubmit={submit}>
      <p className="text-muted">Adds days to the trial or paid period without recording a payment.</p>
      <label className={label}>Days<input className={`${field} w-full`} required type="number" min="1" max="3660" step="1" value={days} onChange={event => setDays(event.target.value)} /></label>
      <label className={label}>Note (optional)<textarea className={`${field} min-h-20 w-full py-2`} maxLength={500} value={note} onChange={event => setNote(event.target.value)} /></label>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

function RemindPanel({ hotelIds, title, close, onDone, onError }: { hotelIds: string[]; title: string; close: () => void; onDone: (message: string) => void; onError: OnError }) {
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
      const result = await api.adminSendReminders({ hotelIds, channels, ...(subject.trim() ? { subject: subject.trim() } : {}), ...(message.trim() ? { message: message.trim() } : {}) })
      onDone(`Reminder queued · ${result.queued} ${result.queued === 1 ? 'message' : 'messages'}${result.skipped ? ` · ${result.skipped} skipped` : ''}`)
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={title} eyebrow="Reminder" icon="bell" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-remind-form" disabled={busy}>{busy ? 'Sending…' : 'Queue reminder'}</Button></>}>
    <form id="admin-remind-form" className="grid gap-3" onSubmit={submit}>
      <fieldset><legend className="mb-2 text-xs font-medium text-muted">Channels</legend><div className="flex flex-wrap gap-4"><Checkbox checked={email} onChange={setEmail}>Email</Checkbox><Checkbox checked={sms} onChange={setSms}>SMS</Checkbox></div></fieldset>
      <label className={label}>Subject (optional)<input className={`${field} w-full`} maxLength={120} value={subject} onChange={event => setSubject(event.target.value)} /></label>
      <label className={label}>Message (optional)<textarea className={`${field} min-h-24 w-full py-2`} maxLength={1000} value={message} onChange={event => setMessage(event.target.value)} /></label>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

function SuspendPanel({ property, close, onDone, onError }: { property: { id: string; name: string }; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try { await api.adminSuspend(property.id, reason.trim() ? { reason: reason.trim() } : {}); onDone('Hotel suspended') }
    catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Suspend hotel — ${property.name}`} eyebrow="Suspend" icon="alert" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-suspend-form" disabled={busy}>{busy ? 'Saving…' : 'Suspend hotel'}</Button></>}>
    <form id="admin-suspend-form" className="grid gap-3" onSubmit={submit}>
      <p className="text-muted">Suspending makes the workspace read-only and stops guest submissions. You can reactivate it at any time.</p>
      <label className={label}>Reason (optional)<textarea className={`${field} min-h-20 w-full py-2`} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

function EditPanel({ property, close, onDone, onError }: { property: AdminProperty; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [name, setName] = useState(property.name)
  const [city, setCity] = useState(property.city ?? '')
  const [address, setAddress] = useState(property.address ?? '')
  const [email, setEmail] = useState(property.contactEmail ?? '')
  const [phone, setPhone] = useState(property.phone ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try { await api.adminUpdateProperty(property.id, { name: name.trim(), city: city.trim(), address: address.trim(), contactEmail: email.trim(), phone: phone.trim() }); onDone('Hotel details updated') }
    catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Edit hotel — ${property.name}`} eyebrow="Hotel details" icon="edit" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-edit-hotel" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button></>}>
    <form id="admin-edit-hotel" className="grid gap-3" onSubmit={submit}>
      <label className={label}>Hotel name<input className={`${field} w-full`} required minLength={2} maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <label className={label}>City<input className={`${field} w-full`} maxLength={80} value={city} onChange={event => setCity(event.target.value)} /></label>
      <label className={label}>Address<input className={`${field} w-full`} maxLength={200} value={address} onChange={event => setAddress(event.target.value)} /></label>
      <label className={label}>Hotel email<input className={`${field} w-full`} type="email" value={email} onChange={event => setEmail(event.target.value)} /></label>
      <label className={label}>Phone<input className={`${field} w-full`} maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} /></label>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

function PlanPanel({ property, close, onDone, onError }: { property: AdminProperty; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [plan, setPlan] = useState(property.plan ?? 'GROWTH')
  const [cycle, setCycle] = useState(property.cycle ?? 'MONTHLY')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try { await api.adminChangePlan(property.id, { plan, cycle }); onDone(`Plan changed to ${plan}`) }
    catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`Change plan — ${property.name}`} eyebrow="Plan" icon="billing" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-plan-form" disabled={busy}>{busy ? 'Saving…' : 'Change plan'}</Button></>}>
    <form id="admin-plan-form" className="grid gap-3" onSubmit={submit}>
      <div className={label}>Plan<Select name="Plan" value={plan} options={['STARTER', 'GROWTH', 'PRO']} onChange={setPlan} /></div>
      <div className={label}>Billing cycle<Select name="Cycle" value={cycle} options={[['MONTHLY', 'Monthly'], ['YEARLY', 'Yearly']]} onChange={setCycle} /></div>
      <p className="text-muted">Changing the plan does not record a payment. Record a payment to extend access.</p>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

function BulkRemindPanel({ hotelIds, close, onDone, onError }: { hotelIds: string[]; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  return <RemindPanel hotelIds={hotelIds} title={`Send reminder to ${hotelIds.length} ${hotelIds.length === 1 ? 'hotel' : 'hotels'}`} close={close} onDone={onDone} onError={onError} />
}

function ViewAsPanel({ hotelId, hotelName, close, onStart, onError }: { hotelId: string; hotelName: string; close: () => void; onStart: (session: AdminViewSession) => void; onError: OnError }) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (reason.trim().length < 3) { setError('Enter a reason for viewing as this hotel.'); return }
    setBusy(true); setError('')
    try { const result = await api.adminStartViewAs(hotelId, reason.trim()); onStart(result.session) }
    catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={`View as ${hotelName}`} eyebrow="Read-only view" icon="dashboard" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-view-as" disabled={busy}>{busy ? 'Starting…' : 'Start view'}</Button></>}>
    <form id="admin-view-as" className="grid gap-3" onSubmit={submit}>
      <p className="text-muted">Opens a read-only, time-limited view of the hotel workspace. Guest contact details stay hidden. The session is logged.</p>
      <label className={label}>Reason<input className={`${field} w-full`} required minLength={3} maxLength={300} placeholder="e.g. Checking an onboarding issue" value={reason} onChange={event => setReason(event.target.value)} /></label>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

