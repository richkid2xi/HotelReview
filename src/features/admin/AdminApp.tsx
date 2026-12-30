import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '@/data/api'
import type { AdminProfile } from '@/data/api'
import { card, control } from '@/ui/tokens'
import { Avatar, Button } from '@/ui/workspace'
import { Icon } from '@/ui/Icon'
import type { IconName } from '@/ui/Icon'
import { SidebarItem } from '@/ui/SidebarItem'
import { usePhone } from '@/ui/mobile'
import { getFriendlyErrorMessage } from '@/lib/errors'
import { WorkspacesPage } from './Workspaces'
import { AuditPage, FeedbackPage, RemindersPage } from './AdminPages'

type Route = 'workspaces' | 'reminders' | 'feedback' | 'audit'
type OnError = (error: unknown, setError: (message: string) => void) => void

const pages: { id: Route; title: string; icon: IconName; description: string }[] = [
  { id: 'workspaces', title: 'Workspaces', icon: 'inbox', description: 'Every hotel workspace on Revanta. Search, open a property, and manage billing or access.' },
  { id: 'reminders', title: 'Reminders', icon: 'bell', description: 'Automatic and manual reminders sent to hotel owners.' },
  { id: 'feedback', title: 'System feedback', icon: 'insights', description: 'Ratings and comments about the Revanta app itself.' },
  { id: 'audit', title: 'Audit log', icon: 'history', description: 'Who did what in the platform admin panel.' },
]

