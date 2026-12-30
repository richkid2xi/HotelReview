import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '@/data/api'
import type {
  AdminAbuseReview, AdminAbuseSpot, AdminHealth, AdminList, AdminOnboarding, AdminOnboardingItem, AdminProfile,
  AdminTeam, AdminTeamMember, AdminTicket, AdminTicketEvent, AdminUserRow,
} from '@/data/api'
import type { AdminAnnouncement, AdminBillingInvoice, AdminReceipt, AdminTemplate } from '@/data/api'
import { ActionDialog, Badge, Button, Checkbox, DataList, Empty, field, label, Panel, Select } from '@/ui/workspace'
import { DetailRow, ErrorLine, Pagination, Stat, adminCan, adminCard, cedis, formatDate, formatDateTime, useDebounced } from './AdminUi'
import { PaymentPanel } from './Workspaces'

type OnError = (error: unknown, setError: (message: string) => void) => void
type PageProps = { admin: AdminProfile; refreshKey: number; onError: OnError; notify: (message: string) => void; onOpenHotel?: (hotelId: string) => void }

// ---------- Overview ----------

export function OverviewPage({ refreshKey, onError, onOpenHotel }: PageProps) {
  const [data, setData] = useState<import('@/data/api').AdminOverview | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminOverview().then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [refreshKey, onError])
  if (!data) return loading ? <p role="status" className="text-muted">Loading overview…</p> : <ErrorLine message={error} />
  return <div className="grid gap-4">
    <ErrorLine message={error} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Active hotels" value={data.active} hint={`${data.archived} archived`} />
      <Stat label="Trial hotels" value={data.trial} hint="Free 30-day trials" />
      <Stat label="Expiring in 7 days" value={data.expiring7} hint="Trial or paid period ends soon" />
      <Stat label="Expired / past due" value={data.expired} hint="Read-only or grace period" />
      <Stat label="Suspended" value={data.suspended} hint="Admin suspension" />
      <Stat label="Monthly revenue" value={cedis(data.monthlyRevenueMinor)} hint={`${data.monthlyPayments} payments this month`} />
      <Stat label="Reviews (30 days)" value={data.reviews30d} hint={`${data.members} members · ${data.spots} spots`} />
      <Stat label="Locked reviews waiting" value={data.lockedReviewsWaiting} hint="Hidden until the hotel renews" />
    </div>
    <section className={`${adminCard} overflow-hidden`}>
      <h2 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Needs action</h2>
      {data.needsAction.length ? <ul className="divide-y divide-line">{data.needsAction.map(item => <li key={item.hotelId}>
        <button type="button" onClick={() => onOpenHotel?.(item.hotelId)} className="flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-left text-[13.5px] hover:bg-hover">
          <strong>{item.hotelName}</strong><Badge tone={item.reason === 'Suspended' || item.reason.includes('Read-only') ? 'urgent' : 'neutral'}>{item.reason}</Badge>
          <span className="text-muted">{item.stage}</span>
          <span className="ml-auto text-xs text-muted">{item.at ? formatDate(item.at) : '—'}</span>
        </button>
      </li>)}</ul> : <Empty icon="check">No hotels need action right now.</Empty>}
    </section>
    {data.failedJobs > 0 && <p className="text-[13px] text-urgent">{data.failedJobs} failed background {data.failedJobs === 1 ? 'job' : 'jobs'}. Check System health.</p>}
  </div>
}

// ---------- Onboarding tracker ----------

