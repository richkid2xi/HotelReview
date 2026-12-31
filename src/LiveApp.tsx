import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormBody, Member, Notification, Review, Scope, Spot, Template, TrialInput, ZoneDef } from '../shared/models'
import Dashboard from '@/features/dashboard/Dashboard'
import type { ReviewFilter } from '@/features/dashboard/Dashboard'
import { spotName } from '@/features/spots/spot-model'
import { QRCodes } from '@/features/spots/Spots'
import { Questions } from '@/features/questions/Questions'
import { GuestForm } from '@/features/guest/GuestForm'
import type { GuestEntry, GuestSubmitResult } from '@/features/guest/GuestForm'
import { StatusLookup } from '@/features/guest/StatusLookup'
import GuestShell from '@/features/guest/GuestShell'
import { guestCard } from '@/ui/tokens'
import { Help, Settings } from '@/features/settings/Settings'
import Analytics from '@/features/analytics/Analytics'
import Team from '@/features/team/Team'
import { allows, locationsOf, statusOf, zoneNameOf } from '@/features/team/permissions'
import { AccessShell } from '@/features/auth/Auth'
import { currentPolicyVersion } from '@/features/auth/policy-constants'
import { PolicyNotices } from '@/features/auth/Policy'
import { LiveAccess, LiveChangePassword, LiveResetPassword } from '@/features/auth/LiveAuth'
import { billingStatus } from '@/features/settings/plans'
import { Reviews } from '@/features/reviews/Reviews'
import { mean, withCurrentDay } from '@/features/reviews/review-metrics'
import { cleanForms } from '@/features/questions/presets'
import AdminApp from '@/features/admin/AdminApp'
import { api, ApiError, getToken, setToken, getStoredAdmin, setStoredAdmin } from '@/data/api'
import type { AdminProfile, WorkspaceData } from '@/data/api'
import { ActionDialog, Avatar, Badge, Button, Empty, field, Select } from '@/ui/workspace'
import type { DialogAction } from '@/ui/workspace'
import { card, control } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import type { IconName } from '@/ui/Icon'
import { SidebarItem } from '@/ui/SidebarItem'
import { WorkspaceSkeleton } from '@/ui/Skeleton'
import { Tooltip } from '@/ui/Tooltip'
import { phoneQuery, usePhone, useViewportChrome } from '@/ui/mobile'
import { getFriendlyErrorMessage } from '@/lib/errors'

const navigation = [
  ['dashboard', 'Dashboard', 'dashboard'], ['reviews', 'Reviews', 'reviews'], ['qr-codes', 'Spots & QR', 'qr'],
  ['questions', 'Questions', 'questions'], ['analytics', 'Analytics', 'analytics'], ['team', 'Team', 'team'], ['settings', 'Settings', 'settings'],
] as const satisfies readonly (readonly [string, string, IconName])[]
const titles: Record<string, string> = { ...Object.fromEntries(navigation.map(([id, title]) => [id, title])), help: 'Help', billing: 'Billing', login: 'Sign in', 'change-password': 'Change password', 'reset-password': 'Reset password', status: 'Review status' }
const routeGrants: Record<string, 'reviews' | 'spots' | 'questions' | 'analytics' | 'team'> = { reviews: 'reviews', 'qr-codes': 'spots', questions: 'questions', analytics: 'analytics', team: 'team' }
const canOpen = (member: Member, route: string) => !Object.hasOwn(routeGrants, route) || allows(member, routeGrants[route])
const pageDescriptions: Record<string, string> = { dashboard: 'Guest feedback and service performance at a glance.', reviews: 'Read guest feedback, act on it, and mark it Read or Resolved.', 'qr-codes': 'Organize zones and spots and manage their guest QR codes.', questions: 'Set the guest form for the hotel, a zone, or a spot.', analytics: 'Explore ratings, volume, and resolution trends.', team: 'Manage access, permissions, and member activity.', settings: 'Manage your hotel profile and workspace preferences.', billing: 'Review your plan, usage, and invoices.', help: 'Quick guides for the Revanta workspace.' }
const getRoute = () => {
  try {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
    if (hash.get('type') === 'recovery' && hash.get('access_token')) return 'reset-password'
  } catch { /* Ignore a malformed hash. */ }
  const path = window.location.pathname.replace(/^\/+/, '')
  const route = path || 'dashboard'
  return route.startsWith('guest/') || route.startsWith('review/') || route.startsWith('status') || Object.hasOwn(titles, route) ? route : 'dashboard'
}
function Logo() {
  return <svg width="21" height="21" viewBox="0 0 21 21" fill="currentColor" aria-hidden="true"><path d="M2 3h4v4H2zm4 4h4v4H6zm4 4h4v4h-4zm4-4h4v4h-4zm0-4h5v4h-5zM6 15h4v4H6z" /></svg>
}
function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => { try { const raw = localStorage.getItem(key); return raw === null ? initial : JSON.parse(raw) as T } catch { return initial } })
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Storage may be unavailable. */ } }, [key, value])
  return [value, setValue] as const
}
const errText = getFriendlyErrorMessage

import LiveGuestRoute from '@/features/guest/LiveGuestRoute'

