import { useEffect, useState } from "react"
import type { ReactNode } from "react"

function useGuestTheme() {
  const [light, setLight] = useState(() => {
    try {
      const raw = localStorage.getItem('revanta.guest.light')
      if (raw !== null) return JSON.parse(raw) as boolean
    } catch { /* ignore */ }
    return window.matchMedia('(prefers-color-scheme: light)').matches
  })
  useEffect(() => { try { localStorage.setItem('revanta.guest.light', JSON.stringify(light)) } catch { /* ignore */ } }, [light])
  return [light, setLight] as const
}

export default function GuestShell({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const [light, setLight] = useGuestTheme()
  return <div data-theme={light ? 'light' : 'dark'} className="relative flex min-h-dvh flex-col overflow-hidden bg-page text-[15px] text-fg">
    <button type="button" aria-label={light ? 'Switch to dark mode' : 'Switch to light mode'} onClick={() => setLight(v => !v)} className="absolute right-4 top-[calc(12px+var(--safe-top))] z-10 grid size-10 place-items-center rounded-full border border-line bg-card/80 text-muted backdrop-blur transition hover:text-fg">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{light ? <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /> : <><circle cx="12" cy="12" r="5" /><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" /></>}</svg>
    </button>
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[26rem] bg-[radial-gradient(120%_100%_at_50%_0%,var(--accent-soft)_0%,transparent_72%)]" />
    <div aria-hidden="true" className="pointer-events-none absolute -right-24 -bottom-32 size-96 rounded-full bg-accent-soft/70 blur-3xl" />
    <main className="relative flex w-full flex-1 flex-col items-center px-4 pt-[calc(20px+var(--safe-top))] pb-[calc(28px+var(--safe-bottom))] sm:px-6 sm:pt-12 sm:pb-12">
      <div className="w-full max-w-[520px] animate-rise">{children}</div>
      {footer && <div className="mt-6 text-center text-[13px] text-muted">{footer}</div>}
      <p className="mt-8 text-center text-[11.5px] tracking-wide text-muted/80">Powered by Revanta</p>
    </main>
  </div>
}