export function OnboardingPage({ refreshKey, onError }: PageProps) {
  const [data, setData] = useState<AdminOnboarding | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<AdminOnboardingItem>()
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminOnboarding().then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [refreshKey, onError])
  return <div className="grid gap-4">
    <ErrorLine message={error} />
    {data && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
      <Stat label="Hotels" value={data.summary.total} />
      <Stat label="Complete" value={data.summary.complete} />
      <Stat label="Stuck" value={data.summary.stuck} hint="Needs follow-up" />
      <Stat label="Invited" value={data.summary.stages.invited} />
      <Stat label="Logged in" value={data.summary.stages.loggedIn} />
      <Stat label="First review" value={data.summary.stages.firstReview} />
    </div>}
    <section className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading onboarding…</p> : data && <DataList columns={['Hotel', 'Invited', 'Logged in', 'Zones', 'QR ready', 'First review', 'Status']} widths="1.4fr .6fr .6fr .6fr .6fr .7fr .9fr"
        select={id => setSelected(data.items.find(item => item.hotelId === id))} active={selected?.hotelId}
        empty="No hotels yet."
        rows={data.items.map(item => ({
          id: item.hotelId,
          cells: [
            <span className="grid"><span className="font-medium">{item.hotelName}</span><span className="text-xs text-muted">{item.daysSinceCreated} days old{item.archived ? ' · archived' : ''}</span></span>,
            <Tick on={item.invited} />, <Tick on={item.loggedIn} />, <Tick on={item.zonesAdded} />, <Tick on={item.qrReady} />, <Tick on={item.firstReview} />,
            item.stuck ? <Badge tone="urgent">{item.stuckReason}</Badge> : item.complete ? <Badge tone="good">Complete</Badge> : <Badge>In progress</Badge>,
          ],
          mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{item.hotelName}</strong>{item.stuck ? <Badge tone="urgent">{item.stuckReason}</Badge> : item.complete ? <Badge tone="good">Complete</Badge> : <Badge>In progress</Badge>}</span>
            <span className="text-xs text-muted">Invited {String(item.invited)} · Logged in {String(item.loggedIn)} · Zones {String(item.zonesAdded)} · QR {String(item.qrReady)} · First review {String(item.firstReview)}</span></span>,
        }))} />}
    </section>
    {selected && <Panel title={selected.hotelName} eyebrow="Onboarding tracker" icon="insights" close={() => setSelected(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">
        {[['Invited', selected.invited], ['Logged in', selected.loggedIn], ['Zones added', selected.zonesAdded], ['QR ready', selected.qrReady], ['First review', selected.firstReview]].map(([title, on]) => <div key={String(title)} className="flex items-center justify-between gap-2 py-3"><dt className="text-muted">{title}</dt><dd><Tick on={Boolean(on)} /></dd></div>)}
      </dl>
      {selected.stuckReason && <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent">Stuck: {selected.stuckReason}</p>}
      <p className="text-muted">Created {selected.daysSinceCreated} days ago.</p>
    </Panel>}
  </div>
}

function Tick({ on }: { on: boolean }) {
  return <span className={`inline-flex items-center gap-1 text-xs ${on ? 'text-good' : 'text-muted'}`}>{on ? '✓ Yes' : '— No'}</span>
}

// ---------- Billing ----------

export function BillingPage({ admin, refreshKey, onError, notify }: PageProps) {
  const [data, setData] = useState<(AdminList<AdminBillingInvoice> & { paidTotalMinor: number }) | null>(null)
  const [hotels, setHotels] = useState<{ id: string; name: string }[]>([])
  const [query, setQuery] = useState('')
  const search = useDebounced(query)
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [localKey, setLocalKey] = useState(0)
  const [receipt, setReceipt] = useState<AdminReceipt>()
  const [payHotel, setPayHotel] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setPage(1) }, [search, status])
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminBillingInvoices({ q: search || undefined, status: status || undefined, page, pageSize: 15 })
      .then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [search, status, page, refreshKey, localKey, onError])
  useEffect(() => {
    if (!adminCan(admin, 'billing.write')) return
    api.adminProperties({ pageSize: 100 }).then(result => setHotels(result.items.map(item => ({ id: item.id, name: item.name })))).catch(() => undefined)
  }, [admin, refreshKey])
  const openReceipt = (id: string) => {
    setBusy(true)
    api.adminReceipt(id).then(result => setReceipt(result.receipt)).catch((err: unknown) => onError(err, setError)).finally(() => setBusy(false))
  }
  const exportCsv = () => { api.adminDownload(`/admin/billing/export?${new URLSearchParams({ ...(search ? { q: search } : {}), ...(status ? { status } : {}) }).toString()}`, 'revanta-payments.csv').catch((err: unknown) => onError(err, setError)) }
  return <div className="grid gap-4">
    <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-3`}>
      <input type="search" aria-label="Search payments" placeholder="Search invoice, reference or hotel…" className={`${field} w-full sm:w-72`} value={query} onChange={event => setQuery(event.target.value)} />
      <Select name="Status" value={status} options={[['', 'All statuses'], ['paid', 'Paid'], ['pending', 'Pending'], ['failed', 'Failed']]} onChange={setStatus} />
      <span className="text-[13px] text-muted">Paid total: <strong className="text-fg">{cedis(data?.paidTotalMinor)}</strong></span>
      <div className="ml-auto flex flex-wrap gap-2">
        {adminCan(admin, 'billing.write') && <Button primary icon="plus" onClick={() => { const first = hotels[0]; if (first) setPayHotel(first) }} disabled={!hotels.length}>Record payment</Button>}
        <Button icon="download" onClick={exportCsv}>Export CSV</Button>
      </div>
    </section>
    {adminCan(admin, 'billing.write') && hotels.length > 0 && <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]`}>
      <span className="text-muted">Record a manual payment for:</span>
      <Select name="Hotel for payment" value={payHotel?.id ?? ''} options={hotels.map(hotel => [hotel.id, hotel.name] as [string, string])} onChange={value => { const found = hotels.find(hotel => hotel.id === value); if (found) setPayHotel(found) }} />
    </section>}
    <ErrorLine message={error} />
    <section aria-label="Payment history" className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading payments…</p> : data && <>
        <DataList columns={['Invoice', 'Hotel', 'Method', 'Amount', 'Status', 'Reference', 'Paid']} widths="1.1fr 1.2fr .7fr .9fr .7fr 1.2fr .9fr"
          select={id => openReceipt(String(id))} empty="No payments match these filters."
          rows={data.items.map(invoice => ({
            id: invoice.id,
            cells: [invoice.number, invoice.hotelName, invoice.method, <span className="tabular-nums">{cedis(invoice.amountMinor)}</span>, <Badge tone={invoice.status === 'paid' ? 'good' : 'neutral'}>{invoice.status}</Badge>, <span className="wrap-anywhere text-muted">{invoice.reference || '—'}</span>, formatDate(invoice.paidAt ?? invoice.createdAt)],
            mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{invoice.hotelName}</strong><Badge tone={invoice.status === 'paid' ? 'good' : 'neutral'}>{invoice.status}</Badge></span><span className="text-xs text-muted">{invoice.number} · {invoice.method} · {cedis(invoice.amountMinor)}</span><span className="text-xs text-muted">{formatDate(invoice.paidAt ?? invoice.createdAt)}</span></span>,
          }))} />
        <Pagination page={data.page} pages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} label="payments" onPage={setPage} />
      </>}
    </section>
    {busy && <p role="status" className="text-xs text-muted">Loading receipt…</p>}
    {receipt && <Panel title={`Receipt ${receipt.invoiceNumber}`} eyebrow="Receipt" icon="billing" close={() => setReceipt(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">
        {[['Hotel', receipt.hotelName], ['Invoice', receipt.invoiceNumber], ['Amount', cedis(receipt.amountMinor)], ['Method', receipt.method], ['Reference', receipt.reference || '—'], ['Status', receipt.status], ['Period', `${formatDate(receipt.periodStart)} – ${formatDate(receipt.periodEnd)}`], ['Paid', formatDateTime(receipt.paidAt)], ['Issued by', receipt.issuedBy]].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}
      </dl>
      {receipt.notes && <p className="text-muted">{receipt.notes}</p>}
      <div><Button icon="download" onClick={() => window.print()}>Print receipt</Button></div>
    </Panel>}
    {payHotel && <PaymentPanel property={payHotel} close={() => setPayHotel(null)} onDone={message => { setPayHotel(null); notify(message); setLocalKey(value => value + 1) }} onError={onError} />}
  </div>
}

// ---------- Access help ----------

export function AccessHelpPage({ refreshKey, onError, notify }: PageProps) {
  const [data, setData] = useState<AdminList<AdminUserRow> | null>(null)
  const [query, setQuery] = useState('')
  const search = useDebounced(query)
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<AdminUserRow>()
  const [otp, setOtp] = useState<{ email: string; password: string; expiresAt: number } | null>(null)
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState<import('@/ui/workspace').DialogAction>()
  useEffect(() => { setPage(1) }, [search, status])
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminUsers({ q: search || undefined, status: status || undefined, page, pageSize: 15 })
      .then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [search, status, page, refreshKey, onError])
  const run = async (label: string, action: () => Promise<string>) => {
    if (busy) return
    setBusy(label); setError('')
    try { const message = await action(); notify(message) } catch (err) { onError(err, setError) } finally { setBusy('') }
  }
  const issueOtp = (user: AdminUserRow) => { setConfirm({
    title: 'Issue one-time password?', message: `An expiring one-time password will replace ${user.email}'s current password. They must change it at login.`, confirm: 'Issue password',
    run: async () => {
      try {
        const result = await api.adminOneTimePassword(user.id, 60)
        setOtp({ email: user.email, password: result.temporaryPassword, expiresAt: result.expiresAt })
        notify('One-time password issued')
      } catch (err) { onError(err, () => undefined); throw err }
    },
  }) }
  return <div className="grid gap-4">
    <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-3`}>
      <input type="search" aria-label="Find user" placeholder="Search user name, email, phone or hotel…" className={`${field} w-full sm:w-80`} value={query} onChange={event => setQuery(event.target.value)} />
      <Select name="Account status" value={status} options={[['', 'All statuses'], ['ACTIVE', 'Active'], ['INVITED', 'Invited'], ['DEACTIVATED', 'Deactivated'], ['ARCHIVED', 'Archived']]} onChange={setStatus} />
      {loading && <span role="status" className="text-xs text-muted">Loading…</span>}
    </section>
    <ErrorLine message={error} />
    {otp && <section role="status" className={`${adminCard} grid gap-1 border border-accent/40 px-4 py-3 text-[13px]`}>
      <p className="font-semibold">One-time password for {otp.email} (shown once)</p>
      <p className="font-mono text-[15px] selection:bg-accent-soft">{otp.password}</p>
      <p className="text-muted">Expires {formatDateTime(otp.expiresAt)}. The user must change it at login.</p>
      <div><Button onClick={() => setOtp(null)}>Dismiss</Button></div>
    </section>}
    <section aria-label="Users" className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading users…</p> : data && <>
        <DataList columns={['User', 'Hotel', 'Role', 'Status', 'Last login', '2FA/OTP']} widths="1.4fr 1.2fr .7fr .7fr .9fr .8fr"
          select={id => setSelected(data.items.find(item => item.id === id))} active={selected?.id} empty="No users match this search."
          rows={data.items.map(user => ({
            id: user.id,
            cells: [<span className="grid"><span className="font-medium">{user.name}</span><span className="wrap-anywhere text-xs text-muted">{user.email}</span></span>, user.hotelName, user.role, <Badge tone={user.status === 'ACTIVE' ? 'good' : 'neutral'}>{user.status}</Badge>, formatDate(user.lastLoginAt), user.otpPending ? <Badge tone="urgent">OTP pending</Badge> : <Badge>None</Badge>],
            mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{user.name}</strong><Badge tone={user.status === 'ACTIVE' ? 'good' : 'neutral'}>{user.status}</Badge></span><span className="wrap-anywhere text-xs text-muted">{user.email} · {user.hotelName}</span></span>,
          }))} />
        <Pagination page={data.page} pages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} label="users" onPage={setPage} />
      </>}
    </section>
    {selected && <Panel title={selected.name} eyebrow="Access help" icon="help" close={() => setSelected(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">
        {[['Email', selected.email], ['Hotel', selected.hotelName], ['Role', selected.role], ['Status', selected.status], ['First login pending', selected.firstLogin ? 'Yes' : 'No'], ['Last login', formatDate(selected.lastLoginAt)], ['Sign-in account', selected.hasAuth ? 'Linked' : 'Missing'], ['One-time password', selected.otpPending ? `Expires ${formatDateTime(selected.otpExpiresAt)}` : 'None']].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}
      </dl>
      <div className="grid gap-2">
        <Button icon="bell" disabled={Boolean(busy)} onClick={() => void run('reset', async () => { await api.adminResetLink(selected.id); return 'Password reset email queued' })}>{busy === 'reset' ? 'Sending…' : 'Send password reset link'}</Button>
        <Button icon="shield" disabled={Boolean(busy)} onClick={() => issueOtp(selected)}>Issue one-time password</Button>
        <Button icon="check" disabled={Boolean(busy)} onClick={() => void run('verify', async () => { await api.adminResendVerification(selected.id); return 'Verification message queued' })}>{busy === 'verify' ? 'Sending…' : 'Resend verification'}</Button>
        <Button icon="refresh" disabled={Boolean(busy)} onClick={() => void run('unlock', async () => { const result = await api.adminUnlockUser(selected.id); return `Account unlocked · status ${result.status}` })}>{busy === 'unlock' ? 'Unlocking…' : 'Unlock account'}</Button>
        <Button icon="logout" disabled={Boolean(busy)} onClick={() => void run('revoke', async () => { await api.adminRevokeSessions(selected.id); return 'Sessions revoked' })}>{busy === 'revoke' ? 'Revoking…' : 'Revoke sessions'}</Button>
      </div>
      <p className="text-xs text-muted">Admins never see stored passwords. One-time passwords are shown once and expire.</p>
    </Panel>}
    {confirm && <ActionDialog action={confirm} close={() => setConfirm(undefined)} />}
  </div>
}

// ---------- Support ----------

export function SupportPage({ refreshKey, onError, notify }: PageProps) {
  const [data, setData] = useState<AdminList<AdminTicket> & { assignees: { id: string; name: string; email: string }[] } | null>(null)
  const [query, setQuery] = useState('')
  const search = useDebounced(query)
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [localKey, setLocalKey] = useState(0)
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<AdminTicket>()
  const [detail, setDetail] = useState<{ ticket: AdminTicket; events: AdminTicketEvent[] } | null>(null)
  const [note, setNote] = useState('')
  useEffect(() => { setPage(1) }, [search, status])
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminTickets({ q: search || undefined, status: status || undefined, page, pageSize: 15 })
      .then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [search, status, page, refreshKey, localKey, onError])
  const loadDetail = useCallback((ticketId: string) => {
    api.adminTicket(ticketId).then(result => setDetail(result)).catch((err: unknown) => onError(err, setError))
  }, [onError])
  useEffect(() => { if (selected) loadDetail(selected.id) }, [selected, loadDetail])
  const patch = async (body: { status?: string; priority?: string; assigneeId?: string | null }) => {
    if (!selected) return
    try { const result = await api.adminUpdateTicket(selected.id, body); setSelected(result.ticket); setLocalKey(value => value + 1); notify('Ticket updated') }
    catch (err) { onError(err, setError) }
  }
  const addNote = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected || !note.trim()) return
    try { await api.adminAddTicketNote(selected.id, note.trim()); setNote(''); loadDetail(selected.id); notify('Note added') }
    catch (err) { onError(err, setError) }
  }
  return <div className="grid gap-4">
    <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-3`}>
      <input type="search" aria-label="Search tickets" placeholder="Search subject, body or hotel…" className={`${field} w-full sm:w-72`} value={query} onChange={event => setQuery(event.target.value)} />
      <Select name="Ticket status" value={status} options={[['', 'All statuses'], ['OPEN', 'Open'], ['PENDING', 'Pending'], ['RESOLVED', 'Resolved'], ['CLOSED', 'Closed']]} onChange={setStatus} />
      <div className="ml-auto"><Button primary icon="plus" onClick={() => setCreating(true)}>New ticket</Button></div>
    </section>
    <ErrorLine message={error} />
    <section aria-label="Support tickets" className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading tickets…</p> : data && <>
        <DataList columns={['Subject', 'Hotel', 'Priority', 'Status', 'Assignee', 'Updated']} widths="1.6fr 1fr .7fr .7fr 1.1fr .9fr"
          select={id => setSelected(data.items.find(item => item.id === id))} active={selected?.id} empty="No support tickets yet."
          rows={data.items.map(ticket => ({
            id: ticket.id,
            cells: [<span className="font-medium">{ticket.subject}</span>, ticket.hotelName ?? '—', ticket.priority, <Badge tone={ticket.status === 'OPEN' ? 'urgent' : ticket.status === 'RESOLVED' ? 'good' : 'neutral'}>{ticket.status}</Badge>, ticket.assigneeEmail ?? 'Unassigned', formatDateTime(ticket.updatedAt)],
            mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{ticket.subject}</strong><Badge>{ticket.status}</Badge></span><span className="text-xs text-muted">{ticket.hotelName ?? 'No hotel'} · {ticket.priority} · {formatDateTime(ticket.updatedAt)}</span></span>,
          }))} />
        <Pagination page={data.page} pages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} label="tickets" onPage={setPage} />
      </>}
    </section>
    {creating && <NewTicketPanel close={() => setCreating(false)} onDone={message => { setCreating(false); notify(message); setLocalKey(value => value + 1) }} onError={onError} />}
    {selected && <Panel title={selected.subject} eyebrow="Support ticket" icon="inbox" close={() => { setSelected(undefined); setDetail(null) }}>
      <dl className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-page px-4 py-3 text-[13px]">
        <DetailRow title="Hotel">{selected.hotelName ?? '—'}</DetailRow><DetailRow title="Created by">{selected.createdByEmail ?? '—'}</DetailRow>
        <DetailRow title="Created">{formatDateTime(selected.createdAt)}</DetailRow><DetailRow title="Priority">{selected.priority}</DetailRow>
      </dl>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className={label}>Status<Select name="Ticket status" value={selected.status} options={[['OPEN', 'Open'], ['PENDING', 'Pending'], ['RESOLVED', 'Resolved'], ['CLOSED', 'Closed']]} onChange={value => void patch({ status: value })} /></div>
        <div className={label}>Priority<Select name="Ticket priority" value={selected.priority} options={[['LOW', 'Low'], ['NORMAL', 'Normal'], ['HIGH', 'High'], ['URGENT', 'Urgent']]} onChange={value => void patch({ priority: value })} /></div>
        <div className={`${label} sm:col-span-2`}>Assignee<Select name="Assignee" value={selected.assigneeId ?? ''} options={[['', 'Unassigned'], ...(data?.assignees.map(user => [user.id, `${user.name} (${user.email})`] as [string, string]) ?? [])]} onChange={value => void patch({ assigneeId: value || null })} /></div>
      </div>
      <p className="whitespace-pre-wrap rounded-xl border border-line p-3 text-[13px]">{selected.body}</p>
      <section className="grid gap-2"><h3 className="text-[13.5px] font-semibold">History</h3>
        {detail?.events.map(event => <div key={event.id} className="rounded-lg bg-page px-3 py-2 text-[13px]"><div className="flex items-center gap-2"><Badge>{event.kind}</Badge><span className="text-xs text-muted">{event.authorEmail} · {formatDateTime(event.createdAt)}</span></div><p className="mt-1 whitespace-pre-wrap wrap-anywhere">{event.body}</p></div>)}
      </section>
      <form className="grid gap-2" onSubmit={addNote}>
        <label className={label}>Add note<textarea className={`${field} min-h-20 w-full py-2`} maxLength={3000} value={note} onChange={event => setNote(event.target.value)} /></label>
        <Button primary type="submit" disabled={!note.trim()}>Add note</Button>
      </form>
    </Panel>}
  </div>
}

