import { useEffect, useState } from 'react'
import { Badge, Button } from '@/ui/workspace'
import { Icon } from '@/ui/Icon'
import type { AdminProfile } from '@/data/api'

export const adminCard = 'min-w-0 rounded-2xl bg-card ring-1 ring-inset ring-line/60 shadow-[0_14px_36px_-20px_rgba(15,20,12,0.35)]'
export const formatDate = (ms: number | null | undefined) => (typeof ms === 'number' ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(ms) : '—')
export const formatDateTime = (ms: number | null | undefined) => (typeof ms === 'number' ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(ms) : '—')
export const cedis = (minor: number | null | undefined) => (typeof minor === 'number' ? `GH₵ ${(minor / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—')

/** Mirrors the server permission map for UI visibility. The server is the source of truth. */
export function adminCan(admin: AdminProfile, permission: string): boolean {
  const perms = admin.permissions ?? []
  if (perms.includes('*')) return true
  if (admin.role === 'ADMIN') return true
  if (admin.role === 'SUPPORT') return ['overview', 'hotels.read', 'hotels.write', 'access.help', 'support', 'view-as', 'abuse', 'announcements', 'health'].includes(permission)
  if (admin.role === 'FINANCE') return ['overview', 'hotels.read', 'billing.read', 'billing.write', 'health', 'audit.read'].includes(permission)
  return perms.includes(permission)
}

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function StageBadge({ stage }: { stage: string }) {
  const tone = stage === 'Active' ? 'good' : stage === 'Trial' ? 'neutral' : 'urgent'
  return <Badge tone={tone}>{stage}</Badge>
}

export function Pagination({ page, pages, total, label, onPage }: { page: number; pages: number; total: number; label: string; onPage: (page: number) => void }) {
  if (total === 0) return null
  return <div className="flex items-center justify-between gap-2 border-t border-line bg-page/40 px-4 py-2.5 text-xs text-muted">
    <span className="tabular-nums">{total} {label} · Page {page} of {pages}</span>
    <div className="flex gap-1"><Button icon="left" title="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button icon="next" title="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} /></div>
  </div>
}

export function Stat({ label, value, hint, tone = 'neutral' }: { label: string; value: string | number; hint?: string; tone?: 'neutral' | 'good' | 'urgent' | 'accent' }) {
  const accent = tone === 'good' ? 'text-good' : tone === 'urgent' ? 'text-urgent' : tone === 'accent' ? 'text-accent' : 'text-fg'
  return <section className="group relative min-w-0 overflow-hidden rounded-2xl bg-card px-4 py-3.5 ring-1 ring-inset ring-line/60 transition-shadow duration-200 hover:shadow-[0_12px_30px_-20px_rgba(15,20,12,0.45)]">
    <p className="text-[11.5px] font-medium tracking-wide text-muted">{label}</p>
    <p className={`mt-1.5 text-[24px] leading-none font-semibold tracking-tight tabular-nums ${accent}`}>{value}</p>
    {hint && <p className="mt-2 text-[11.5px] leading-snug text-muted">{hint}</p>}
  </section>
}

export function PageIntro({ title, description, children }: { title: string; description: string; children?: import('react').ReactNode }) {
  return <section className="flex flex-wrap items-end justify-between gap-3 rounded-2xl bg-card px-5 py-4 ring-1 ring-inset ring-line/60">
    <div className="min-w-0">
      <h2 className="text-[19px] leading-tight font-semibold tracking-tight">{title}</h2>
      <p className="mt-1 max-w-2xl text-[13px] leading-snug text-muted">{description}</p>
    </div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </section>
}

export function Toolbar({ children }: { children: import('react').ReactNode }) {
  return <section className="flex flex-wrap items-center gap-2 rounded-2xl bg-card px-4 py-3 ring-1 ring-inset ring-line/60">{children}</section>
}

export function InfoList({ items }: { items: [string, import('react').ReactNode][] }) {
  return <dl className="grid gap-0 divide-y divide-line rounded-xl border border-line bg-page/60 px-4 text-[13px]">
    {items.map(([title, value]) => <div key={title} className="grid gap-1 py-3 sm:grid-cols-[140px_1fr] sm:items-baseline sm:gap-3"><dt className="text-xs text-muted">{title}</dt><dd className="wrap-anywhere font-medium">{value}</dd></div>)}
  </dl>
}

export function Skeleton({ rows = 5, label = 'Loading' }: { rows?: number; label?: string }) {
  return <div role="status" aria-label={label} className="grid gap-2 p-5">
    {Array.from({ length: rows }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-hover/70 motion-reduce:animate-none" />)}
  </div>
}

export function DetailRow({ title, children }: { title: string; children: import('react').ReactNode }) {
  return <div className="grid gap-0.5"><dt className="text-xs text-muted">{title}</dt><dd className="wrap-anywhere">{children}</dd></div>
}

export function ErrorLine({ message }: { message: string }) {
  return message ? <p role="alert" className="rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent">{message}</p> : null
}

export function copyText(text: string) {
  try { void navigator.clipboard?.writeText(text) } catch { /* Clipboard may be unavailable. */ }
}
