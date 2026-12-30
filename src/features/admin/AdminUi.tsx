import { useEffect, useState } from 'react'
import { Badge, Button } from '@/ui/workspace'
import { Icon } from '@/ui/Icon'
import type { AdminProfile } from '@/data/api'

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
  return <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2 text-muted">
    <span className="flex items-center gap-2"><Icon name="questions" />{total} {label} · Page {page} of {pages}</span>
    <div className="flex gap-1"><Button icon="left" title="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button icon="next" title="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} /></div>
  </div>
}

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <section className="min-w-0 rounded-xl bg-card px-4 py-3 ring-1 ring-inset ring-line/60">
    <p className="text-xs font-medium text-muted">{label}</p>
    <p className="mt-1 text-[21px] leading-none font-semibold tabular-nums">{value}</p>
    {hint && <p className="mt-1.5 text-[11px] text-muted">{hint}</p>}
  </section>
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