function NewTicketPanel({ close, onDone, onError }: { close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [hotels, setHotels] = useState<{ id: string; name: string }[]>([])
  const [hotelId, setHotelId] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [priority, setPriority] = useState('NORMAL')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.adminProperties({ pageSize: 100 }).then(result => setHotels(result.items.map(item => ({ id: item.id, name: item.name })))).catch(() => undefined) }, [])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try { await api.adminCreateTicket({ ...(hotelId ? { hotelId } : {}), subject: subject.trim(), body: body.trim(), priority }); onDone('Support ticket created') }
    catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title="New support ticket" eyebrow="Support" icon="inbox" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-new-ticket" disabled={busy}>{busy ? 'Saving…' : 'Create ticket'}</Button></>}>
    <form id="admin-new-ticket" className="grid gap-3" onSubmit={submit}>
      <div className={label}>Hotel (optional)<Select name="Hotel" value={hotelId} options={[['', 'No hotel'], ...hotels.map(hotel => [hotel.id, hotel.name] as [string, string])]} onChange={setHotelId} /></div>
      <label className={label}>Subject<input className={`${field} w-full`} required minLength={2} maxLength={160} value={subject} onChange={event => setSubject(event.target.value)} /></label>
      <label className={label}>Request<textarea className={`${field} min-h-28 w-full py-2`} required minLength={2} maxLength={5000} value={body} onChange={event => setBody(event.target.value)} /></label>
      <div className={label}>Priority<Select name="Priority" value={priority} options={[['LOW', 'Low'], ['NORMAL', 'Normal'], ['HIGH', 'High'], ['URGENT', 'Urgent']]} onChange={setPriority} /></div>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