export default function LiveApp() {
  const [light, setLight] = useStored('revanta.light', false)
  useViewportChrome(light)
  const [route, setRoute] = useState(getRoute)
  useEffect(() => { const changed = () => setRoute(getRoute()); window.addEventListener('popstate', changed); return () => window.removeEventListener('popstate', changed) }, [])
  const [token, setTokenState] = useState(() => getToken())
  const [admin, setAdmin] = useState<AdminProfile | null>(() => (getToken() ? getStoredAdmin() : null))
  const [member, setMember] = useState<Member | null>(() => { try { return getToken() ? JSON.parse(localStorage.getItem('revanta.pendingMember') || 'null') as Member | null : null } catch { return null } })
  const [needsChange, setNeedsChange] = useState(false)
  const profileFetch = useRef(false)
  const [data, setData] = useState<WorkspaceData | null>(null)
  const [loading, setLoading] = useState(Boolean(token))
  const [bootError, setBootError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const toggleTheme = () => setLight(v => !v)
  const signOut = useCallback(async () => {
    try { await api.signOut() } catch { /* The session is cleared locally either way. */ }
    setToken(''); setTokenState(''); setMember(null); setData(null); setNeedsChange(false); setAdmin(null); setStoredAdmin(null)
    try { localStorage.removeItem('revanta.pendingMember') } catch { /* Storage may be unavailable. */ }
    window.history.replaceState(null, '', '/login'); setRoute(getRoute())
  }, [])
  const load = useCallback(async (activeToken: string, signal?: AbortSignal) => {
    const workspace = await api.workspace(signal)
    setData(workspace); setMember(workspace.member); setNeedsChange(false); setBootError('')
    try { localStorage.removeItem('revanta.pendingMember') } catch { /* Storage may be unavailable. */ }
    void activeToken
  }, [])
  const reload = useCallback(() => load(token), [token, load])
  useEffect(() => {
    if (!token || admin) { setLoading(false); return }
    const controller = new AbortController()
    setLoading(true)
    load(token, controller.signal).catch((error: unknown) => {
      if (controller.signal.aborted) return
      if (error instanceof ApiError && error.code === 'PASSWORD_CHANGE_REQUIRED') {
        setNeedsChange(true)
        if (!member && !profileFetch.current) {
          profileFetch.current = true
          api.request<{ member: Member }>('/me', { method: 'GET' }).then(result => setMember(result.member)).catch(() => { setToken(''); setTokenState('') })
        }
      } else if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        setToken(''); setTokenState(''); setMember(null)
      } else setBootError(errText(error))
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [token, load, attempt, admin])

  if (route.startsWith('guest/') || route.startsWith('review/') || route.startsWith('status')) return <LiveGuestRoute />
  if (route === 'reset-password') return <LiveResetPassword light={light} toggleTheme={toggleTheme} logo={<Logo />} goLogin={() => { setToken(''); setTokenState(''); setMember(null); setData(null); setAdmin(null); setStoredAdmin(null); window.history.replaceState(null, '', '/login'); setRoute(getRoute()) }} />
  if (admin && token) return <AdminApp admin={admin} light={light} toggleTheme={toggleTheme} signOut={signOut} />
  if (!token) return <LiveAccess light={light} toggleTheme={toggleTheme} logo={<Logo />} onAdminSignedIn={(newToken, profile) => { setToken(newToken); setTokenState(newToken); setStoredAdmin(profile); setAdmin(profile); setNeedsChange(false); setBootError(''); window.history.replaceState(null, '', '/admin') }} onSignedIn={(newToken, newMember, requiresChange) => {
    setToken(newToken); setTokenState(newToken); setMember(newMember); setNeedsChange(requiresChange); setStoredAdmin(null); setAdmin(null)
    try { if (requiresChange) localStorage.setItem('revanta.pendingMember', JSON.stringify(newMember)); else localStorage.removeItem('revanta.pendingMember') } catch { /* Storage may be unavailable. */ }
    window.history.replaceState(null, '', requiresChange ? '/change-password' : '/dashboard'); setRoute(getRoute())
  }} />
  if (needsChange && member) return <LiveChangePassword light={light} toggleTheme={toggleTheme} logo={<Logo />} member={member}     firstLogin onDone={updated => { setMember(updated); setNeedsChange(false); try { localStorage.removeItem('revanta.pendingMember') } catch { /* Storage may be unavailable. */ }; window.history.replaceState(null, '', '/dashboard'); setRoute(getRoute()); setAttempt(n => n + 1) }} cancel={() => void signOut()} />
  if (loading && !data) return <AccessShell light={light} toggleTheme={toggleTheme} logo={<Logo />}><h1 className="mb-2 text-2xl font-semibold">Opening your workspace</h1><p role="status" className="text-muted">Connecting to the workspace service.</p></AccessShell>
  if (bootError && !data) return <AccessShell light={light} toggleTheme={toggleTheme} logo={<Logo />}><h1 className="mb-2 text-2xl font-semibold">Workspace unavailable</h1><p role="alert" className="text-muted">{bootError}</p><div className="mt-4 flex gap-2"><Button primary onClick={() => setAttempt(n => n + 1)}>Try again</Button><Button onClick={() => void signOut()}>Sign out</Button></div></AccessShell>
  if (!member || !data) return <AccessShell light={light} toggleTheme={toggleTheme} logo={<Logo />}><h1 className="mb-2 text-2xl font-semibold">Session ended</h1><p className="text-muted">Sign in again to open the workspace.</p><div className="mt-4"><Button primary onClick={() => { setTokenState(''); setToken('') }}>Go to sign in</Button></div></AccessShell>
  return <LiveWorkspace key={member.id} data={data} setData={updater => setData(prev => (prev ? updater(prev) : prev))} member={member} setMember={setMember} light={light} toggleTheme={toggleTheme} reload={reload} signOut={signOut} />
}

function LiveWorkspace({ data, setData, member, setMember, light, toggleTheme, reload, signOut }: {
  data: WorkspaceData; setData: (updater: (old: WorkspaceData) => WorkspaceData) => void; member: Member; setMember: (member: Member) => void;
  light: boolean; toggleTheme: () => void; reload: () => Promise<void>; signOut: () => Promise<void>
}) {
  const [route, setRoute] = useState(getRoute)
  const [drawer, setDrawer] = useState(false)
  const [desktopCompact, setCompact] = useState(false)
  const phone = usePhone()
  const compact = desktopCompact && !phone
  const [menu, setMenu] = useState<'notifications' | 'account'>()
  const [announcementPopup, setAnnouncementPopup] = useState<Notification | null>(null)
  const [globalQuery, setGlobalQuery] = useState('')
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>({})
  const [reviewKey, setReviewKey] = useState(0)
  const [settingsTab, setSettingsTab] = useState('Hotel details')
  const [questionsScope, setQuestionsScope] = useState<Scope>()
  const [action, setAction] = useState<DialogAction>()
  const [toast, setToast] = useState('')
  const [guestView, setGuestView] = useState<{ token: string; hotel: string; logo: string; spotName: string; zone: string; questions: any[]; closed: boolean } | null>(null)
  const [guestError, setGuestError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const refreshBusy = useRef(false)
  const workspace = useRef<HTMLElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const globalSearch = useRef<HTMLInputElement>(null)
  const mobileMenu = useRef<HTMLButtonElement>(null)
  const drawerClose = useRef<HTMLButtonElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const headerControls = useRef<HTMLDivElement>(null)
  const notificationButton = useRef<HTMLButtonElement>(null)
  const accountButton = useRef<HTMLButtonElement>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)

  const { preferences, zones, spots, forms, templates, members, notifications, billing } = data
  const reviews = data.reviews.map(withCurrentDay).filter(review => member.role === 'Owner' || member.zones.includes(review.zone))
  const allowedZones = locationsOf(member, zones)
  const canViewReviews = allows(member, 'reviews')
  const visibleNav = navigation.filter(([id]) => canOpen(member, id))
  const hotel = preferences.hotel || 'Unnamed hotel'
  const [clock, setClock] = useState(data.serverNow || Date.now())
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const billingState = billing ?? { plan: 'Growth' as const, method: 'Paystack' as const, cycle: 'Monthly' as const }
  const billingView = billingStatus(billingState, clock)
  const readOnly = Boolean(data.billingView?.readOnly)
  const notify = (text: string) => {
    setToast(text); if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 4200)
  }
  // Quiet background refresh: updates the data without touching the page or the open form.
  useEffect(() => {
    const refreshSilently = () => {
      if (refreshBusy.current || document.visibilityState === 'hidden') return
      refreshBusy.current = true
      reload().catch(() => { /* Keep the current data when a background refresh fails. */ }).finally(() => { refreshBusy.current = false })
    }
    const timer = setInterval(refreshSilently, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') refreshSilently() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [reload])
  const refreshNow = async () => {
    if (refreshBusy.current) return
    refreshBusy.current = true
    setRefreshing(true)
    try {
      await Promise.all([reload(), new Promise(resolve => setTimeout(resolve, 300))])
      notify('Dashboard refreshed')
    } catch (error) { notify(errText(error)) }
    finally { setRefreshing(false); refreshBusy.current = false }
  }
  useEffect(() => {
    const changed = () => { setRoute(getRoute()); setDrawer(false); setMenu(undefined) }
    window.addEventListener('popstate', changed)
    return () => window.removeEventListener('popstate', changed)
  }, [])
  useEffect(() => {
    const title = route === 'dashboard' && member.role === 'Staff' && !canViewReviews ? 'Staff home' : titles[route] ?? 'Guest review'
    document.title = `${title} · Revanta`
    workspace.current?.scrollTo(0, 0)
  }, [route, reviewKey, member.id, member.role, canViewReviews])
  useEffect(() => {
    if (route.startsWith('guest/') || route.startsWith('review/') || route.startsWith('status')) return
    if (route === 'change-password' || route === 'login') { window.history.replaceState(null, '', '/dashboard'); setRoute('dashboard'); return }
    if (route === 'billing') { setSettingsTab('Plan & billing'); window.history.replaceState(null, '', '/settings'); setRoute('settings'); return }
    if (!canOpen(member, route)) { window.history.replaceState(null, '', '/dashboard'); setRoute('dashboard') }
  }, [route, member])
  useEffect(() => {
    const guestMatch = route.startsWith('guest/') ? route.slice(6) : ''
    if (!guestMatch) { setGuestView(null); setGuestError(''); return }
    const controller = new AbortController()
    const token = decodeURIComponent(guestMatch)
    api.guest(token).then(result => {
      if (controller.signal.aborted) return
      setGuestView({ token, hotel: result.hotel.name, logo: result.hotel.logo, spotName: result.spot.name, zone: result.spot.zone, questions: result.questions, closed: result.closed })
    }).catch((error: unknown) => { if (!controller.signal.aborted) setGuestError(errText(error)) })
    return () => controller.abort()
  }, [route])
  useEffect(() => {
    if (drawer) { drawerClose.current?.focus({ preventScroll: true }); return }
  }, [drawer])
  useEffect(() => {
    if (!drawer) return
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const items = Array.from(sidebar.current?.querySelectorAll<HTMLElement>('button, input') ?? []).filter(item => item.getClientRects().length)
      if (!sidebar.current?.contains(document.activeElement)) { e.preventDefault(); (e.shiftKey ? items.at(-1) : items[0])?.focus(); return }
      if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items.at(-1)?.focus() }
      if (!e.shiftKey && document.activeElement === items.at(-1)) { e.preventDefault(); items[0]?.focus() }
    }
    document.addEventListener('keydown', trap)
    return () => document.removeEventListener('keydown', trap)
  }, [drawer])
  useEffect(() => {
    const media = window.matchMedia(phoneQuery)
    const resize = () => { if (!media.matches) setDrawer(false) }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setDrawer(false); setMenu(undefined) }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && globalSearch.current) {
        e.preventDefault(); setCompact(false); if (media.matches) setDrawer(true)
        requestAnimationFrame(() => globalSearch.current?.focus())
      }
    }
    media.addEventListener('change', resize); window.addEventListener('keydown', keys)
    return () => { media.removeEventListener('change', resize); window.removeEventListener('keydown', keys); if (toastTimer.current) clearTimeout(toastTimer.current) }
  }, [])
  useEffect(() => {
    if (!menu) return
    const outside = (e: PointerEvent) => { if (e.target instanceof Node && !headerControls.current?.contains(e.target)) setMenu(undefined) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(undefined); (menu === 'account' ? accountButton : notificationButton).current?.focus() } }
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [menu])

  const navigate = (next: string) => {
    setDrawer(false); setMenu(undefined)
    if (route === next) workspace.current?.scrollTo(0, 0)
    else { window.history.pushState(null, '', `/${next}`); setRoute(next) }
  }
  const billingSettings = () => { setSettingsTab('Plan & billing'); navigate('settings') }
  const openReviews = (filter: ReviewFilter = {}) => { if (!canViewReviews) return; setReviewFilter(filter); setReviewKey(k => k + 1); navigate('reviews') }
  const nav = (id: string) => {
    if (id === 'reviews') openReviews()
    else if (id === 'questions') { setQuestionsScope(undefined); navigate(id) }
    else { if (id === 'settings') setSettingsTab('Hotel details'); navigate(id) }
  }
  const doSignOut = () => { setMenu(undefined); void signOut() }
  const formLabel = (target: Scope) => target.type === 'hotel' ? 'Hotel default form' : target.type === 'zone' ? `${zoneNameOf(zones, target.id)} zone form` : `${spotName(spots.find(item => item.id === target.id) ?? { id: target.id, zone: '', scans: 0, active: true })} form`

  const saveTeamMember = async (nextMember: Member, password?: string): Promise<{ member: Member; temporaryPassword?: string } | null> => {
    if (readOnly) return null
    const existing = members.some(item => item.id === nextMember.id) && nextMember.id.length === 36 && members.some(item => item.id === nextMember.id)
    try {
      let result: { member: Member; temporaryPassword?: string }
      if (existing) {
        result = await api.updateMember(nextMember.id, { name: nextMember.name, phone: nextMember.phone || undefined, role: nextMember.role, zones: nextMember.role === 'Owner' ? [] : nextMember.zones, status: statusOf(nextMember), ...(password ? { password } : {}) })
      } else {
        result = await api.addMember({ name: nextMember.name, email: nextMember.email, phone: nextMember.phone || undefined, role: nextMember.role, zones: nextMember.role === 'Owner' ? [] : nextMember.zones, ...(password ? { password } : {}) })
      }
      setData(old => ({ ...old, members: old.members.some(item => item.id === result.member.id) ? old.members.map(item => item.id === result.member.id ? result.member : item) : [...old.members, result.member], audit: [] }))
      void reload()
      return result
    } catch (error) { notify(errText(error)); return null }
  }
  const addSpots = (list: Spot[]) => {
    if (readOnly || !list.length) return
    if (data.limits.spotCount + list.length > data.limits.spotLimit) { notify(`Your plan allows ${data.limits.spotLimit} spots. You have ${data.limits.spotCount} now. Upgrade your plan to add more spots.`); return }
    const optimistic = [...spots, ...list.map(item => ({ ...item, scans: 0, active: true }))]
    setData(old => ({ ...old, spots: optimistic, limits: { ...old.limits, spotCount: optimistic.length } }))
    api.createSpots(list.map(item => ({ zoneId: item.zone, name: item.name ?? '' }))).then(result => {
      setData(old => ({ ...old, spots: [...old.spots.filter(spot => !result.spots.some(created => created.id === spot.id) && !list.some(item => item.id === spot.id)), ...result.spots].map(spot => ({ ...spot, scanTimes: old.spots.find(prev => prev.id === spot.id)?.scanTimes ?? [] })) }))
      notify(list.length === 1 ? 'Spot and QR code created' : `${list.length} spots and QR codes created`)
    }).catch((error: unknown) => {
      setData(old => ({ ...old, spots: old.spots.filter(spot => !list.some(item => item.id === spot.id)), limits: { ...old.limits, spotCount: old.limits.spotCount - list.length } }))
      notify(errText(error))
    })
  }
  const toggleSpot = (spot: Spot) => {
    if (readOnly) return
    const previous = spots
    const event = spot.active ? 'QR deactivated' : 'QR activated'
    setData(old => ({ ...old, spots: old.spots.map(item => item.id === spot.id ? { ...item, active: !item.active } : item) }))
    api.updateSpot(spot.id, { active: !spot.active }).then(result => {
      setData(old => ({ ...old, spots: old.spots.map(item => item.id === spot.id ? { ...item, ...result.spot, scanTimes: item.scanTimes } : item) }))
      notify(event)
    }).catch((error: unknown) => { setData(old => ({ ...old, spots: previous })); notify(errText(error)) })
  }
  const saveZone = (zone: ZoneDef, action?: string) => {
    if (readOnly) return
    const previous = zones
    setData(old => ({ ...old, zones: old.zones.map(item => item.id === zone.id ? { ...item, name: zone.name } : item) }))
    api.updateZone(zone.id, zone.name).then(result => {
      setData(old => ({ ...old, zones: old.zones.map(item => item.id === zone.id ? result.zone : item) }))
      if (action) notify('Zone updated')
    }).catch((error: unknown) => { setData(old => ({ ...old, zones: previous })); notify(errText(error)) })
  }
  const addZone = (name: string) => {
    if (readOnly) return
    api.createZone(name).then(result => {
      setData(old => ({ ...old, zones: [...old.zones, result.zone] }))
      notify('Zone added')
    }).catch((error: unknown) => notify(errText(error)))
  }
  const setForm = (target: Scope, body: FormBody, action?: string) => {
    if (readOnly) return
    const key = target.type === 'hotel' ? 'hotel' : `${target.type}:${target.id}`
    const previous = forms
    setData(old => ({ ...old, forms: { ...old.forms, [key]: { draft: body, published: old.forms[key]?.published } } }))
    api.saveForm(target, body).then(() => { if (action) notify('Form saved') }).catch((error: unknown) => { setData(old => ({ ...old, forms: previous })); notify(errText(error)) })
  }
  const publishForm = (target: Scope, body: FormBody) => {
    if (readOnly) return
    const key = target.type === 'hotel' ? 'hotel' : `${target.type}:${target.id}`
    const previous = forms
    const nextVersion = (forms[key]?.published?.version ?? 0) + 1
    setData(old => ({ ...old, forms: { ...old.forms, [key]: { draft: body, published: { version: nextVersion, questions: body.questions, publishedAt: Date.now(), publishedBy: member.name } } } }))
    api.publishForm(target, body).then(result => {
      void reload()
      notify(`${formLabel(target)} published · version ${result.version}`)
    }).catch((error: unknown) => { setData(old => ({ ...old, forms: previous })); notify(errText(error)) })
  }
  const resetForm = (target: Scope) => {
    if (readOnly) return
    const key = target.type === 'hotel' ? 'hotel' : `${target.type}:${target.id}`
    const previous = forms
    setData(old => { const next = { ...old.forms }; delete next[key]; return { ...old, forms: next } })
    api.resetForm(target).then(() => { notify('Form reset to default'); void reload() }).catch((error: unknown) => { setData(old => ({ ...old, forms: previous })); notify(errText(error)) })
  }
  const copyForm = (body: FormBody, targetSpotIds: string[], label: string) => {
    if (readOnly) return
    Promise.all(targetSpotIds.map(async spotId => { await api.saveForm({ type: 'spot', id: spotId }, body); await api.publishForm({ type: 'spot', id: spotId }, body) })).then(() => { notify(label); void reload() }).catch((error: unknown) => notify(errText(error)))
  }
  const saveTemplate = (name: string, questions: Template['questions']) => {
    if (readOnly) return
    api.saveTemplate(name, questions).then(result => { setData(old => ({ ...old, templates: [...old.templates, result.template] })); notify('Template saved') }).catch((error: unknown) => notify(errText(error)))
  }
  const removeTemplate = (id: string) => {
    if (readOnly) return
    const previous = templates
    setData(old => ({ ...old, templates: old.templates.filter(item => item.id !== id) }))
    api.deleteTemplate(id).then(() => notify('Template deleted')).catch((error: unknown) => { setData(old => ({ ...old, templates: previous })); notify(errText(error)) })
  }
  const reviewAction = (kind: 'read' | 'resolve' | 'reopen' | 'note', review: Review, text = '') => {
    if (readOnly) { notify('This workspace is read-only. Staff changes are off.'); return }
    const previous = data.reviews
    const label = kind === 'read' ? 'Review marked as read' : kind === 'resolve' ? 'Review resolved' : kind === 'reopen' ? 'Review reopened' : 'Internal note added'
    const now = Date.now()
    const optimistic = data.reviews.map(item => {
      if (item.id !== review.id) return item
      if (kind === 'read') return { ...item, status: 'Read' as const, readAt: item.readAt ?? now }
      if (kind === 'resolve') return { ...item, status: 'Resolved' as const, resolvedAt: now, readAt: item.readAt ?? now, resolutionNote: text.trim() || item.resolutionNote }
      if (kind === 'reopen') return { ...item, status: 'Read' as const, resolvedAt: undefined }
      return { ...item, notes: [...item.notes, { id: `pending-${now}`, at: now, authorId: member.id, text: text.trim() }] }
    })
    setData(old => ({ ...old, reviews: optimistic }))
    api.updateReview(String(review.id), { action: kind, ...(text.trim() ? { note: text.trim() } : {}) }).then(result => {
      setData(old => ({ ...old, reviews: old.reviews.map(item => item.id === review.id ? { ...result.review, day: item.day } : item) }))
      notify(label)
    }).catch((error: unknown) => { setData(old => ({ ...old, reviews: previous })); notify(errText(error)) })
  }
  const markAllRead = () => {
    const previous = notifications
    setData(old => ({ ...old, notifications: old.notifications.map(item => ({ ...item, read: true })) }))
    api.markAllNotificationsRead().catch(() => { setData(old => ({ ...old, notifications: previous })); notify('Notifications could not be updated.') })
  }
  const openNotification = (item: Notification) => {
    setMenu(undefined)
    if (!item.read) {
      setData(old => ({ ...old, notifications: old.notifications.map(entry => entry.id === item.id ? { ...entry, read: true } : entry) }))
      api.markNotificationRead(item.id).catch(() => { setData(old => ({ ...old, notifications: old.notifications.map(entry => entry.id === item.id ? { ...entry, read: false } : entry) })) })
    }
    if (item.reviewId) openReviews({ id: item.reviewId })
  }
  const updateSettings = (value: typeof preferences, area: string): string | void => {
    if (readOnly) return 'This workspace is read-only.'
    const name = value.name.trim()
    if (!name) return 'Enter a name for your account.'
    const previous = { preferences, member }
    setData(old => ({ ...old, preferences: { ...value, name }, member: { ...old.member, name, email: value.email.trim() || old.member.email } }))
    setMember({ ...member, name, email: value.email.trim() || member.email })
    const body: Record<string, unknown> = { area }
    if (area === 'Hotel details') Object.assign(body, { hotel: value.hotel, address: value.address, city: value.city, contactEmail: value.contactEmail, phone: value.phone, logo: value.logo })
    if (value.lowAlerts !== preferences.lowAlerts) body.lowAlerts = value.lowAlerts
    if (value.summary !== preferences.summary) body.summary = value.summary
    if (name !== previous.member.name) body.name = name
    if (value.email.trim() && value.email.trim() !== previous.member.email) body.email = value.email.trim()
    if (area === 'Terms & privacy') body.agreementVersion = currentPolicyVersion
    api.updateSettings(body).then(result => {
      setData(old => ({ ...old, preferences: result.preferences, member: result.member }))
      setMember(result.member)
    }).catch((error: unknown) => {
      setData(old => ({ ...old, preferences: previous.preferences, member: previous.member }))
      setMember(previous.member); notify(errText(error))
    })
  }
  const changePasswordSubmit = async (currentPassword: string | undefined, newPassword: string) => {
    try { const result = await api.changePassword(newPassword, currentPassword); setMember(result.member); setData(old => ({ ...old, member: result.member })); notify('Password updated') }
    catch (error) { notify(errText(error)); throw error }
  }
  const payWithPaystack = (state: typeof billingState) => {
    api.checkout(state.plan, state.cycle ?? 'Monthly').then(result => { window.location.href = result.authorizationUrl }).catch((error: unknown) => notify(errText(error)))
  }
  const audit = data.audit
  const todayReviews = reviews.filter(review => review.day === 0)
  const todayLow = todayReviews.filter(review => review.rating <= 3 && review.status === 'New').length
  const unreadCount = notifications.filter(item => !item.read).length
  const unread = unreadCount > 0
  const unreadAnnouncements = notifications.filter(item => !item.read && item.kind === 'announcement')
  useEffect(() => {
    if (announcementPopup) return
    if (unreadAnnouncements.length) setAnnouncementPopup(unreadAnnouncements[0])
  }, [notifications]) // eslint-disable-line react-hooks/exhaustive-deps
  const page = canOpen(member, route) ? route === 'billing' ? 'settings' : route : 'dashboard'
  const pageTitle = titles[page]
  const guestSpot = route.startsWith('guest/') ? spots.find(spot => encodeURIComponent(spot.publicToken ?? spot.id) === route.slice(6)) : undefined
  const statusRef = route.startsWith('status/') ? decodeURIComponent(route.slice(7)) : ''

  if (route.startsWith('guest/') || route.startsWith('review/') || route.startsWith('status')) return <GuestShell>
    {route.startsWith('status') ? <div className={guestCard}><StatusLookup key={statusRef} hotel={hotel} initialRef={statusRef} lookup={async ref => {
        try { return await api.status(ref) } catch (error) { if (error instanceof ApiError && error.status === 404) return undefined; throw error }
      }} /></div> : guestView ? <GuestForm key={guestView.token} hotel={guestView.hotel} logo={guestView.logo} spotName={guestView.spotName} zone={guestView.zone} questions={guestView.closed ? [] : guestView.questions} closed={guestView.closed} submit={guestView.closed ? undefined : async (entry: GuestEntry): Promise<GuestSubmitResult> => {
        try { const result = await api.guestSubmit(guestView.token, entry); return { ref: result.reference } }
        catch (error) { return errText(error) }
      }} /> : guestError ? <div className={`${guestCard} p-6`}><Empty>{guestError}</Empty></div> : guestSpot ? <div className={`${guestCard} p-8 text-center text-muted`} role="status">Loading review form…</div> : <div className={`${guestCard} p-6`}><Empty>This review link is inactive.</Empty></div>}
  </GuestShell>

  return <div data-theme={light ? 'light' : 'dark'} className="flex h-dvh overflow-hidden bg-page text-[13.5px] text-fg phone:text-sm">
    {phone && <div aria-hidden="true" onClick={() => setDrawer(false)} className={`fixed inset-0 z-30 bg-black/60 backdrop-blur-sm transition-opacity duration-220 ${drawer ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />}
    <aside ref={sidebar} id="app-sidebar" aria-label={phone ? 'Navigation' : 'Sidebar'} role={phone ? 'dialog' : undefined} aria-modal={phone && drawer ? true : undefined} inert={phone && !drawer || undefined} onTouchStart={e => { if (phone && e.touches.length === 1) swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }} onTouchCancel={() => { swipe.current = null }} onTouchEnd={e => {
      const start = swipe.current
      const end = e.changedTouches[0]
      swipe.current = null
      if (drawer && start && end && start.x - end.clientX > 50 && start.x - end.clientX > Math.abs(start.y - end.clientY) * 1.4) setDrawer(false)
    }} className={`z-40 flex shrink-0 flex-col overflow-hidden border-r border-line bg-sidebar ${phone ? `fixed top-[var(--visible-top,0px)] left-0 h-[var(--visible-height,100dvh)] w-[min(80vw,320px)] touch-pan-y pl-[var(--safe-left)] duration-220 ${drawer ? 'visible translate-x-0 transition-[translate]' : 'invisible -translate-x-full transition-[translate,visibility]'}` : `relative transition-[width,translate] duration-200 ${compact ? 'w-[64px]' : 'w-[240px]'}`}`}>
      <div className={`flex h-14 min-h-14 shrink-0 items-center border-b border-line phone:h-auto phone:pt-[var(--safe-top)] ${compact ? 'justify-center px-0' : 'justify-between gap-2 px-4'}`}>
        {!compact && <button type="button" onClick={() => nav('dashboard')} className="flex min-h-9 min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-lg text-[17px] font-semibold tracking-[-.04em]" aria-label="Revanta dashboard"><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink"><svg width="16" height="16" viewBox="0 0 21 21" fill="currentColor" aria-hidden="true"><path d="M2 3h4v4H2zm4 4h4v4H6zm4 4h4v4h-4zm4-4h4v4h-4zm0-4h5v4h-5zM6 15h4v4H6z" /></svg></span><span className="truncate">Revanta</span></button>}
        {phone ? <button ref={drawerClose} type="button" aria-label="Close navigation" onClick={() => setDrawer(false)} className={`${control} w-10 text-muted`}><Icon name="close" /></button> : <Tooltip label="Expand sidebar" enabled={compact}>{tip => <button type="button" aria-describedby={tip} aria-expanded={!compact} aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCompact(!compact)} className={`${control} hidden size-9 shrink-0 text-muted md:flex`}>{compact ? <span className="grid size-7 place-items-center rounded-lg bg-accent text-accent-ink"><svg width="16" height="16" viewBox="0 0 21 21" fill="currentColor" aria-hidden="true"><path d="M2 3h4v4H2zm4 4h4v4H6zm4 4h4v4h-4zm4-4h4v4h-4zm0-4h5v4h-5zM6 15h4v4H6z" /></svg></span> : <Icon name="panel" size={17} />}</button>}</Tooltip>}
      </div>
      <nav aria-label="Main navigation" className={`hide-scrollbar min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain py-3 ${compact ? 'px-2' : 'px-3'}`}>
        {canViewReviews && !compact && <form onSubmit={e => { e.preventDefault(); openReviews({ query: globalQuery }); setGlobalQuery(''); requestAnimationFrame(() => document.getElementById('review-search')?.focus()) }} className="relative mb-3">
          <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"><Icon name="search" size={15} /></span>
          <input ref={globalSearch} className={`${field} w-full border-transparent bg-hover/50 pr-12 pl-8.5 text-[13px] hover:bg-hover phone:min-h-11 phone:pr-3 phone:text-sm`} aria-label="Search all reviews" placeholder="Search…" value={globalQuery} onChange={e => setGlobalQuery(e.target.value)} />
        </form>}
        {visibleNav.map(([id, title, icon]) => {
          const isSectionStart = id === 'dashboard' || id === 'team' || (id === 'settings' && !visibleNav.some(([key]) => key === 'team'))
          return <div key={id}>
            {isSectionStart && (compact ? (id !== 'dashboard' && <div className="mx-2 my-2 border-t border-line/60" aria-hidden="true" />) : <p className={`px-3 pb-1.5 text-[11px] font-semibold tracking-wider text-muted/70 uppercase ${id === 'dashboard' ? 'pt-1' : 'pt-4'}`}>{id === 'dashboard' ? 'Workspace' : 'Administration'}</p>)}
            <SidebarItem icon={icon} label={title} active={page === id} compact={compact} onClick={() => nav(id)} />
          </div>
        })}
      </nav>
      <div className={`shrink-0 border-t border-line bg-sidebar py-2.5 phone:pb-[calc(10px+var(--safe-bottom))] ${compact ? 'flex flex-col items-center gap-1.5 px-2' : 'grid gap-1 px-3'}`}>
        {compact ? <Tooltip label="Sign out" enabled>{tip => <button type="button" aria-label="Sign out" aria-describedby={tip} onClick={doSignOut} className="flex size-9 items-center justify-center rounded-lg text-urgent hover:bg-urgent/10"><Icon name="logout" size={17} /></button>}</Tooltip> : <>
          <div className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5 phone:hidden">
            <Avatar name={member.name} />
            <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-semibold leading-tight text-fg">{member.name}</p><p className="truncate text-[11.5px] leading-tight text-muted">{member.role}</p></div>
            <Tooltip label="Sign out" enabled>{tip => <button type="button" aria-label="Sign out" aria-describedby={tip} onClick={doSignOut} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-urgent/10 hover:text-urgent"><Icon name="logout" size={16} /></button>}</Tooltip>
          </div>
          {phone && <><button type="button" aria-pressed={light} onClick={toggleTheme} className="flex min-h-11 items-center gap-2.5 rounded-lg px-3 font-medium hover:bg-hover"><Icon name={light ? 'moon' : 'sun'} size={18} />Light mode</button>
            <button type="button" aria-label="Sign out" onClick={doSignOut} className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 font-medium text-urgent hover:bg-urgent/10"><Icon name="logout" size={18} />Sign out</button></>}
        </>}
      </div>
    </aside>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col transition-all" inert={drawer || undefined}>
      <header className="relative z-20 flex h-14 min-h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-page px-5 sm:px-7 phone:h-auto phone:pt-[var(--safe-top)] phone:pr-[calc(16px+var(--safe-right))]! phone:pl-[calc(16px+var(--safe-left))]!">
        <div className="flex min-w-0 items-center gap-2">{phone && <button ref={mobileMenu} type="button" onClick={() => { setMenu(undefined); setDrawer(true) }} aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={drawer} aria-controls="app-sidebar" className={`${control} -ml-2 w-10 shrink-0 text-muted`}><Icon name="menu" size={19} /></button>}<h1 className="truncate text-[17px] font-semibold tracking-tight phone:text-lg">{pageTitle}</h1></div>
        <div ref={headerControls} className="relative flex shrink-0 items-center gap-1.5">
          <button type="button" aria-label="Refresh dashboard" title="Refresh dashboard" aria-busy={refreshing} disabled={refreshing} onClick={() => void refreshNow()} className={`${control} size-9 text-muted disabled:opacity-60`}><span className={refreshing ? 'block animate-spin' : 'block'}><Icon name="refresh" size={17} /></span></button>
          <button type="button" aria-label={light ? 'Switch to dark mode' : 'Switch to light mode'} title={light ? 'Switch to dark mode' : 'Switch to light mode'} aria-pressed={light} onClick={toggleTheme} className={`${control} size-9 text-muted phone:hidden`}><Icon name={light ? 'moon' : 'sun'} size={17} /></button>
          <button ref={notificationButton} type="button" aria-label={unread ? `Notifications, ${unreadCount} unread` : 'Notifications'} aria-expanded={menu === 'notifications'} onClick={() => setMenu(menu === 'notifications' ? undefined : 'notifications')} className={`${control} relative size-9 text-muted ${menu === 'notifications' ? 'bg-hover' : ''}`}><Icon name="bell" size={17} />{unread && <span className="absolute top-2 right-2 size-1.5 rounded-full bg-urgent ring-2 ring-page" />}</button>
          <button ref={accountButton} type="button" aria-label={`Account: ${member.name}`} aria-expanded={menu === 'account'} onClick={() => setMenu(menu === 'account' ? undefined : 'account')} className={`${control} size-9`}><Avatar name={member.name} /></button>
          {menu && <section id="header-popover" aria-label={menu === 'notifications' ? 'Notifications' : 'Account'} className="absolute top-13 right-0 max-h-[min(28rem,calc(100dvh-5rem))] w-[min(21rem,calc(100vw-2rem))] animate-[popover-in_180ms_ease-out] overflow-y-auto rounded-2xl border border-line bg-pop shadow-xl">
            {menu === 'notifications' ? <>
              <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2"><div><h2 className="text-base font-semibold">Notifications</h2><p className="text-muted">{unreadCount} unread</p></div><div className="flex gap-2"><Button onClick={markAllRead} disabled={!unread}>Mark all read</Button><Button onClick={() => { api.clearNotifications().then(() => setData(old => old ? { ...old, notifications: [] } : old)).catch(() => notify('Could not clear notifications.')) }}>Clear</Button></div></div>
              {(readOnly || billingView.stage === 'Past due' || (billingView.trialDays !== null && billingView.trialDays <= 7)) && allows(member, 'billing') && <button type="button" onClick={billingSettings} className="flex min-h-12 w-full items-center gap-2 border-b border-line px-4 text-left font-semibold hover:bg-hover"><Icon name="billing" />{readOnly ? 'Workspace is read-only' : billingView.stage === 'Past due' ? 'Payment past due' : 'Trial ending soon'}</button>}
              {preferences.summary && canViewReviews && <div className="border-b border-line px-4 py-3"><p className="font-semibold">Daily manager summary</p><p className="mt-1 text-muted">{todayReviews.length} {todayReviews.length === 1 ? 'review' : 'reviews'}{todayReviews.length ? ` · ${mean(todayReviews).toFixed(1)} / 5` : ''} · {todayLow} low {todayLow === 1 ? 'rating is' : 'ratings are'} New</p></div>}
              {notifications.length ? <ul className="divide-y divide-line">{notifications.slice(0, 12).map(item => <li key={item.id}><button type="button" onClick={() => openNotification(item)} className={`flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-hover ${item.read ? '' : 'bg-accent-soft'}`}><span className="grid size-8 shrink-0 place-items-center rounded-full bg-urgent/12 text-urgent"><Icon name="alert" /></span><span className="min-w-0 flex-1"><span className="block font-medium">{item.title}</span><span className="mt-0.5 block break-words text-xs text-muted">{item.body}</span><span className="mt-0.5 block text-[11px] text-muted">{new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(item.at)}</span></span>{!item.read && <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" />}<Icon name="next" size={15} /></button></li>)}</ul> : <p className="px-4 py-5 text-muted">No notifications. Low rating alerts appear here when a guest gives 1–3 stars.</p>}
            </> : <><div className="border-b border-line px-4 py-3"><h2 className="wrap-anywhere font-semibold">{member.name}</h2><p className="mt-1 wrap-anywhere text-muted">{preferences.hotel} · {member.role}</p></div><div className="p-2">
              <SidebarItem icon="settings" label="Account settings" onClick={() => { setMenu(undefined); setSettingsTab('Account & security'); navigate('settings') }} />
              <SidebarItem icon="help" label="Help" onClick={() => { setMenu(undefined); nav('help') }} />
              <SidebarItem icon="logout" label="Sign out" onClick={doSignOut} />
            </div></>}
          </section>}
        </div>
      </header>
      <main ref={workspace} data-workspace className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7 sm:py-6 phone:pt-3! phone:pr-[calc(16px+var(--safe-right))]! phone:pb-[calc(16px+var(--safe-bottom))] phone:pl-[calc(16px+var(--safe-left))]!">
        <div className="mx-auto max-w-[1400px]">
          {(billingView.stage === 'Trial' || billingView.stage === 'Past due' || readOnly) && <div role="status" className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2 ${readOnly ? 'border-urgent/40 bg-urgent/10' : 'border-line bg-accent-soft'}`}><p><strong>{readOnly ? 'Workspace is read-only' : billingView.stage === 'Trial' ? `${billingState.plan} trial · ${billingView.trialDays} ${billingView.trialDays === 1 ? 'day' : 'days'} left` : `Payment past due · ${billingView.graceDays} ${billingView.graceDays === 1 ? 'day' : 'days'} before read-only`}</strong><span className="ml-2 text-muted">{readOnly ? 'Guests can still submit. Staff edits are off.' : billingView.stage === 'Past due' ? 'Pay to keep full access open.' : ''}</span></p>{allows(member, 'billing') && <Button onClick={billingSettings}>Plan & billing</Button>}</div>}
          {refreshing ? <WorkspaceSkeleton /> : <>
          {page !== 'analytics' && page !== 'dashboard' && <p className="mb-4 text-muted">{pageDescriptions[page]}</p>}
          {page === 'dashboard' && <Dashboard hotel={hotel} reviews={reviews} openReviews={openReviews} zones={zones} allowedZones={allowedZones} spots={spots} setupAction={!readOnly ? (spots.some(c => allowedZones.includes(c.zone)) ? (canOpen(member, 'questions') ? () => navigate('questions') : undefined) : (canOpen(member, 'qr-codes') ? () => navigate('qr-codes') : undefined)) : undefined} hasSpots={spots.some(c => allowedZones.includes(c.zone))} />}
          {page === 'reviews' && <Reviews key={reviewKey} reviews={reviews} initial={reviewFilter} members={members} zones={zones} spots={spots} allowedZones={allowedZones} prompt={setAction} act={{ read: review => reviewAction('read', review), resolve: (review, note) => reviewAction('resolve', review, note), reopen: review => reviewAction('reopen', review), note: (review, text) => reviewAction('note', review, text) }} />}
          {page === 'qr-codes' && <QRCodes spots={spots} reviews={reviews} zones={zones} forms={forms} addSpots={addSpots} toggleSpot={toggleSpot} prompt={setAction} notify={notify} allowedZones={allowedZones} readOnly={readOnly} onPrint={() => undefined} openQuestions={scope => { setQuestionsScope(scope); navigate('questions') }} saveZone={saveZone} addZone={addZone} />}
          {page === 'questions' && <Questions hotel={preferences.hotel} logo={preferences.logo} zones={zones} spots={spots} forms={forms} allowedZones={allowedZones} readOnly={readOnly} prompt={setAction} setForm={setForm} publish={publishForm} reset={resetForm} copy={copyForm} templates={templates} saveTemplate={saveTemplate} removeTemplate={removeTemplate} initialScope={questionsScope} />}
          {page === 'analytics' && <Analytics reviews={reviews} spots={spots} zones={zones} sampleDay={clock} allowedZones={allowedZones} canViewReviews={canViewReviews} openReviews={openReviews} />}
          {page === 'team' && <Team members={members} actor={member} zones={zones} saveMember={saveTeamMember} prompt={setAction} notify={notify} readOnly={readOnly} />}
          {page === 'settings' && <Settings key={settingsTab} initial={route === 'billing' ? 'Plan & billing' : settingsTab} owner={member.role === 'Owner'} entries={audit} signOut={doSignOut} readOnly={readOnly} member={member} acceptPolicy={() => updateSettings({ ...preferences, name: member.name, email: member.email }, 'Terms & privacy')} changePassword={() => undefined} changePasswordSubmit={changePasswordSubmit} billing={allows(member, 'billing') ? { state: billingState, now: clock, demo: false, save: (value) => payWithPaystack(value), count: reviews.filter(r => r.day < 30).length, spots: data.limits.spotCount, prompt: setAction } : undefined} preferences={{ ...preferences, name: member.name, email: member.email }} save={(value, area) => updateSettings({ ...value, name: member.name, email: member.email }, area)} notify={notify} />}
          {page === 'help' && <Help />}
          </>}
        </div>
      </main>
    </div>
    {action && <ActionDialog action={action} close={() => setAction(undefined)} />}
    {announcementPopup && <div role="dialog" aria-modal="true" aria-labelledby="announcement-title" className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4 backdrop-blur-sm" onClick={e => { if (e.target === e.currentTarget) setAnnouncementPopup(null) }}><div className="flex max-h-[min(80dvh,32rem)] w-full max-w-[26rem] animate-[popover-in_180ms_ease-out] flex-col overflow-hidden rounded-2xl border border-line bg-pop shadow-2xl">
      <div className="flex shrink-0 items-start justify-between gap-3 px-5 pt-4">
        <div className="flex min-w-0 items-center gap-2 text-accent"><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft"><Icon name="bell" size={15} /></span><p className="text-[11px] font-semibold tracking-[0.12em] uppercase">Announcement</p></div>
        <button type="button" aria-label="Close announcement" onClick={() => setAnnouncementPopup(null)} className="-mt-1 -mr-1.5 grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg phone:size-10"><Icon name="close" size={15} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-2.5 pb-5">
        <h2 id="announcement-title" className="text-[15px] leading-snug font-semibold tracking-tight text-fg">{announcementPopup.title}</h2>
        <p className="mt-2 text-[13px] leading-relaxed whitespace-pre-wrap text-muted">{announcementPopup.body}</p>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-page/40 px-5 py-3">
        <Button onClick={() => { api.clearNotifications([announcementPopup.id]).then(() => setData(old => old ? { ...old, notifications: old.notifications.filter(n => n.id !== announcementPopup.id) } : old)).catch(() => {}); setAnnouncementPopup(null) }}>Dismiss</Button>
        <Button primary onClick={() => { if (!announcementPopup.read) { setData(old => old ? { ...old, notifications: old.notifications.map(n => n.id === announcementPopup.id ? { ...n, read: true } : n) } : old); api.markNotificationRead(announcementPopup.id).catch(() => {}) } setAnnouncementPopup(null) }}>Got it</Button>
      </div>
    </div></div>}
    {toast && <div role="status" className="fixed right-4 bottom-4 z-50 flex max-w-[calc(100%-2rem)] animate-[popover-in_220ms_ease-out] items-center gap-3 rounded-xl border border-line bg-pop pr-1 pl-4 shadow-xl phone:right-[calc(16px+var(--safe-right))] phone:bottom-[calc(16px+var(--safe-bottom))]"><span className="text-accent"><Icon name="check" /></span><span>{toast}</span><button type="button" aria-label="Dismiss notification" onClick={() => setToast('')} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover"><Icon name="close" /></button></div>}
  </div>
}
