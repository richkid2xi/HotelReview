import { useLayoutEffect, useRef, useState } from 'react'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import { Stars } from '@/features/dashboard/Dashboard'
import type { ReviewFilter } from '@/features/dashboard/Dashboard'
import { statuses } from '../../../shared/models'
import type { Member, Review, ReviewStatus, Status, Zone, ZoneDef, Spot } from '../../../shared/models'
import { getZoneName } from '@/lib/zones'
import { formatDate, insightKey, isLowRating, mean, reviewTime } from './review-metrics'
import { spotName } from '@/features/spots/spot-model'
import { Avatar, Badge, Button, csv, DatePicker, DetailLayout, Empty, field, Panel, ResponsiveFilters, Segments, Select, toolbar } from '@/ui/workspace'
import type { Prompt } from '@/ui/workspace'
import { usePhone } from '@/ui/mobile'

const rowGrid = 'grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 px-4 @min-[640px]/list:grid-cols-[minmax(140px,1.15fr)_minmax(0,2fr)_92px_98px_64px] @min-[640px]/list:gap-x-5 @min-[640px]/list:px-5'

export type ReviewActions = {
  read: (review: Review) => void
  resolve: (review: Review, note: string) => void
  reopen: (review: Review) => void
  note: (review: Review, text: string) => void
}

const statusTone = (review: Review) => review.status === 'Resolved' ? 'good' : review.status === 'New' && isLowRating(review.rating) ? 'urgent' : review.status === 'New' ? 'neutral' : 'neutral'