// ---------- Announcements ----------

export function AnnouncementsPage({ refreshKey, onError, notify }: PageProps) {
  const [data, setData] = useState<AdminList<AdminAnnouncement> | null>(null)
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [localKey, setLocalKey] = useState(0)
  const [creating, setCreating] = useState(false)
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminAnnouncements({ page, pageSize: 15 }).then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [page, refreshKey, localKey, onError])
  return <div className="grid gap-4">
    <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-3`}>
      <p className="text-[13px] text-muted">Send in-app and email messages to all hotels or a filtered group.</p>
      <div className="ml-auto"><Button primary icon="plus" onClick={() => setCreating(true)}>New announcement</Button></div>
    </section>
    <ErrorLine message={error} />
    <section aria-label="Announcements" className={`${adminCard} overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading announcements…</p> : data && (data.items.length ? <ul className="divide-y divide-line">{data.items.map(item => <li key={item.id} className="grid gap-1 px-5 py-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-2"><strong>{item.title}</strong><Badge>{item.audience}</Badge>{item.inApp && <Badge tone="good">In-app</Badge>}{item.email && <Badge tone="good">Email</Badge>}<span className="ml-auto text-xs text-muted">{formatDateTime(item.createdAt)}</span></div>
        <p className="line-clamp-2 text-muted">{item.body}</p>
        <span className="text-xs text-muted">{item.recipientsCount} hotels · by {item.createdByEmail}</span>
      </li>)}</ul> : <Empty icon="bell">No announcements sent yet.</Empty>)}
      {data && <Pagination page={data.page} pages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} label="announcements" onPage={setPage} />}
    </section>
    {creating && <AnnouncementPanel close={() => setCreating(false)} onDone={message => { setCreating(false); notify(message); setLocalKey(value => value + 1) }} onError={onError} />}
  </div>
}

