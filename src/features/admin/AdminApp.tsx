import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError, api } from '@/data/api'
import type { AdminProfile, AdminSearchResults, AdminViewAs, AdminViewSession } from '@/data/api'
import { control } from '@/ui/tokens'
import { Avatar, Button, Empty } from '@/ui/workspace'
import { Icon } from '@/ui/Icon'
import type { IconName } from '@/ui/Icon'
import { SidebarItem } from '@/ui/SidebarItem'
import { usePhone } from '@/ui/mobile'
import { getFriendlyErrorMessage } from '@/lib/errors'
import { WorkspacesPage } from './Workspaces'
import { AuditPage, FeedbackPage, RemindersPage } from './AdminPages'
import {
  AbusePage, AccessHelpPage, AdminTeamPage, AnnouncementsPage, BillingPage, HealthPage, OnboardingPage, OverviewPage, SupportPage, TemplatesPage,
} from './AdminFeatures'
import { ErrorLine, adminCan, adminCard, formatDate, formatDateTime, useDebounced } from './AdminUi'

type Route = 'overview' | 'hotels' | 'onboarding' | 'billing' | 'access' | 'support' | 'abuse' | 'health' | 'announcements' | 'templates' | 'reminders' | 'admins' | 'audit' | 'feedback'
type OnError = (error: unknown, setError: (message: string) => void) => void

const pages: { id: Route; title: string; icon: IconName; group: string; description: string; permission: string }[] = [
  { id: 'overview', title: 'Overview', icon: 'dashboard', group: 'Platform', permission: 'overview', description: 'Platform health at a glance: hotels by stage, revenue, reviews and items that need action.' },
  { id: 'hotels', title: 'Hotels', icon: 'inbox', group: 'Platform', permission: 'hotels.read', description: 'Search, filter and manage every hotel workspace. Open a hotel for details and actions.' },
  { id: 'onboarding', title: 'Onboarding', icon: 'insights', group: 'Platform', permission: 'hotels.read', description: 'Track invited, logged in, zones added, QR ready and first review for every hotel.' },
  { id: 'billing', title: 'Billing', icon: 'billing', group: 'Platform', permission: 'billing.read', description: 'Payment history, receipts, manual payments and CSV export across all hotels.' },
  { id: 'support', title: 'Support', icon: 'inbox', group: 'Operations', permission: 'support', description: 'Ticket inbox for hotel requests with status, assignee, notes and history.' },
  { id: 'access', title: 'Access help', icon: 'help', group: 'Operations', permission: 'access.help', description: 'Find any user, send a reset link, issue a one-time password, unlock or revoke sessions.' },
  { id: 'abuse', title: 'Abuse control', icon: 'alert', group: 'Operations', permission: 'abuse', description: 'Flag spam reviews, set QR rate limits, regenerate or disable QR codes.' },
  { id: 'health', title: 'System health', icon: 'shield', group: 'Operations', permission: 'health', description: 'Failed emails, failed webhooks, API errors and the last scheduled job run.' },
  { id: 'announcements', title: 'Announcements', icon: 'bell', group: 'Communication', permission: 'announcements', description: 'Send in-app and email messages to all hotels or a filtered group.' },
  { id: 'templates', title: 'Templates', icon: 'questions', group: 'Communication', permission: 'templates', description: 'Manage the default question templates new hotels start from.' },
  { id: 'reminders', title: 'Reminders', icon: 'bell', group: 'Communication', permission: 'hotels.read', description: 'Automatic and manual billing reminders sent to hotel owners.' },
  { id: 'admins', title: 'Admin team', icon: 'team', group: 'Platform team', permission: 'team.manage', description: 'Invite admins, set roles and permissions, deactivate access and view their actions.' },
  { id: 'audit', title: 'Audit log', icon: 'history', group: 'Platform team', permission: 'audit.read', description: 'Every admin action with who, what, when, before and after. Append-only.' },
  { id: 'feedback', title: 'System feedback', icon: 'insights', group: 'Platform team', permission: 'overview', description: 'Ratings and comments about the Revanta app itself.' },
]