export default function AdminApp({ admin, light, toggleTheme, signOut }: {
  admin: AdminProfile; light: boolean; toggleTheme: () => void; signOut: () => Promise<void>
}) {
  const [route, setRoute] = useState<Route>('workspaces')
  const [drawer, setDrawer] = useState(false)
  const [blocked, setBlocked] = useState('')
  const [toast, setToast] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const phone = usePhone()
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const current = pages.find(page => page.id === route) ?? pages[0]

  useEffect(() => {
    document.title = `${current.title} · Revanta Admin`
  }, [current.title])

  useEffect(() => {
    if (!phone) setDrawer(false)
  }, [phone])

  useEffect(() => {
    const keys = (event: KeyboardEvent) => { if (event.key === 'Escape') setDrawer(false) }
    window.addEventListener('keydown', keys)
    return () => { window.removeEventListener('keydown', keys); if (toastTimer.current) clearTimeout(toastTimer.current) }
  }, [])

  const notify = (message: string) => {
    setToast(message)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 4200)
  }

  const onError: OnError = useCallback((error, setError) => {
    if (error instanceof ApiError) {
      if (error.status === 401) { void signOut(); return }
      if (error.code === 'MFA_REQUIRED' || error.code === 'ADMIN_REQUIRED') { setBlocked(error.message); return }
    }
    setError(getFriendlyErrorMessage(error))
  }, [signOut])

  const refreshNow = () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshKey(key => key + 1)
    setTimeout(() => { setRefreshing(false); notify('Admin dashboard refreshed') }, 350)
  }

  if (blocked) return <div data-theme={light ? 'light' : 'dark'} className="grid min-h-dvh place-items-center bg-page p-5 text-fg">
    <div className={`${card} max-w-md p-6 text-center`}>
      <span className="mx-auto mb-3 grid size-11 place-items-center rounded-xl bg-urgent/12 text-urgent"><Icon name="shield" size={19} /></span>
      <h1 className="text-lg font-semibold">Admin access blocked</h1>
      <p role="alert" className="mt-2 text-muted">{blocked}</p>
      <div className="mt-5 flex justify-center"><Button onClick={() => void signOut()}>Sign out</Button></div>
    </div>
  </div>

  return <div data-theme={light ? 'light' : 'dark'} className="flex h-dvh overflow-hidden bg-page text-[13.5px] text-fg phone:text-sm">
    {phone && <div aria-hidden="true" onClick={() => setDrawer(false)} className={`fixed inset-0 z-30 bg-black/60 backdrop-blur-sm transition-opacity duration-220 ${drawer ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />}
    <aside id="admin-sidebar" aria-label={phone ? 'Admin navigation' : 'Admin sidebar'} role={phone ? 'dialog' : undefined} aria-modal={phone && drawer ? true : undefined} inert={phone && !drawer || undefined} className={`z-40 flex shrink-0 flex-col overflow-hidden border-r border-line bg-sidebar ${phone ? `fixed top-[var(--visible-top,0px)] left-0 h-[var(--visible-height,100dvh)] w-[min(80vw,320px)] pl-[var(--safe-left)] duration-220 ${drawer ? 'visible translate-x-0 transition-[translate]' : 'invisible -translate-x-full transition-[translate,visibility]'}` : 'relative w-[240px]'}`}>
      <div className={`flex h-14 min-h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4 phone:h-auto phone:pt-[var(--safe-top)]`}>
        <div className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap text-[17px] font-semibold tracking-[-.04em]">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent text-accent-ink"><Icon name="shield" size={16} /></span>
          <span className="truncate">Revanta Admin</span>
        </div>
        {phone && <button type="button" aria-label="Close navigation" onClick={() => setDrawer(false)} className={`${control} w-10 text-muted`}><Icon name="close" /></button>}
      </div>
      <nav aria-label="Admin navigation" className="hide-scrollbar min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain px-3 py-3">
        <p className="px-3 pt-1 pb-1.5 text-[11px] font-semibold tracking-wider text-muted/70 uppercase">Platform</p>
        {pages.map(page => <SidebarItem key={page.id} icon={page.icon} label={page.title} active={route === page.id} onClick={() => { setRoute(page.id); setDrawer(false) }} />)}
      </nav>
      <div className="shrink-0 border-t border-line bg-sidebar px-3 py-2.5 phone:pb-[calc(10px+var(--safe-bottom))]">
        <div className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5">
          <Avatar name={admin.name} />
          <div className="min-w-0 flex-1"><p className="truncate text-[13px] font-semibold leading-tight text-fg">{admin.name}</p><p className="truncate text-[11.5px] leading-tight text-muted">Platform admin</p></div>
          <button type="button" aria-label="Sign out" title="Sign out" onClick={() => void signOut()} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-urgent/10 hover:text-urgent"><Icon name="logout" size={16} /></button>
        </div>
        {phone && <button type="button" aria-pressed={light} onClick={toggleTheme} className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 font-medium hover:bg-hover"><Icon name={light ? 'moon' : 'sun'} size={18} />Light mode</button>}
      </div>
    </aside>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={drawer || undefined}>
      <header className="relative z-20 flex h-14 min-h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-page px-5 sm:px-7 phone:h-auto phone:pt-[var(--safe-top)] phone:pr-[calc(16px+var(--safe-right))]! phone:pl-[calc(16px+var(--safe-left))]!">
        <div className="flex min-w-0 items-center gap-2">
          {phone && <button type="button" onClick={() => setDrawer(true)} aria-label="Open navigation" aria-haspopup="dialog" aria-expanded={drawer} aria-controls="admin-sidebar" className={`${control} -ml-2 w-10 shrink-0 text-muted`}><Icon name="menu" size={19} /></button>}
          <h1 className="truncate text-[17px] font-semibold tracking-tight phone:text-lg">{current.title}</h1>
        </div>
        <div className="relative flex shrink-0 items-center gap-1.5">
          <button type="button" aria-label="Refresh admin dashboard" title="Refresh admin dashboard" aria-busy={refreshing} disabled={refreshing} onClick={refreshNow} className={`${control} size-9 text-muted disabled:opacity-60`}><span className={refreshing ? 'block animate-spin' : 'block'}><Icon name="refresh" size={17} /></span></button>
          <button type="button" aria-label={light ? 'Switch to dark mode' : 'Switch to light mode'} title={light ? 'Switch to dark mode' : 'Switch to light mode'} aria-pressed={light} onClick={toggleTheme} className={`${control} size-9 text-muted phone:hidden`}><Icon name={light ? 'moon' : 'sun'} size={17} /></button>
        </div>
      </header>
      <main data-workspace className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7 sm:py-6 phone:pt-3! phone:pr-[calc(16px+var(--safe-right))]! phone:pb-[calc(16px+var(--safe-bottom))]! phone:pl-[calc(16px+var(--safe-left))]!">
        <div className="mx-auto max-w-[1400px]">
          <p className="mb-4 text-muted">{current.description}</p>
          {route === 'workspaces' && <WorkspacesPage refreshKey={refreshKey} onError={onError} notify={notify} />}
          {route === 'reminders' && <RemindersPage refreshKey={refreshKey} onError={onError} />}
          {route === 'feedback' && <FeedbackPage refreshKey={refreshKey} onError={onError} />}
          {route === 'audit' && <AuditPage refreshKey={refreshKey} onError={onError} />}
        </div>
      </main>
    </div>
    {toast && <div role="status" className="fixed right-4 bottom-4 z-50 flex max-w-[calc(100%-2rem)] animate-[popover-in_220ms_ease-out] items-center gap-3 rounded-xl border border-line bg-pop pr-1 pl-4 shadow-xl phone:right-[calc(16px+var(--safe-right))] phone:bottom-[calc(16px+var(--safe-bottom))]"><span className="text-accent"><Icon name="check" /></span><span>{toast}</span><button type="button" aria-label="Dismiss notification" onClick={() => setToast('')} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-hover"><Icon name="close" /></button></div>}
  </div>
}