function AnnouncementPanel({ close, onDone, onError }: { close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [audience, setAudience] = useState<'ALL' | 'FILTERED'>('ALL')
  const [plan, setPlan] = useState('')
  const [stage, setStage] = useState('')
  const [inApp, setInApp] = useState(true)
  const [email, setEmail] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!inApp && !email) { setError('Choose in-app, email, or both.'); return }
    setBusy(true); setError('')
    try {
      const filter = audience === 'FILTERED' ? { ...(plan ? { plan } : {}), ...(stage ? { stage } : {}) } : undefined
      if (audience === 'FILTERED' && (!plan && !stage)) { setError('Choose at least one filter.'); setBusy(false); return }
      const result = await api.adminSendAnnouncement({ title: title.trim(), body: body.trim(), audience, ...(filter ? { filter } : {}), inApp, email })
      onDone(`Announcement sent · ${result.recipients} hotels · ${result.notifications} in-app · ${result.emailsQueued} emails queued`)
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title="New announcement" eyebrow="Announcements" icon="bell" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-announcement" disabled={busy}>{busy ? 'Sending…' : 'Send announcement'}</Button></>}>
    <form id="admin-announcement" className="grid gap-3" onSubmit={submit}>
      <label className={label}>Title<input className={`${field} w-full`} required minLength={2} maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label className={label}>Message<textarea className={`${field} min-h-28 w-full py-2`} required minLength={2} maxLength={5000} value={body} onChange={event => setBody(event.target.value)} /></label>
      <div className={label}>Audience<Select name="Audience" value={audience} options={[['ALL', 'All hotels'], ['FILTERED', 'Filtered group']]} onChange={value => setAudience(value as typeof audience)} /></div>
      {audience === 'FILTERED' && <div className="grid gap-2 sm:grid-cols-2">
        <div className={label}>Plan<Select name="Filter plan" value={plan} options={[['', 'Any plan'], ['STARTER', 'Starter'], ['GROWTH', 'Growth'], ['PRO', 'Pro']]} onChange={setPlan} /></div>
        <div className={label}>Stage<Select name="Filter stage" value={stage} options={[['', 'Any stage'], ['Trial', 'Trial'], ['Active', 'Active'], ['Past due', 'Past due'], ['Read-only', 'Read-only']]} onChange={setStage} /></div>
      </div>}
      <fieldset><legend className="mb-1 text-xs font-medium text-muted">Channels</legend><div className="flex gap-4"><Checkbox checked={inApp} onChange={setInApp}>In-app</Checkbox><Checkbox checked={email} onChange={setEmail}>Email</Checkbox></div></fieldset>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

// ---------- Templates ----------

export function TemplatesPage({ refreshKey, onError, notify }: PageProps) {
  const [data, setData] = useState<{ items: AdminTemplate[] } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [localKey, setLocalKey] = useState(0)
  const [editing, setEditing] = useState<AdminTemplate | null>(null)
  const [confirm, setConfirm] = useState<import('@/ui/workspace').DialogAction>()
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminTemplates().then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [refreshKey, localKey, onError])
  const setDefault = async (template: AdminTemplate) => {
    try {
      if (template.builtin) await api.adminSaveTemplate({ name: template.name, questions: template.questions, isDefault: true, position: 0 })
      else await api.adminUpdateTemplate(template.id, { isDefault: true })
      notify(`${template.name} is now the default for new hotels`)
      setLocalKey(value => value + 1)
    } catch (err) { onError(err, () => undefined) }
  }
  const remove = (template: AdminTemplate) => setConfirm({
    title: `Delete ${template.name}?`, message: 'New hotels will no longer start from this template. Existing hotel forms are unchanged.', confirm: 'Delete',
    run: async () => { try { await api.adminDeleteTemplate(template.id); notify('Template deleted'); setLocalKey(value => value + 1) } catch (err) { onError(err, () => undefined); throw err } },
  })
  return <div className="grid gap-4">
    <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-3`}>
      <p className="text-[13px] text-muted">These templates are the default question sets new hotels start from.</p>
      <div className="ml-auto"><Button primary icon="plus" onClick={() => setEditing({ id: 'new', name: '', questions: [], builtin: false, isDefault: false, position: 0 })}>New template</Button></div>
    </section>
    <ErrorLine message={error} />
    <section aria-label="Default templates" className={`${adminCard} overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading templates…</p> : data && (data.items.length ? <ul className="divide-y divide-line">{data.items.map(template => <li key={template.id} className="flex flex-wrap items-center gap-2 px-5 py-3 text-[13px]">
        <span className="grid min-w-0"><strong>{template.name}</strong><span className="text-xs text-muted">{template.questions.length} questions{template.builtin ? ' · built-in' : template.updatedByEmail ? ` · edited by ${template.updatedByEmail}` : ''}</span></span>
        {template.isDefault && <Badge tone="good">Default</Badge>}
        <span className="ml-auto flex flex-wrap gap-1.5">
          <Button onClick={() => setEditing(template)}>Edit</Button>
          {!template.isDefault && <Button onClick={() => void setDefault(template)}>Set default</Button>}
          {!template.builtin && <Button icon="trash" onClick={() => remove(template)}>Delete</Button>}
        </span>
      </li>)}</ul> : <Empty icon="questions">No default templates. New hotels use the built-in General questions.</Empty>)}
    </section>
    {editing && <TemplateEditor template={editing} close={() => setEditing(null)} onDone={message => { setEditing(null); notify(message); setLocalKey(value => value + 1) }} onError={onError} />}
    {confirm && <ActionDialog action={confirm} close={() => setConfirm(undefined)} />}
  </div>
}

