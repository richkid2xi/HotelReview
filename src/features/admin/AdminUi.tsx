import { Badge, Button } from '@/ui/workspace'
import { Icon } from '@/ui/Icon'

export const formatDate = (ms: number | null | undefined) => (typeof ms === 'number' ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(ms) : '—')
export const formatDateTime = (ms: number | null | undefined) => (typeof ms === 'number' ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(ms) : '—')
export const cedis = (minor: number | null | undefined) => (typeof minor === 'number' ? `GH₵ ${(minor / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—')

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