export default function AdminApp({ admin, light, toggleTheme, signOut }: {
  admin: AdminProfile; light: boolean; toggleTheme: () => void; signOut: () => Promise<void>
}) {
  const [route, setRoute] = useState<Route>('overview')
  const [drawer, setDrawer] = useState(false)
  const [blocked, setBlocked] = useState('')
  const [toast, setToast] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [focusHotelId, setFocusHotelId] = useState<string | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')
  const searchQuery = useDebounced(paletteQuery, 250)
  const [searchResults, setSearchResults] = useState<AdminSearchResults | null>(null)
  const [viewAs, setViewAs] = useState<AdminViewSession | null>(null)
  const [viewData, setViewData] = useState<AdminViewAs | null>(null)
  const [viewError, setViewError] = useState('')
  const [now, setNow] = useState(Date.now())
  const phone = usePhone()
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const paletteInput = useRef<HTMLInputElement>(null)
  const visiblePages = pages.filter(page => adminCan(admin, page.permission))
  const current = visiblePages.find(page => page.id === route) ?? visiblePages[0] ?? pages[0]
  const notify = useCallback((message: string) => {
    setToast(message)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 4200)
  }, [])
  const onError: OnError = useCallback((error, setError) => {
    if (error instanceof ApiError) {
      if (error.status === 401) { void signOut(); return }
      if (error.code === 'MFA_REQUIRED' || error.code === 'ADMIN_REQUIRED') { setBlocked(error.message); return }
    }
    setError(getFriendlyErrorMessage(error))
  }, [signOut])

  useEffect(() => { document.title = `${current.title} · Revanta Admin` }, [current.title])
  useEffect(() => { if (!phone) setDrawer(false) }, [phone])
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPaletteOpen(true); setPaletteQuery(''); return }
      if (event.key === 'Escape') { setDrawer(false); setPaletteOpen(false) }
    }
    window.addEventListener('keydown', keys)
    return () => { window.removeEventListener('keydown', keys); if (toastTimer.current) clearTimeout(toastTimer.current) }
  }, [])
  useEffect(() => { if (paletteOpen) requestAnimationFrame(() => paletteInput.current?.focus()) }, [paletteOpen])
  useEffect(() => {
    if (!paletteOpen || searchQuery.trim().length < 2) { setSearchResults(null); return }
    let alive = true
    api.adminSearch(searchQuery.trim()).then(result => { if (alive) setSearchResults(result) }).catch(() => { if (alive) setSearchResults(null) })
    return () => { alive = false }
  }, [paletteOpen, searchQuery])
  useEffect(() => { if (!viewAs) { setViewData(null); return } setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [viewAs])
  useEffect(() => {
    if (!viewAs) return
    let alive = true
    setViewError('')
    api.adminViewAs(viewAs.id).then(result => { if (alive) setViewData(result) }).catch((error: unknown) => { if (alive) setViewError(getFriendlyErrorMessage(error)) })
    return () => { alive = false }
  }, [viewAs])
  const remaining = viewAs ? Math.max(0, Math.floor((viewAs.expiresAt - now) / 1000)) : 0
  const endViewAs = useCallback(async () => {
    if (!viewAs) return
    try { await api.adminEndViewAs(viewAs.id) } catch { /* The session ends locally either way. */ }
    setViewAs(null); setViewData(null); setViewError('')
  }, [viewAs])
  useEffect(() => { if (viewAs && remaining <= 0) void endViewAs() }, [viewAs, remaining, endViewAs])

  const navigate = (id: Route) => { setRoute(id); setDrawer(false); setPaletteOpen(false) }
  const openHotel = (hotelId: string) => { setFocusHotelId(hotelId); navigate('hotels') }
  const refreshNow = () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshKey(key => key + 1)
    setTimeout(() => { setRefreshing(false); notify('Admin dashboard refreshed') }, 350)
  }
  const filteredPages = visiblePages.filter(page => !paletteQuery.trim() || page.title.toLowerCase().includes(paletteQuery.trim().toLowerCase()))

  if (blocked) return <div data-theme={light ? 'light' : 'dark'} className="grid min-h-dvh place-items-center bg-page p-5 text-fg">
    <div className={`${adminCard} max-w-md p-6 text-center`}>
      <span className="mx-auto mb-3 grid size-11 place-items-center rounded-xl bg-urgent/12 text-urgent"><Icon name="shield" size={19} /></span>
      <h1 className="text-lg font-semibold">Admin access blocked</h1>
      <p role="alert" className="mt-2 text-muted">{blocked}</p>
      <div className="mt-5 flex justify-center"><Button onClick={() => void signOut()}>Sign out</Button></div>
    </div>
  </div>

  const groups = [...new Set(visiblePages.map(page => page.group))]

  return <div data-theme={light ? 'light' : 'dark'} className="flex h-dvh overflow-hidden bg-page text-[13.5px] text-fg phone:text-sm">
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 bg-[radial-gradient(1100px_520px_at_12%_-10%,var(--accent-soft),transparent_65%)] opacity-60" />
    {phone && <div aria-hidden="true" onClick={() => setDrawer(false)} className={`fixed inset-0 z-30 bg-black/60 backdrop-blur-sm transition-opacity duration-220 ${drawer ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />}
    <aside id="admin-sidebar" aria-label={phone ? 'Admin navigation' : 'Admin sidebar'} role={phone ? 'dialog' : undefined} aria-modal={phone && drawer ? true : undefined} inert={phone && !drawer || undefined} className={`z-40 flex shrink-0 flex-col overflow-hidden border-r border-line bg-sidebar ${phone ? `fixed top-[var(--visible-top,0px)] left-0 h-[var(--visible-height,100dvh)] w-[min(80vw,320px)] pl-[var(--safe-left)] duration-220 ${drawer ? 'visible translate-x-0 transition-[translate]' : 'invisible -translate-x-full transition-[translate,visibility]'}` : 'relative w-[244px]'}`}>
      <div className="flex h-16 min-h-16 shrink-0 items-center justify-between gap-2 border-b border-line px-4 phone:h-auto phone:pt-[var(--safe-top)]">
        <div className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap text-[17px] font-semibold tracking-[-.04em]">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-accent-ink shadow-[0_6px_18px_-8px_var(--accent)]"><Icon name="shield" size={18} /></span>
          <span className="grid min-w-0">
            <span className="truncate leading-tight">Revanta</span>
            <span className="truncate text-[10.5px] font-medium tracking-[.14em] text-muted uppercase">Admin</span>
          </span>
        </div>
        {phone && <button type="button" aria-label="Close navigation" onClick={() => setDrawer(false)} className={`${control} w-10 text-muted`}><Icon name="close" /></button>}
      </div>
      <nav aria-label="Admin navigation" className="hide-scrollbar min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-3 py-3">
        {groups.map((group, index) => <div key={group}>
          <p className={`px-3 pb-1.5 text-[10.5px] font-semibold tracking-[.12em] text-muted/70 uppercase ${index === 0 ? 'pt-1' : 'pt-4'}`}>{group}</p>
          {visiblePages.filter(page => page.group === group).map(page => <SidebarItem key={page.id} icon={page.icon} label={page.title} active={route === page.id} onClick={() => navigate(page.id)} />)}
        </div>)}
      </nav>
      <div className="shrink-0 border-t border-line bg-sidebar px-3 py-3 phone:pb-[calc(10px+var(--safe-bottom))]">
        <div className="flex items-center gap-2.5 rounded-xl bg-card/70 px-2 py-2 ring-1 ring-inset ring-line/60">
          <Avatar name={admin.name} />
          <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-semibold leading-tight text-fg">{admin.name}</p><p className="truncate text-[11px] leading-tight text-muted">{admin.roleLabel ?? (admin.role === 'ADMIN' ? 'Owner' : admin.role === 'SUPPORT' ? 'Support' : admin.role === 'FINANCE' ? 'Finance' : 'Platform admin')}</p></div>
          <button type="button" aria-label="Sign out" title="Sign out" onClick={() => void signOut()} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-urgent/10 hover:text-urgent"><Icon name="logout" size={16} /></button>
        </div>
        {phone && <button type="button" aria-pressed={light} onClick={toggleTheme} className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 font-medium hover:bg-hover"><Icon name={light ? 'moon' : 'sun'} size={18} />Light mode</button>}
      </div>
    </aside>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={drawer || undefined}>
      <header className="relative z-20 flex h-16 min-h-16 shrink-0 items-center justify-between gap-2 border-b border-line bg-page/80 px-5 backdrop-blur sm:px-7 phone:h-auto phone:pt-[var(--safe-top)] phone:pr-[calc(16px+var(--safe-right))]! phone:pl-[calc(16px+var(--safe-left))]!">
        <div className="flex min-w-0 items-center gap-2.5">
          {phone && <button type="button" onClick={() => setDrawer(true)} aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={drawer} aria-controls="admin-sidebar" className={`${control} -ml-2 w-10 shrink-0 text-muted`}><Icon name="menu" size={19} /></button>}
          <div className="min-w-0">
            <p className="hidden text-[11px] font-medium tracking-wide text-muted sm:block">{current.group}</p>
            <h1 className="truncate text-[17px] font-semibold tracking-tight phone:text-lg">{current.title}</h1>
          </div>
        </div>
        <div className="relative flex shrink-0 items-center gap-1.5">
          <button type="button" onClick={() => { setPaletteOpen(true); setPaletteQuery('') }} className={`${control} hidden h-9 gap-2 border border-line bg-card px-3 text-[13px] text-muted shadow-sm hover:text-fg sm:flex`} aria-label="Open search and commands"><Icon name="search" size={15} /><span>Search hotels, users…</span><kbd className="rounded border border-line bg-page px-1.5 py-0.5 text-[10px]">Ctrl K</kbd></button>
          <button type="button" aria-label="Open search" onClick={() => { setPaletteOpen(true); setPaletteQuery('') }} className={`${control} size-9 text-muted sm:hidden`}><Icon name="search" size={17} /></button>
          <button type="button" aria-label="Refresh admin dashboard" title="Refresh admin dashboard" aria-busy={refreshing} disabled={refreshing} onClick={refreshNow} className={`${control} size-9 text-muted disabled:opacity-60`}><span className={refreshing ? 'block animate-spin' : 'block'}><Icon name="refresh" size={17} /></span></button>
          <button type="button" aria-label={light ? 'Switch to dark mode' : 'Switch to light mode'} title={light ? 'Switch to dark mode' : 'Switch to light mode'} aria-pressed={light} onClick={toggleTheme} className={`${control} size-9 text-muted phone:hidden`}><Icon name={light ? 'moon' : 'sun'} size={17} /></button>
        </div>
      </header>
      <main data-workspace className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-7 sm:py-7 phone:pt-3! phone:pr-[calc(16px+var(--safe-right))]! phone:pb-[calc(16px+var(--safe-bottom))]! phone:pl-[calc(16px+var(--safe-left))]!">
        <div className="mx-auto max-w-[1400px]">
          {viewAs ? <div className="grid gap-4">
            <section role="status" className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-urgent/50 bg-urgent/10 px-4 py-3 text-[13px]">
              <BadgeLabel>View as hotel · read-only</BadgeLabel>
              <strong>{viewAs.hotelName}</strong>
              <span className="wrap-anywhere text-muted">Reason: {viewAs.reason}</span>
              <span className="ml-auto tabular-nums">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} left</span>
              <Button onClick={() => void endViewAs()}>Exit view</Button>
            </section>
            <ErrorLine message={viewError} />
            {!viewData && !viewError ? <p role="status" className="text-muted">Loading read-only hotel view…</p> : viewData && <div className="grid gap-4">
              <section className={`${adminCard} px-5 py-4`}>
                <h2 className="text-[19px] font-semibold">{viewData.hotel.name}</h2>
                <p className="mt-1 text-muted">{viewData.hotel.address || viewData.hotel.city || 'No address'} · {viewData.hotel.contactEmail || 'No email'}</p>
                {viewData.billing && <p className="mt-2 text-[13px] text-muted">Plan {viewData.billing.plan} · {viewData.billing.cycle.toLowerCase()} · Stage {viewData.billing.stage}{viewData.billing.readOnly ? ' · Read-only' : ''}</p>}
              </section>
              <div className="grid gap-4 lg:grid-cols-3">
                <section className={`${adminCard} p-4`}><h3 className="text-[13.5px] font-semibold">Zones ({viewData.zones.length})</h3><ul className="mt-2 grid gap-1 text-[13px]">{viewData.zones.map(zone => <li key={zone.id}>{zone.name}</li>)}</ul></section>
                <section className={`${adminCard} p-4`}><h3 className="text-[13.5px] font-semibold">Spots ({viewData.spots.length})</h3><ul className="mt-2 grid max-h-48 gap-1 overflow-y-auto text-[13px]">{viewData.spots.map(spot => <li key={spot.id} className="flex items-center gap-2"><span>{spot.name}</span><span className="text-xs text-muted">{spot.scans} scans</span>{!spot.active && <span className="text-xs text-urgent">Disabled</span>}</li>)}</ul></section>
                <section className={`${adminCard} p-4`}><h3 className="text-[13.5px] font-semibold">Team ({viewData.team.length})</h3><ul className="mt-2 grid max-h-48 gap-1 overflow-y-auto text-[13px]">{viewData.team.map(user => <li key={user.id}>{user.name} <span className="text-muted">· {user.role}</span></li>)}</ul></section>
              </div>
              <section className={`${adminCard} overflow-hidden`}>
                <h3 className="border-b border-line px-5 py-3 text-[15px] font-semibold">Recent reviews ({viewData.reviews.length}) · guest contacts hidden</h3>
                {viewData.reviews.length ? <ul className="divide-y divide-line">{viewData.reviews.map(review => <li key={review.id} className="grid gap-1 px-5 py-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2"><strong>{review.guest}</strong><span>{review.rating} / 5</span><span className="text-muted">{review.status}</span><span className="ml-auto text-xs text-muted">{formatDateTime(review.createdAt)}</span></div>
                  {review.comment && <p className="text-muted">{review.comment}</p>}
                  {review.answers.length > 0 && <ul className="grid gap-0.5 text-xs text-muted">{review.answers.map((answer, index) => <li key={index}>{answer.prompt}: {answer.value}</li>)}</ul>}
                </li>)}</ul> : <Empty icon="reviews">No reviews yet.</Empty>}
              </section>
              {viewData.notes.length > 0 && <section className={`${adminCard} p-4`}><h3 className="text-[13.5px] font-semibold">Private admin notes</h3><ul className="mt-2 grid gap-2 text-[13px]">{viewData.notes.map(note => <li key={note.id}><p>{note.body}</p><span className="text-xs text-muted">{note.adminEmail} · {formatDate(note.createdAt)}</span></li>)}</ul></section>}
            </div>}
          </div> : <>
            <p className="mb-5 max-w-3xl text-[13px] leading-relaxed text-muted">{current.description}</p>
            {route === 'overview' && <OverviewPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} onOpenHotel={openHotel} />}
            {route === 'hotels' && <WorkspacesPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} initialHotelId={focusHotelId} onViewAs={session => setViewAs(session)} />}
            {route === 'onboarding' && <OnboardingPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} onOpenHotel={openHotel} />}
            {route === 'billing' && <BillingPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'access' && <AccessHelpPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'support' && <SupportPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'abuse' && <AbusePage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'health' && <HealthPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'announcements' && <AnnouncementsPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'templates' && <TemplatesPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'reminders' && <RemindersPage refreshKey={refreshKey} onError={onError} />}
            {route === 'admins' && <AdminTeamPage admin={admin} refreshKey={refreshKey} onError={onError} notify={notify} />}
            {route === 'audit' && <AuditPage refreshKey={refreshKey} onError={onError} />}
            {route === 'feedback' && <FeedbackPage refreshKey={refreshKey} onError={onError} />}
          </>}
        </div>
      </main>
    </div>
    {paletteOpen && <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[10vh]" onClick={() => setPaletteOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" onClick={event => event.stopPropagation()} className={`${adminCard} flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden bg-card shadow-2xl`}>
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Icon name="search" size={16} />
          <input ref={paletteInput} aria-label="Search or jump to a page" placeholder="Search hotels, users, tickets or jump to a page…" className="min-h-9 w-full bg-transparent outline-none" value={paletteQuery} onChange={event => setPaletteQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setPaletteOpen(false) }} />
          <kbd className="rounded border border-line px-1.5 py-0.5 text-[10px] text-muted">Esc</kbd>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {filteredPages.length > 0 && <div className="mb-2">
            <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted/80 uppercase">Pages</p>
            {filteredPages.map(page => <button key={page.id} type="button" onClick={() => navigate(page.id)} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13.5px] hover:bg-hover"><Icon name={page.icon} size={16} /><span>{page.title}</span><span className="ml-auto text-xs text-muted">{page.group}</span></button>)}
          </div>}
          {searchResults && <>
            {searchResults.hotels.length > 0 && <div className="mb-2">
              <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted/80 uppercase">Hotels</p>
              {searchResults.hotels.map(hotel => <button key={hotel.id} type="button" onClick={() => openHotel(hotel.id)} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left text-[13.5px] hover:bg-hover"><Icon name="inbox" size={15} /><span className="truncate">{hotel.name}</span><span className="ml-auto text-xs text-muted">{hotel.archived ? 'Archived' : hotel.city ?? ''}</span></button>)}
            </div>}
            {searchResults.users.length > 0 && <div className="mb-2">
              <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted/80 uppercase">Users</p>
              {searchResults.users.map(user => <button key={user.id} type="button" onClick={() => navigate('access')} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left text-[13.5px] hover:bg-hover"><Icon name="team" size={15} /><span className="truncate">{user.name}</span><span className="truncate text-xs text-muted">{user.email} · {user.hotelName}</span></button>)}
            </div>}
            {searchResults.tickets.length > 0 && <div className="mb-2">
              <p className="px-2 py-1 text-[11px] font-semibold tracking-wider text-muted/80 uppercase">Support tickets</p>
              {searchResults.tickets.map(ticket => <button key={ticket.id} type="button" onClick={() => navigate('support')} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-left text-[13.5px] hover:bg-hover"><Icon name="inbox" size={15} /><span className="truncate">{ticket.subject}</span><span className="ml-auto text-xs text-muted">{ticket.status}</span></button>)}
            </div>}
          </>}
          {paletteQuery.trim().length >= 2 && searchResults && searchResults.hotels.length + searchResults.users.length + searchResults.tickets.length === 0 && filteredPages.length === 0 && <p className="px-2 py-4 text-center text-muted">No matches.</p>}
        </div>
      </div>
    </div>}
    {toast && <div role="status" className="fixed right-4 bottom-4 z-50 flex max-w-[calc(100%-2rem)] animate-[popover-in_220ms_ease-out] items-center gap-3 rounded-xl border border-line bg-pop pr-1 pl-4 shadow-xl phone:right-[calc(16px+var(--safe-right))] phone:bottom-[calc(16px+var(--safe-bottom))]"><span className="text-accent"><Icon name="check" /></span><span>{toast}</span><button type="button" aria-label="Dismiss notification" onClick={() => setToast('')} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover"><Icon name="close" /></button></div>}
  </div>
}

function BadgeLabel({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md bg-urgent/15 px-2 py-0.5 text-[11.5px] font-semibold text-urgent">{children}</span>
}