function TemplateEditor({ template, close, onDone, onError }: { template: AdminTemplate; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [name, setName] = useState(template.name)
  const [isDefault, setIsDefault] = useState(template.isDefault)
  const [questions, setQuestions] = useState(template.questions.length ? template.questions : [{ id: `q-${Date.now()}`, text: '', type: 'Stars' as const, required: false, options: [] as string[], show: 'Always' as const }])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const update = (index: number, patch: Partial<typeof questions[number]>) => setQuestions(list => list.map((item, i) => i === index ? { ...item, ...patch } : item))
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const clean = questions.map(item => ({ ...item, text: item.text.trim() })).filter(item => item.text)
    if (!name.trim()) { setError('Enter a template name.'); return }
    if (!clean.length) { setError('Add at least one question.'); return }
    setBusy(true); setError('')
    try {
      if (template.id === 'new' || template.builtin) await api.adminSaveTemplate({ name: name.trim(), questions: clean, isDefault, position: template.position ?? 0 })
      else await api.adminUpdateTemplate(template.id, { name: name.trim(), questions: clean, isDefault, position: template.position ?? 0 })
      onDone(`Template ${name.trim()} saved`)
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title={template.id === 'new' ? 'New template' : `Edit ${template.name}`} eyebrow="Default template" icon="questions" close={close} customFooter footer={<><Button onClick={close}>Cancel</Button><Button primary type="submit" form="admin-template" disabled={busy}>{busy ? 'Saving…' : 'Save template'}</Button></>}>
    <form id="admin-template" className="grid gap-3" onSubmit={submit}>
      <label className={label}>Name<input className={`${field} w-full`} required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
      <Checkbox checked={isDefault} onChange={setIsDefault}>Use as default for new hotels</Checkbox>
      <div className="grid gap-2">{questions.map((question, index) => <div key={question.id} className="grid gap-2 rounded-xl border border-line p-3">
        <label className={label}>Question {index + 1}<input className={`${field} w-full`} maxLength={300} placeholder="e.g. How was your stay?" value={question.text} onChange={event => update(index, { text: event.target.value })} /></label>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className={label}>Type<Select name="Question type" value={question.type} options={['Stars', 'Yes / no', 'Single choice', 'Multiple choice', 'Short text']} onChange={value => update(index, { type: value as typeof question.type })} /></div>
          <div className={label}>Show<Select name="Show when" value={question.show} options={[['Always', 'Always'], ['Low', 'Low rating'], ['High', 'High rating']]} onChange={value => update(index, { show: value as typeof question.show })} /></div>
        </div>
        {(question.type === 'Single choice' || question.type === 'Multiple choice') && <label className={label}>Choices (comma separated)<input className={`${field} w-full`} placeholder="e.g. Rooms, Restaurant, Front desk" value={question.options.join(', ')} onChange={event => update(index, { options: event.target.value.split(',').map(option => option.trim()).filter(Boolean) })} /></label>}
        <div className="flex items-center justify-between gap-2"><Checkbox checked={question.required} onChange={value => update(index, { required: value })}>Required</Checkbox>
          <button type="button" className="text-xs text-urgent hover:underline" disabled={questions.length <= 1} onClick={() => setQuestions(list => list.filter((_, i) => i !== index))}>Remove</button></div>
      </div>)}</div>
      <Button icon="plus" onClick={() => setQuestions(list => [...list, { id: `q-${Date.now()}`, text: '', type: 'Stars', required: false, options: [], show: 'Always' }])}>Add question</Button>
      <ErrorLine message={error} />
    </form>
  </Panel>
}

// ---------- Abuse control ----------

export function AbusePage({ refreshKey, onError, notify }: PageProps) {
  const [reviews, setReviews] = useState<AdminList<AdminAbuseReview> | null>(null)
  const [spots, setSpots] = useState<AdminList<AdminAbuseSpot> | null>(null)
  const [flagged, setFlagged] = useState('all')
  const [reviewQuery, setReviewQuery] = useState('')
  const reviewSearch = useDebounced(reviewQuery)
  const [spotQuery, setSpotQuery] = useState('')
  const spotSearch = useDebounced(spotQuery)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [localKey, setLocalKey] = useState(0)
  const [review, setReview] = useState<AdminAbuseReview>()
  const [spot, setSpot] = useState<AdminAbuseSpot>()
  const [limit, setLimit] = useState('20')
  const [confirm, setConfirm] = useState<import('@/ui/workspace').DialogAction>()
  useEffect(() => {
    let alive = true
    setLoading(true)
    Promise.all([api.adminAbuseReviews({ flagged, q: reviewSearch || undefined, pageSize: 15 }), api.adminAbuseSpots({ q: spotSearch || undefined, pageSize: 15 })])
      .then(([reviewList, spotList]) => { if (alive) { setReviews(reviewList); setSpots(spotList); setError('') } })
      .catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [flagged, reviewSearch, spotSearch, refreshKey, localKey, onError])
  useEffect(() => { if (spot) setLimit(String(spot.hourlyLimit)) }, [spot])
  const flag = async (reason: string) => {
    if (!review) return
    try { await api.adminFlagReview(review.id, reason || undefined); notify('Review flagged and hidden'); setReview(undefined); setLocalKey(value => value + 1) }
    catch (err) { onError(err, () => undefined) }
  }
  const unflag = async () => {
    if (!review) return
    try { await api.adminUnflagReview(review.id); notify('Review unflagged'); setReview(undefined); setLocalKey(value => value + 1) }
    catch (err) { onError(err, () => undefined) }
  }
  const saveSpot = async (active?: boolean) => {
    if (!spot) return
    const value = Math.floor(Number(limit))
    if (!Number.isFinite(value) || value < 1 || value > 500) { setError('Hourly limit must be 1 to 500.'); return }
    try { const result = await api.adminUpdateAbuseSpot(spot.id, { hourlyLimit: value, ...(active !== undefined ? { active } : {}) }); setSpot({ ...spot, ...result.spot }); notify('QR code updated'); setLocalKey(value => value + 1) }
    catch (err) { onError(err, () => undefined) }
  }
  const regenerate = (item: AdminAbuseSpot) => setConfirm({
    title: `Regenerate QR code for ${item.name}?`, message: 'The old guest link stops working at once. Download and print the new QR code.', confirm: 'Regenerate',
    run: async () => { try { const result = await api.adminRegenerateSpot(item.id); notify(`New token: ${result.spot.publicToken}`); setSpot(undefined); setLocalKey(value => value + 1) } catch (err) { onError(err, () => undefined); throw err } },
  })
  return <div className="grid gap-4">
    <ErrorLine message={error} />
    <section aria-label="Review abuse" className={`${adminCard} overflow-hidden`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="text-[13.5px] font-semibold">Spam review control</h2>
        <input type="search" aria-label="Search reviews" placeholder="Reference or hotel…" className={`${field} w-48`} value={reviewQuery} onChange={event => setReviewQuery(event.target.value)} />
        <Select name="Flag filter" value={flagged} options={[['all', 'All reviews'], ['true', 'Flagged only'], ['false', 'Not flagged']]} onChange={setFlagged} />
      </div>
      <div className="@container/list">
        {!reviews && loading ? <p role="status" className="px-5 py-6 text-muted">Loading reviews…</p> : reviews && <DataList columns={['Reference', 'Hotel', 'Spot', 'Rating', 'Signals', 'Flagged', 'Date']} widths="1.1fr 1.1fr 1fr .5fr .9fr .7fr .8fr"
          select={id => setReview(reviews.items.find(item => item.id === id))} active={review?.id} empty="No reviews found."
          rows={reviews.items.map(item => ({
            id: item.id,
            cells: [item.reference, item.hotelName, item.spotName, `${item.rating} / 5`, <span className="font-mono text-[11px] text-muted">{item.deviceSignal ?? '—'} / {item.ipSignal ?? '—'}</span>, item.flagged ? <Badge tone="urgent">Flagged</Badge> : <Badge>Clear</Badge>, formatDate(item.createdAt)],
            mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{item.reference}</strong>{item.flagged ? <Badge tone="urgent">Flagged</Badge> : <Badge>Clear</Badge>}</span><span className="text-xs text-muted">{item.hotelName} · {item.spotName} · {item.rating}/5</span></span>,
          }))} />}
      </div>
    </section>
    <section aria-label="QR abuse control" className={`${adminCard} overflow-hidden`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="text-[13.5px] font-semibold">QR codes and rate limits</h2>
        <input type="search" aria-label="Search QR codes" placeholder="Hotel, spot or token…" className={`${field} w-56`} value={spotQuery} onChange={event => setSpotQuery(event.target.value)} />
      </div>
      <div className="@container/list">
        {!spots && loading ? <p role="status" className="px-5 py-6 text-muted">Loading QR codes…</p> : spots && <DataList columns={['Spot', 'Hotel', 'Zone', 'Status', 'Limit', 'Scans', 'Token']} widths="1.1fr 1.1fr .8fr .7fr .6fr .5fr 1.1fr"
          select={id => setSpot(spots.items.find(item => item.id === id))} active={spot?.id} empty="No QR codes found."
          rows={spots.items.map(item => ({
            id: item.id,
            cells: [<span className="font-medium">{item.name}</span>, item.hotelName, item.zoneName, <Badge tone={item.active ? 'good' : 'neutral'}>{item.active ? 'Active' : 'Disabled'}</Badge>, `${item.hourlyLimit}/hr`, String(item.scans), <span className="font-mono text-[11px] text-muted">{item.publicToken.slice(0, 12)}…</span>],
            mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{item.name}</strong><Badge tone={item.active ? 'good' : 'neutral'}>{item.active ? 'Active' : 'Disabled'}</Badge></span><span className="text-xs text-muted">{item.hotelName} · {item.hourlyLimit}/hr · {item.scans} scans</span></span>,
          }))} />}
      </div>
    </section>
    {review && <Panel title={review.reference} eyebrow="Abuse control" icon="alert" close={() => setReview(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">
        {[['Hotel', review.hotelName], ['Spot', review.spotName], ['Rating', `${review.rating} / 5`], ['Date', formatDateTime(review.createdAt)], ['Device signal', review.deviceSignal ?? '—'], ['IP signal', review.ipSignal ?? '—'], ['Flagged', review.flagged ? `Yes · ${review.flagReason ?? 'Spam'} · ${formatDateTime(review.flaggedAt)}` : 'No']].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}
      </dl>
      {review.flagged ? <Button icon="check" onClick={() => void unflag()}>Unflag review</Button> : <>
        <Button icon="alert" onClick={() => void flag('Spam')}>Flag as spam (default reason)</Button>
        <Button icon="alert" onClick={() => void flag('Duplicate submission')}>Flag as duplicate</Button>
        <Button icon="alert" onClick={() => void flag('Abusive content')}>Flag as abuse</Button>
      </>}
    </Panel>}
    {spot && <Panel title={spot.name} eyebrow="QR code" icon="qr" close={() => setSpot(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">
        {[['Hotel', spot.hotelName], ['Zone', spot.zoneName], ['Status', spot.active ? 'Active' : 'Disabled'], ['Scans', String(spot.scans)], ['Token', spot.publicToken]].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-mono text-[12px] font-medium">{value}</dd></div>)}
      </dl>
      <label className={label}>Rate limit per hour<input className={`${field} w-full`} type="number" min="1" max="500" value={limit} onChange={event => setLimit(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <Button primary onClick={() => void saveSpot()}>Save limit</Button>
        <Button onClick={() => void saveSpot(!spot.active)}>{spot.active ? 'Disable QR code' : 'Enable QR code'}</Button>
        <Button icon="refresh" onClick={() => regenerate(spot)}>Regenerate token</Button>
      </div>
    </Panel>}
    {confirm && <ActionDialog action={confirm} close={() => setConfirm(undefined)} />}
  </div>
}

// ---------- Admin team ----------

const permissionLabels: Record<string, string> = {
  overview: 'Overview', 'hotels.read': 'View hotels', 'hotels.write': 'Edit hotels', 'billing.read': 'View billing', 'billing.write': 'Record payments',
  'team.manage': 'Manage admin team', 'access.help': 'Access help', support: 'Support tickets', 'view-as': 'View as hotel', announcements: 'Announcements',
  templates: 'Default templates', abuse: 'Abuse control', health: 'System health', 'audit.read': 'Audit log', jobs: 'Run jobs',
}

export function AdminTeamPage({ admin, refreshKey, onError, notify }: PageProps) {
  const [data, setData] = useState<AdminTeam | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [localKey, setLocalKey] = useState(0)
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<AdminTeamMember>()
  const [actions, setActions] = useState<import('@/data/api').AdminList<import('@/data/api').AdminActionRow> | null>(null)
  const [confirm, setConfirm] = useState<import('@/ui/workspace').DialogAction>()
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminAdmins().then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [refreshKey, localKey, onError])
  useEffect(() => { if (!selected) { setActions(null); return } api.adminAdminActions(selected.id, { pageSize: 20 }).then(setActions).catch(() => undefined) }, [selected])
  const update = async (id: string, body: { role?: string; permissions?: string[]; active?: boolean }) => {
    try { await api.adminUpdateAdmin(id, body); notify('Admin updated'); setLocalKey(value => value + 1) } catch (err) { onError(err, () => undefined) }
  }
  const deactivate = (member: AdminTeamMember) => setConfirm({
    title: `Deactivate ${member.name}?`, message: 'This admin can no longer sign in to the admin area.', confirm: 'Deactivate',
    run: async () => { try { await api.adminDeactivateAdmin(member.id); notify('Admin deactivated'); setSelected(undefined); setLocalKey(value => value + 1) } catch (err) { onError(err, () => undefined); throw err } },
  })
  const canManage = adminCan(admin, 'team.manage')
  return <div className="grid gap-4">
    <section className={`${adminCard} flex flex-wrap items-center gap-2 px-4 py-3`}>
      <p className="text-[13px] text-muted">Roles: Owner (full), Support (hotels, tickets, access help), Finance (billing, audit).</p>
      <div className="ml-auto"><Button primary icon="plus" disabled={!canManage} onClick={() => setCreating(true)}>Invite admin</Button></div>
    </section>
    <ErrorLine message={error} />
    <section aria-label="Admin team" className={`${adminCard} @container/list overflow-hidden`}>
      {!data && loading ? <p role="status" className="px-5 py-8 text-muted">Loading admin team…</p> : data && <DataList columns={['Admin', 'Role', 'Extra permissions', 'Status', 'Actions', 'Added']} widths="1.5fr .7fr 1.3fr .6fr .5fr .9fr"
        select={id => setSelected(data.items.find(item => item.id === id))} active={selected?.id} empty="No admins yet."
        rows={data.items.map(member => ({
          id: member.id,
          cells: [<span className="grid"><span className="font-medium">{member.name}</span><span className="wrap-anywhere text-xs text-muted">{member.email}</span></span>, member.roleLabel, member.permissions.length ? member.permissions.join(', ') : '—', <Badge tone={member.active ? 'good' : 'urgent'}>{member.active ? 'Active' : 'Deactivated'}</Badge>, String(member.actions), formatDate(member.createdAt)],
          mobile: <span className="grid gap-1"><span className="flex items-center justify-between gap-2"><strong>{member.name}</strong><Badge tone={member.active ? 'good' : 'urgent'}>{member.roleLabel}</Badge></span><span className="wrap-anywhere text-xs text-muted">{member.email}</span></span>,
        }))} />}
    </section>
    {creating && <InviteAdminPanel roles={data?.roles ?? []} permissions={data?.availablePermissions ?? []} close={() => setCreating(false)} onDone={message => { setCreating(false); notify(message); setLocalKey(value => value + 1) }} onError={onError} />}
    {selected && <Panel title={selected.name} eyebrow="Admin member" icon="shield" close={() => setSelected(undefined)}>
      <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page px-4 text-[13px]">
        {[['Email', selected.email], ['Role', selected.roleLabel], ['Status', selected.active ? 'Active' : 'Deactivated'], ['Added', formatDate(selected.createdAt)]].map(([title, value]) => <div key={title} className="grid gap-1 py-3"><dt className="text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}
      </dl>
      {canManage && <>
        <div className={label}>Role<Select name="Admin role" value={selected.roleLabel} options={[['Owner', 'Owner'], ['Support', 'Support'], ['Finance', 'Finance']]} onChange={value => void update(selected.id, { role: value })} /></div>
        <div className="grid gap-1">{(data?.availablePermissions ?? []).map(permission => <Checkbox key={permission} checked={selected.permissions.includes(permission)} onChange={value => void update(selected.id, { permissions: value ? [...selected.permissions, permission] : selected.permissions.filter(item => item !== permission) })}>{permissionLabels[permission] ?? permission}</Checkbox>)}</div>
        {selected.active && selected.id !== admin.id && <Button icon="alert" onClick={() => deactivate(selected)}>Deactivate admin</Button>}
      </>}
      <section className="grid gap-2"><h3 className="text-[13.5px] font-semibold">Recent actions</h3>
        {actions?.items.length ? actions.items.map(item => <div key={item.id} className="rounded-lg bg-page px-3 py-2 text-[13px]"><div className="flex flex-wrap items-center gap-2"><Badge>{item.action}</Badge><span className="text-xs text-muted">{formatDateTime(item.time)}</span></div>{item.details && <p className="mt-1 wrap-anywhere text-muted">{item.details}</p>}</div>) : <p className="text-[13px] text-muted">No actions recorded yet.</p>}
      </section>
    </Panel>}
    {confirm && <ActionDialog action={confirm} close={() => setConfirm(undefined)} />}
  </div>
}

function InviteAdminPanel({ roles, permissions, close, onDone, onError }: { roles: { id: string; label: string; description: string }[]; permissions: string[]; close: () => void; onDone: (message: string) => void; onError: OnError }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('Support')
  const [extra, setExtra] = useState<string[]>([])
  const [result, setResult] = useState<{ email: string; password: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      const created = await api.adminCreateAdmin({ name: name.trim(), email: email.trim(), role, permissions: extra })
      setResult({ email: created.admin.email, password: created.temporaryPassword })
      onDone(`Admin invited · ${created.admin.email}`)
    } catch (err) { onError(err, setError); setBusy(false) }
  }
  return <Panel title="Invite admin" eyebrow="Admin team" icon="shield" close={close}>
    {result ? <div className="grid gap-2 text-[13px]">
      <p className="font-semibold">Admin account created for {result.email}</p>
      <p className="text-muted">Share this temporary password once. The admin can change it after signing in.</p>
      <p className="rounded-lg border border-line bg-page px-3 py-2 font-mono selection:bg-accent-soft">{result.password}</p>
      <Button onClick={close}>Done</Button>
    </div> : <form className="grid gap-3" onSubmit={submit}>
      <label className={label}>Full name<input className={`${field} w-full`} required minLength={2} maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <label className={label}>Work email<input className={`${field} w-full`} required type="email" value={email} onChange={event => setEmail(event.target.value)} /></label>
      <div className={label}>Role<Select name="Admin role" value={role} options={roles.length ? roles.map(item => [item.id, item.label] as [string, string]) : ['Owner', 'Support', 'Finance']} onChange={setRole} /></div>
      <p className="text-xs text-muted">{roles.find(item => item.id === role)?.description ?? 'Choose the access level for this admin.'}</p>
      <fieldset><legend className="mb-1 text-xs font-medium text-muted">Extra permissions (optional)</legend><div className="grid gap-1 sm:grid-cols-2">{permissions.map(permission => <Checkbox key={permission} checked={extra.includes(permission)} onChange={value => setExtra(list => value ? [...list, permission] : list.filter(item => item !== permission))}>{permissionLabels[permission] ?? permission}</Checkbox>)}</div></fieldset>
      <ErrorLine message={error} />
      <Button primary type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create admin account'}</Button>
    </form>}
  </Panel>
}

// ---------- System health ----------

export function HealthPage({ refreshKey, onError, notify, admin }: PageProps) {
  const [data, setData] = useState<AdminHealth | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [localKey, setLocalKey] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    setLoading(true)
    api.adminHealth().then(result => { if (alive) { setData(result); setError('') } }).catch((err: unknown) => { if (alive) onError(err, setError) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [refreshKey, localKey, onError])
  const runJobs = async () => {
    if (busy) return
    setBusy(true)
    try { const result = await api.adminRunJobs(25); notify(`Jobs run · ${result.processed} processed · ${result.done} done · ${result.failed} failed`); setLocalKey(value => value + 1) }
    catch (err) { onError(err, () => undefined) } finally { setBusy(false) }
  }
  if (!data) return loading ? <p role="status" className="text-muted">Loading system health…</p> : <ErrorLine message={error} />
  return <div className="grid gap-4">
    <ErrorLine message={error} />
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Stat label="Database" value={data.database ? 'Connected' : 'Unavailable'} />
      <Stat label="Pending jobs" value={data.jobs.pending} hint={`${data.jobs.failed} failed`} />
      <Stat label="Last job run" value={data.lastJobRun ? `${data.lastJobRun.kind}` : 'Never'} hint={data.lastJobRun ? `${data.lastJobRun.status} · ${formatDateTime(data.lastJobRun.at)}` : undefined} />
      <Stat label="Last reminder scan" value={data.lastReminderScan?.status ?? 'Never'} hint={data.lastReminderScan ? formatDateTime(data.lastReminderScan.at) : undefined} />
    </div>
    <section className={`${adminCard} px-4 py-3 text-[13px]`}>
      <h2 className="font-semibold">Adapters (keys from environment)</h2>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-muted">{Object.entries(data.modes).map(([key, value]) => <span key={key}>{key}: <strong className="text-fg">{value}</strong></span>)}</div>
      {adminCan(admin, 'jobs') && <div className="mt-3"><Button primary icon="refresh" disabled={busy} onClick={() => void runJobs()}>{busy ? 'Running…' : 'Run due jobs now'}</Button></div>}
    </section>
    <HealthList title="Failed emails" count={data.failedEmails.count} empty="No failed emails." items={data.failedEmails.items.map(item => ({ id: item.id, title: `${item.kind}${item.to ? ` → ${item.to}` : ''}`, detail: item.error ?? 'Unknown error', at: item.at }))} />
    <HealthList title="Failed webhooks" count={data.failedWebhooks.count} empty="No failed webhooks." items={data.failedWebhooks.items.map(item => ({ id: item.id, title: `${item.event}${item.reference ? ` · ${item.reference}` : ''}`, detail: `${item.signatureValid ? '' : 'Invalid signature. '}${item.error ?? ''}`.trim() || 'Webhook failed', at: item.at }))} />
    <HealthList title="API errors (5xx)" count={data.apiErrors.total} empty="No API errors." items={data.apiErrors.items.map(item => ({ id: item.id, title: `${item.method} ${item.path} · ${item.status}`, detail: `${item.code ? `${item.code}: ` : ''}${item.message}`, at: item.at }))} />
    <section className={`${adminCard} overflow-hidden`}>
      <h2 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Recent jobs</h2>
      {data.jobs.recent.length ? <ul className="divide-y divide-line">{data.jobs.recent.map(job => <li key={job.id} className="flex flex-wrap items-center gap-2 px-5 py-2.5 text-[13px]"><Badge tone={job.status === 'DONE' ? 'good' : job.status === 'FAILED' ? 'urgent' : 'neutral'}>{job.status}</Badge><span className="font-medium">{job.kind}</span><span className="ml-auto text-xs text-muted">{formatDateTime(job.at)}</span></li>)}</ul> : <Empty icon="history">No jobs have run yet.</Empty>}
    </section>
  </div>
}

function HealthList({ title, count, empty, items }: { title: string; count: number; empty: string; items: { id: string; title: string; detail: string; at: number }[] }) {
  return <section className={`${adminCard} overflow-hidden`}>
    <h2 className="flex items-center gap-2 border-b border-line px-5 py-3 text-[15px] font-semibold">{title}{count > 0 && <Badge tone="urgent">{count}</Badge>}</h2>
    {items.length ? <ul className="divide-y divide-line">{items.map(item => <li key={item.id} className="grid gap-0.5 px-5 py-2.5 text-[13px]"><div className="flex flex-wrap items-center gap-2"><span className="font-medium wrap-anywhere">{item.title}</span><span className="ml-auto text-xs text-muted">{formatDateTime(item.at)}</span></div><p className="wrap-anywhere text-muted">{item.detail}</p></li>)}</ul> : <Empty icon="check">{empty}</Empty>}
  </section>
}