export function Reviews({ reviews, initial, members, zones, spots, act, prompt, allowedZones }: {
  reviews: Review[]; initial: ReviewFilter; members: Member[]; zones: ZoneDef[]; spots: Spot[]; prompt: Prompt;
  act: ReviewActions; allowedZones: readonly Zone[];
}) {
  const phone = usePhone()
  const [query, setQuery] = useState(initial.query ?? '')
  const [zone, setZone] = useState<string>(initial.zone ?? 'All zones')
  const [rating, setRating] = useState('All ratings')
  const [status, setStatus] = useState(initial.status ?? 'All')
  const [period, setPeriod] = useState(String(initial.period ?? 30))
  const [insight, setInsight] = useState(initial.insight)
  const [spot, setSpot] = useState(initial.spotId)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(initial.id)
  const [pageSize, setPageSize] = useState(6)
  const listStart = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const start = listStart.current
    const panel = start?.closest('section')
    const main = start?.closest('main')
    if (!start || !panel || !main) return
    if (phone) { setPageSize(8); return }
    const measure = () => {
      const top = start.getBoundingClientRect().top + main.scrollTop
      const row = panel.clientWidth >= 640 ? 68 : 88
      setPageSize(Math.max(1, Math.floor((main.getBoundingClientRect().bottom - top - 64) / row)))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(main)
    observer.observe(panel)
    measure()
    return () => observer.disconnect()
  }, [phone])
  const matching = reviews.filter(r => r.day < +period && (!spot || r.spotId === spot) && (zone === 'All zones' || r.zone === zone) && (rating === 'All ratings' || r.rating === +rating) && (!insight || (insightKey(r) === insight.key && (insight.praise ? r.rating >= 4 : r.rating <= 3))) && `${r.guest} ${r.ref} ${r.zone} ${r.comment} ${r.answers.map(a => a.value).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))
  const counts = Object.fromEntries(['All', ...statuses].map(tab => [tab, tab === 'All' ? matching.length : matching.filter(r => r.status === tab).length]))
  const filtered = matching.filter(r => status === 'All' || r.status === status).sort((a, b) => a.day - b.day || (b.createdAt ?? 0) - (a.createdAt ?? 0) || String(b.id).localeCompare(String(a.id)))
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages)
  const start = (current - 1) * pageSize
  const detail = reviews.find(r => r.id === selected)
  const lowNew = filtered.filter(r => r.status === 'New' && isLowRating(r.rating)).length
  const filterStatus = (v: string) => { setStatus(v as Status | 'All'); setPage(1) }
  const clear = () => { setQuery(''); setZone('All zones'); setRating('All ratings'); setStatus('All'); setPeriod('30'); setInsight(undefined); setSpot(undefined); setPage(1) }
  const placeOf = (r: Review) => { const spotEntry = r.spotId ? spots.find(entry => entry.id === r.spotId) : undefined; return spotEntry ? spotName(spotEntry) : r.zone }
  const exportRows = () => prompt({
    title: 'Export reviews', message: `${filtered.length} ${filtered.length === 1 ? 'review' : 'reviews'} · CSV`, confirm: 'Download CSV',
    run: () => csv('revanta-reviews.csv', [['Reference', 'Guest', 'Zone', 'Spot', 'Rating', 'Comment', 'Status', 'Date'], ...filtered.map(r => [r.ref, r.guest, getZoneName(r.zone, zones), placeOf(r), r.rating, r.comment, r.status, formatDate(r.day)])]),
  })
  return <>
    <div className={toolbar} aria-label="Review filters">
      <label className="relative min-w-0 grow sm:grow-0"><span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span><input id="review-search" aria-label="Search reviews" value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} placeholder="Search reviews or reference code…" className={`${field} w-full pl-8 sm:w-64`} /></label>
      <ResponsiveFilters name="Reviews" onReset={clear}>
      <Select name="Zone" value={zone} options={[['All zones', 'All zones'], ...allowedZones.map(id => [id, zones.find(item => item.id === id)?.name ?? id] as [string, string])]} onChange={v => { setZone(v); setPage(1) }} />
      <Select name="Rating" value={rating} options={['All ratings', ...[5, 4, 3, 2, 1].map(n => [String(n), `${n} ${n === 1 ? 'star' : 'stars'}`] as [string, string])]} onChange={v => { setRating(v); setPage(1) }} />
      <Select name="Status" value={status} options={[['All', 'All statuses'], ...statuses.map(item => [item, item] as [string, string])]} onChange={filterStatus} />
      <DatePicker value={+period} onChange={v => { setPeriod(String(v)); setPage(1) }} />
      </ResponsiveFilters>
      <div className="ml-auto"><Button primary disabled={!filtered.length} icon="download" onClick={exportRows}>Export</Button></div>
    </div>
    {insight && <div className="mb-3 flex items-center gap-2"><Badge>{insight.name}</Badge><Button title="Remove topic filter" icon="close" onClick={() => { setInsight(undefined); setPage(1) }} /></div>}
    {spot && <div className="mb-3 flex items-center gap-2"><Badge>Specific spot</Badge><Button title="Remove spot filter" icon="close" onClick={() => { setSpot(undefined); setPage(1) }} /></div>}
    <section className={`${card} animate-rise mb-4 grid grid-cols-3 divide-x divide-line`} aria-label="Review summary">
      {([['Average rating', filtered.length ? `${mean(filtered).toFixed(1)} / 5` : '—', ''], ['Reviews', String(filtered.length), ''], ['New low ratings', String(lowNew), lowNew ? 'text-urgent' : '']] as const).map(([name, value, tone], index) => <div key={name} style={{ animationDelay: `${index * 60}ms` }} className="px-4 py-3 sm:px-5">
        <p className="truncate text-[11.5px] font-medium text-muted">{name}</p>
        <p className={`mt-1 text-lg font-semibold tracking-tight tabular-nums animate-fade ${tone}`}>{value}</p>
      </div>)}
    </section>
    <DetailLayout detail={detail && <ReviewDetail key={detail.id} review={detail} close={() => setSelected(undefined)} zones={zones} spots={spots} members={members} act={act} />}>
      <section data-review-table className={`${card} @container/list overflow-hidden`} aria-label="Review list">
        <Segments items={['All', ...statuses]} active={status} onChange={filterStatus} name="Review status tabs" counts={counts} />
        <div aria-hidden="true" className={`${rowGrid} hidden min-h-10 border-b border-line py-2.5 text-[11px] font-semibold tracking-wider text-muted/80 uppercase @min-[640px]/list:grid phone:hidden!`}>{['Guest', 'Comment', 'Rating', 'Status', 'Time ↓'].map(text => <span key={text}>{text}</span>)}</div>
        <div ref={listStart} />
        {filtered.length ? <ul aria-label="Reviews, newest first" className="divide-y divide-line/70 border-b border-line">{filtered.slice(start, start + pageSize).map(r => {
          if (phone) return <li key={r.id} className={isLowRating(r.rating) ? 'bg-urgent/[.035]' : ''}><button type="button" onClick={() => setSelected(r.id)} aria-haspopup="dialog" className="grid min-h-20 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left transition-colors hover:bg-hover"><strong className="truncate font-semibold">{r.guest}</strong><Badge tone={statusTone(r)}>{r.status}</Badge><span className="truncate text-muted">{r.comment || placeOf(r)}</span><span className="justify-self-end"><Stars rating={r.rating} /></span></button></li>
          return <li key={r.id} className={`animate-fade ${isLowRating(r.rating) ? 'bg-urgent/[.035]' : ''}`}><button type="button" onClick={() => setSelected(r.id)} aria-haspopup="dialog" className={`${rowGrid} min-h-[88px] w-full grid-rows-[auto_auto] gap-y-1.5 py-3 text-left transition-colors hover:bg-hover focus-visible:-outline-offset-2 @min-[640px]/list:min-h-[68px] @min-[640px]/list:grid-rows-1 @min-[640px]/list:py-3`}>
            <span className="col-start-1 row-start-1 min-w-0 space-y-1"><strong className="block truncate text-[13.5px] font-semibold text-fg">{r.guest}</strong><span className="block truncate font-mono text-[11px] tracking-wide text-muted">{getZoneName(r.zone, zones)} · {r.ref}</span></span>
            <span className="col-span-2 col-start-1 row-start-2 block truncate text-[13px] leading-relaxed text-muted @min-[640px]/list:col-span-1 @min-[640px]/list:col-start-2 @min-[640px]/list:row-start-1" title={r.comment}>{r.comment || r.answers.find(a => /went wrong/i.test(a.prompt))?.value || 'No comment'}</span>
            <span className="col-start-2 row-start-1 justify-self-end whitespace-nowrap @min-[640px]/list:col-start-3 @min-[640px]/list:justify-self-start"><Stars rating={r.rating} /></span>
            <span className="col-start-2 row-start-2 justify-self-end @min-[640px]/list:col-start-4 @min-[640px]/list:row-start-1 @min-[640px]/list:justify-self-start"><Badge tone={statusTone(r)}>{r.status}</Badge></span>
            <span title={formatDate(r.day, true)} className="col-start-3 row-start-1 whitespace-nowrap text-right text-xs text-muted tabular-nums @min-[640px]/list:col-start-5">{reviewTime(r)}</span>
          </button></li>
        })}</ul> : <Empty icon="search" action={<Button onClick={clear}>Clear filters</Button>}>No reviews match these filters.</Empty>}
        <footer className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs">
          <p className="text-muted" aria-live="polite">{filtered.length ? `${start + 1} to ${Math.min(start + pageSize, filtered.length)} of ${filtered.length} reviews` : '0 reviews'}</p>
          {filtered.length ? <div className="flex items-center gap-2"><Button title="Previous page" icon="left" disabled={current === 1} onClick={() => setPage(current - 1)} /><span className="px-1 tabular-nums text-muted">{current} / {pages}</span><Button title="Next page" icon="next" disabled={current === pages} onClick={() => setPage(current + 1)} /></div> : <Button onClick={clear}>Clear filters</Button>}
        </footer>
      </section>
    </DetailLayout>
  </>
}

function ReviewDetail({ review, close, zones, spots, members, act }: {
  review: Review; close: () => void; zones: ZoneDef[]; spots: Spot[]; members: Member[]; act: ReviewActions;
}) {
  const spot = review.spotId ? spots.find(item => item.id === review.spotId) : undefined
  const place = zones.find(zone => zone.id === review.zone)?.name ?? review.zone
  const [mode, setMode] = useState<'resolve' | 'note'>()
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const open = (next: 'resolve' | 'note') => { setMode(mode === next ? undefined : next); setText('') }
  const submit = () => {
    if (mode === 'resolve' && review.status !== 'Resolved') { act.resolve(review, text.trim()); setMode(undefined); setText(''); return }
    if (mode === 'note' && text.trim()) { act.note(review, text.trim()); setMode(undefined); setText('') }
  }
  const low = isLowRating(review.rating)
  return <Panel title="Review details" eyebrow="Guest feedback" icon="reviews" close={close}>
    <div className={`rounded-xl border p-4 ${low ? 'border-urgent/35 bg-urgent/[.04]' : 'border-line bg-page'}`}>
      <div className="flex items-center gap-3">
        <Avatar name={review.guest} large />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold">{review.guest}</p>
          <p className="text-muted">{place}{spot ? ` · ${spotName(spot)}` : ''} · {formatDate(review.day)} · {reviewTime(review)}</p>
        </div>
        <span className="ml-auto flex flex-col items-end gap-1"><Stars rating={review.rating} />{low && <Badge tone="urgent">{review.rating <= 1 ? '1-star alert' : 'Low rating'}</Badge>}</span>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <div><p className="text-xs text-muted">Reference code</p><p className="font-mono text-sm font-semibold tracking-wider">{review.ref}</p></div>
        <Button icon={copied ? 'check' : 'copy'} title={copied ? 'Copied' : 'Copy reference code'} onClick={async () => { try { await navigator.clipboard.writeText(review.ref); setCopied(true) } catch { setCopied(false) } }}>{copied ? 'Copied' : 'Copy code'}</Button>
      </div>
      <p className="mt-2 text-[11px] text-muted">The guest uses this code on the status page to see New, Read or Resolved.</p>
    </div>

    <div className="rounded-xl border border-line p-4">
      <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Comment</h3><Badge tone={statusTone(review)}>{review.status}</Badge></div>
      <p className="mt-1 break-words text-muted">{review.comment || 'No comment.'}</p>
      <p className="mt-2 text-xs text-muted">Guest contact: <span className="break-words">{review.contact || 'Not provided'}</span></p>
    </div>

    <section className="grid gap-3 rounded-xl border border-line p-4" aria-label="Review status and actions">
      <h3 className="font-semibold">Status</h3>
      {review.status === 'Resolved' ? <div className="grid gap-2">
        <p className="text-[13px] text-muted">Resolved {review.resolvedAt ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(review.resolvedAt) : ''}</p>
        {review.resolutionNote && <p className="rounded-lg bg-good/8 px-3 py-2 text-[13px] text-good">{review.resolutionNote}</p>}
        <div className="flex flex-wrap gap-2"><Button onClick={() => act.reopen(review)}>Reopen review</Button></div>
      </div> : <div className="grid gap-2.5">
        <p className="text-[13px] text-muted">{review.status === 'New' ? 'This review has not been read by the team yet.' : 'The team has read this review. Resolve it after you act on it.'}</p>
        <div className="flex flex-wrap gap-2">
          {review.status === 'New' && <Button icon="check" onClick={() => act.read(review)}>Mark as read</Button>}
          <Button icon="check" onClick={() => open('resolve')}>Resolve</Button>
        </div>
      </div>}
      {mode === 'resolve' && review.status !== 'Resolved' && <div className="grid gap-2 rounded-lg bg-pop/60 p-2.5">
        <label className="grid gap-1 text-xs font-medium text-muted">Resolution note (optional). The guest sees this on the status page.<textarea autoFocus value={text} onChange={e => setText(e.target.value)} className={`${field} min-h-16 resize-y py-2`} placeholder="e.g. Fixed the AC and checked the room." /></label>
        <div className="flex flex-wrap justify-end gap-2"><Button onClick={() => { setMode(undefined); setText('') }}>Cancel</Button><Button primary onClick={submit}>Mark as resolved</Button></div>
      </div>}
    </section>

    <section className="rounded-xl border border-line p-4" aria-label="Answers">
      <h3 className="mb-2 font-semibold">Answers</h3>
      {review.answers.length ? <dl className="divide-y divide-line">{review.answers.map((answer, i) => <div className="py-2" key={i}>
        <dt className="text-muted">{answer.prompt}</dt>
        <dd className="break-words">{answer.value || 'Not answered'}</dd>
      </div>)}</dl> : <p className="text-muted">No answers recorded.</p>}
      <p className="mt-2 border-t border-line pt-2 text-[11px] text-muted">Reviews cannot be edited or deleted. Old reviews keep the wording they were answered with.</p>
    </section>

    <section className="grid gap-3 rounded-xl border border-line p-4" aria-label="Internal notes">
      <div className="flex items-baseline justify-between gap-2"><h3 className="font-semibold">Internal notes</h3><span className="text-xs text-muted">Private · guests never see these</span></div>
      {review.notes.length > 0 && <ul className="grid gap-1.5">{review.notes.map(note => <li key={note.id} className="rounded-lg bg-pop px-2.5 py-1.5 text-xs"><span className="break-words">{note.text}</span><span className="mt-0.5 block text-[11px] text-muted">{members.find(m => m.id === note.authorId)?.name ?? 'Team'} · {new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(note.at)}</span></li>)}</ul>}
      <div className="flex flex-wrap items-center gap-2"><Button icon="edit" onClick={() => open('note')}>Add note</Button></div>
      {mode === 'note' && <div className="grid gap-2 rounded-lg bg-pop/60 p-2.5">
        <textarea autoFocus value={text} onChange={e => setText(e.target.value)} className={`${field} min-h-16 resize-y py-2`} placeholder="Write a note for the team…" aria-label="Internal note" />
        <div className="flex flex-wrap justify-end gap-2"><Button onClick={() => { setMode(undefined); setText('') }}>Cancel</Button><Button primary disabled={!text.trim()} onClick={submit}>Save note</Button></div>
      </div>}
    </section>
  </Panel>
}
