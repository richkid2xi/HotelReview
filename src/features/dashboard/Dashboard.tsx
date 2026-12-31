import { useState } from 'react'
import type { ReactNode } from 'react'
import { DatePicker, Select } from '@/ui/Controls'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import type { IconName } from '@/ui/Icon'
import { defaultZoneNames, statuses } from '../../../shared/models'
import type { Review, Spot, Status, Zone, ZoneDef } from '../../../shared/models'
import { getZoneName } from '@/lib/zones'
import { formatDate, isLowRating, mean, reviewTime } from '@/features/reviews/review-metrics'
import { spotName } from '@/features/spots/spot-model'
import { ResponsiveFilters } from '@/ui/workspace'
import { usePhone } from '@/ui/mobile'

const muted = 'text-muted'

function StatCard({ label, value, unit, delta, period, icon, inverse, featured, delay = 0 }: { label: string; value: string | number; unit?: string; delta: number; period: number; icon: IconName; inverse?: boolean; featured?: boolean; delay?: number }) {
  const positive = inverse ? delta <= 0 : delta >= 0
  const arrow = delta > 0 ? '↑' : delta < 0 ? '↓' : '—'
  const change = delta === 0 ? '0' : `${delta > 0 ? '+' : ''}${delta}`
  return <section style={{ animationDelay: `${delay}ms` }} className={`${card} animate-rise flex flex-col justify-between gap-3 px-5 ${featured ? 'bg-accent-soft/45 py-5' : 'py-4'}`}>
    <div className="flex min-w-0 items-center justify-between gap-2">
      <h2 className={`truncate whitespace-nowrap font-medium text-muted ${featured ? 'text-[13px]' : 'text-xs'}`}>{label}</h2>
      <span className={featured ? 'text-accent' : 'text-muted/60'}><Icon name={icon} size={featured ? 17 : 14} /></span>
    </div>
    <p className={`${featured ? 'text-[34px]' : 'text-[24px]'} leading-none font-semibold tracking-[-.035em] tabular-nums animate-fade`}>{value}{unit && <span className={`ml-1.5 font-medium tracking-normal text-muted ${featured ? 'text-sm' : 'text-xs'}`}>{unit}</span>}</p>
    <p className="text-xs text-muted"><span className={`font-semibold tabular-nums ${delta === 0 ? muted : positive ? 'text-good' : 'text-urgent'}`}>{delta === 0 ? 'No change' : `${arrow} ${change}`}</span>{delta !== 0 && ` vs previous ${period} ${period === 1 ? 'day' : 'days'}`}</p>
  </section>
}

export function RatingChart({ reviews, period, zone, showValue = true }: { reviews: Review[]; period: number; zone: string; showValue?: boolean }) {
  const phone = usePhone()
  const [point, setPoint] = useState<number | null>(null)
  const points = Array.from({ length: period }, (_, i) => {
    const day = period - 1 - i
    const daily = reviews.filter(r => r.day === day)
    return { day, rating: daily.length ? mean(daily) : null, total: daily.length }
  })
  const filled = points.filter(p => p.rating !== null)
  const selected = (point === null ? (period === 30 && zone === 'All zones' && points[3].rating !== null ? points[3] : filled[Math.round((filled.length - 1) / 3)]) : points[point]) ?? points[0]
  const toX = (day: number) => period === 1 ? .5 : (period - 1 - day) / (period - 1)
  const toY = (rating: number) => (5 - rating) / 4
  const path = filled.map((p, i) => `${i ? 'L' : 'M'}${toX(p.day) * 1000} ${toY(p.rating!) * 200}`).join(' ')
  const area = filled.length ? `${path} L${toX(filled[filled.length - 1].day) * 1000} 200 L${toX(filled[0].day) * 1000} 200 Z` : ''
  const position = toX(selected.day) * 100
  const marks = Math.min(phone ? 3 : 7, period)
  const labels = Array.from({ length: marks }, (_, i) => points[Math.round(i * (period - 1) / Math.max(1, marks - 1))])
  return <section id="analytics" className={`${card} scroll-mt-4 px-6 pt-5 pb-4 animate-rise [animation-delay:120ms]`}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-[15px] font-semibold">Rating over time</h2>
      {filled.length > 0 && <span className={`tabular-nums ${showValue ? 'text-base font-semibold text-fg' : 'rounded-md bg-hover/70 px-2.5 py-0.5 text-xs font-medium text-muted'}`}>Avg {mean(reviews).toFixed(1)} / 5</span>}
    </div>
    {!filled.length ? <p className="py-10 text-sm text-muted">No ratings for this date range.</p> : <>
    <div className="mt-5 grid grid-cols-[18px_minmax(0,1fr)] gap-x-4 pr-2 sm:pr-3">
      <div className="relative h-[154px] text-right text-xs text-muted tabular-nums sm:h-[172px]" aria-hidden="true">{(phone ? [5, 3, 1] : [5, 4, 3, 2, 1]).map(value => <span key={value} className="absolute right-0 -translate-y-1/2" style={{ top: `${(5 - value) * 25}%` }}>{value}</span>)}</div>
      <div className="group relative h-[154px] cursor-crosshair sm:h-[172px]" tabIndex={0} role="slider" aria-label="Rating chart date" aria-valuemin={1} aria-valuemax={period} aria-valuenow={period - selected.day} aria-valuetext={`${formatDate(selected.day, true)}, ${selected.rating === null ? 'no reviews' : `rating ${selected.rating.toFixed(1)}, ${selected.total} reviews`}`} onKeyDown={e => {
        const index = period - 1 - selected.day
        if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          e.preventDefault()
          setPoint(e.key === 'Home' ? 0 : e.key === 'End' ? period - 1 : Math.max(0, Math.min(period - 1, index + (['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1))))
        }
      }} onPointerDown={e => {
        const bounds = e.currentTarget.getBoundingClientRect()
        setPoint(Math.max(0, Math.min(period - 1, Math.round(((e.clientX - bounds.left) / bounds.width) * (period - 1)))))
      }} onPointerMove={e => {
        if (e.pointerType !== 'mouse') return
        const bounds = e.currentTarget.getBoundingClientRect()
        setPoint(Math.max(0, Math.min(period - 1, Math.round(((e.clientX - bounds.left) / bounds.width) * (period - 1)))))
      }}>
        <svg className="absolute inset-0 size-full overflow-visible" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
          {[0, 50, 100, 150, 200].map(y => <path key={y} d={`M0 ${y}H1000`} stroke="var(--line)" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" />)}
          <path className="chart-area" d={area} fill="var(--chart)" fillOpacity=".09" />
          <path className="chart-line" d={path} fill="none" stroke="var(--chart)" strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" pathLength={1} />
        </svg>
        {point !== null && <div className="pointer-events-none absolute inset-y-0 w-px bg-chart/55" style={{ left: `${position}%` }} />}
        {selected.rating !== null && <div className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-fg" style={{ left: `${position}%`, top: `${toY(selected.rating) * 100}%` }} />}
        {point !== null && <div className="pointer-events-none absolute z-10 w-[124px] rounded-lg border border-line bg-pop px-3 py-2 text-xs shadow-lg" style={{ left: `clamp(4px, calc(${position}% ${position > 72 ? '- 136px' : '+ 12px'}), calc(100% - 124px))`, top: 4 }}>
          <p className="font-medium">{formatDate(selected.day, true)}</p><p className="mt-0.5 text-muted">{selected.rating === null ? 'No rating' : `Rating ${selected.rating.toFixed(1)}`}</p><p className="text-muted">{selected.total} {selected.total === 1 ? 'review' : 'reviews'}</p>
        </div>}
      </div>
      <div /><div className="relative mt-1.5 h-6 text-[11px] text-muted" aria-hidden="true">
        {labels.map((p, i) => <span key={p.day} className={`absolute top-1 -translate-x-1/2 whitespace-nowrap ${!phone && i % 2 && i !== labels.length - 1 ? 'hidden sm:block' : ''} ${point !== null && Math.abs(toX(p.day) - toX(selected.day)) < .14 ? 'invisible' : ''}`} style={{ left: `${Math.min(98, Math.max(2, toX(p.day) * 100))}%` }}>{formatDate(p.day)}</span>)}
        {point !== null && <span className="absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-full bg-fg px-2.5 py-0.5 font-medium text-page" style={{ left: `${Math.min(94, Math.max(6, position))}%` }}>{formatDate(selected.day)}</span>}
      </div>
    </div>
    </>}
  </section>
}

export function Stars({ rating, urgent = false }: { rating: number; urgent?: boolean }) {
  return <span className={`inline-flex items-center gap-1 text-[13px] tabular-nums ${urgent || isLowRating(rating) ? 'text-urgent' : 'text-fg'}`} aria-label={`${rating} out of 5 stars`}><Icon name="star" size={12} />{rating}</span>
}

function AttentionRow({ review, spots, zones = [], onClick }: { review: Review; spots: Spot[]; zones?: readonly ZoneDef[]; onClick: () => void }) {
  const place = spots.find(spot => spot.id === review.spotId)
  return <button type="button" onClick={onClick} className="group grid min-h-[54px] w-full grid-cols-[32px_minmax(0,1fr)_auto_14px] items-center gap-3.5 rounded-lg border-b border-line/60 px-2.5 py-3 text-left transition-colors last:border-b-0 hover:bg-hover">
    <Stars rating={review.rating} />
    <span className="min-w-0">
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate text-[13px] font-medium text-fg">{review.comment || review.answers.find(a => /went wrong/i.test(a.prompt))?.value || 'No comment'}</span>
        {isLowRating(review.rating) && <span className="shrink-0 rounded-md bg-urgent/12 px-1.5 py-0.5 text-[10.5px] font-medium text-urgent">{review.rating <= 1 ? '1-star alert' : 'Low rating'}</span>}
      </span>
      <span className="mt-1 flex items-center gap-2 text-[11px] text-muted"><span>{place ? spotName(place) : getZoneName(review.zone, zones)}</span><span>{review.ref}</span></span>
    </span>
    <span className="text-right text-xs text-muted tabular-nums">{reviewTime(review)}</span>
    <span className="text-muted/50 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-fg"><Icon name="next" size={14} /></span>
  </button>
}

function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button type="button" onClick={onClick} className="inline-flex min-h-8 items-center justify-start gap-1.5 rounded-md px-2 text-xs font-medium text-muted hover:bg-hover hover:text-fg">{children}<Icon name="right" size={13} /></button>
}

export function ZonePerformance({ reviews, onSelect, title = 'Zone performance', selected, allowedZones = defaultZoneNames, zones = [] }: { reviews: Review[]; onSelect: (zone: Zone) => void; title?: string; selected?: string; allowedZones?: readonly Zone[]; zones?: readonly ZoneDef[] }) {
  const data = allowedZones.map(zone => { const list = reviews.filter(r => r.zone === zone); return { zone, count: list.length, rating: mean(list) } })
  const ranked = data.filter(r => r.count).sort((a, b) => b.rating - a.rating)
  const best = ranked[0]
  const lowest = ranked.length > 1 ? ranked[ranked.length - 1].zone : null
  const minFloor = ranked.length ? Math.min(3, Math.max(0, Math.floor(ranked[ranked.length - 1].rating * 2) / 2 - 0.5)) : 0
  const span = Math.max(0.5, 5 - minFloor)
  const ticks = minFloor === 3 ? [5, 4, 3] : [5, +(minFloor + span / 2).toFixed(1), minFloor]
  const barHeight = (rating: number, count: number) => count ? `${Math.max(10, Math.min(100, ((rating - minFloor) / span) * 82 + 10))}%` : '0%'
  return <section className={`${card} flex flex-col px-6 pt-5 pb-4 animate-rise [animation-delay:200ms]`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {best ? <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent">Top: {getZoneName(best.zone, zones)}</span> : <span className="text-xs text-muted">No ratings</span>}
    </div>
    <div className="mt-5 grid min-h-0 flex-1 grid-cols-[24px_minmax(0,1fr)] gap-x-3">
      <div className="relative h-[142px] pb-px text-right text-[11px] text-muted tabular-nums sm:h-[156px]" aria-hidden="true">
        {ticks.map(t => <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${Math.max(6, Math.min(94, ((5 - t) / span) * 82 + 6))}%` }}>{t.toFixed(1)}</span>)}
      </div>
      <div className="relative grid min-h-0" style={{ gridTemplateColumns: `repeat(${Math.max(1, data.length)}, minmax(0, 1fr))` }} aria-label="Ratings and review counts by zone">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[142px] sm:h-[156px]" aria-hidden="true">
          {ticks.map(t => <div key={t} className="absolute inset-x-0 border-t border-dashed border-line/60" style={{ top: `${Math.max(6, Math.min(94, ((5 - t) / span) * 82 + 6))}%` }} />)}
        </div>
        {data.map(({ zone, rating, count }, index) => <button type="button" key={zone} onClick={() => onSelect(zone)} aria-pressed={selected === zone} title={`${getZoneName(zone, zones)}: ${count ? `${rating.toFixed(1)} / 5 · ` : ''}${count} ${count === 1 ? 'review' : 'reviews'}${zone === lowest ? ' (lowest rated)' : ''}`} aria-label={`${getZoneName(zone, zones)}: ${count ? rating.toFixed(1) + ' out of 5,' : ''} ${count} reviews${zone === lowest ? ', lowest rated zone' : ''}`} className={`group relative z-10 flex min-w-0 flex-col items-center justify-end rounded-lg px-1 pt-1 pb-1.5 text-center transition-colors hover:bg-hover/70 ${zone === selected ? 'bg-hover/80 ring-1 ring-inset ring-line' : ''}`}>
          <span className="mb-2 flex h-[138px] w-full items-end justify-center border-b border-line sm:h-[152px]">
            <span className={`relative w-[44%] max-w-8 min-w-2.5 origin-bottom animate-grow rounded-t-[3px] transition-[height,background-color] duration-500 ${zone === lowest ? 'bg-urgent/75 group-hover:bg-urgent' : zone === best?.zone ? 'bg-chart group-hover:brightness-110' : 'bg-chart/65 group-hover:bg-chart'}`} style={{ height: barHeight(rating, count), animationDelay: `${index * 55}ms` }}>
              {count > 0 && <span className={`absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] font-medium tabular-nums ${zone === lowest ? 'text-urgent' : 'text-fg'}`}>{rating.toFixed(1)}</span>}
            </span>
          </span>
          <span className={`max-w-full truncate text-xs font-medium ${zone === lowest ? 'text-urgent' : 'text-fg'}`}>{getZoneName(zone, zones)}</span>
          <span className="mt-1 text-[11px] text-muted tabular-nums">n={count}</span>
        </button>)}
      </div>
    </div>
    <p className="mt-2.5 text-right text-[11px] text-muted">Scale {minFloor.toFixed(1)}–5.0 · n = reviews</p>
  </section>
}

function TableRow({ review, onClick, zones = [] }: { review: Review; onClick: () => void; zones?: readonly ZoneDef[] }) {
  return <tr className={`border-t border-line/70 align-middle transition-colors hover:bg-hover ${isLowRating(review.rating) ? 'bg-urgent/[.035]' : ''}`}>
    <td className="py-2.5 pr-4 text-[13px] font-medium"><button type="button" onClick={onClick} className="min-h-8 text-left hover:underline">{review.guest}</button></td><td className="py-2.5 pr-4 text-[13px] text-muted">{getZoneName(review.zone, zones)}</td><td className="py-2.5 pr-4"><Stars rating={review.rating} /></td><td className="py-2.5 pr-4 truncate text-[13px] text-muted">{review.comment}</td><td className="py-2.5 pr-4 text-xs text-muted tabular-nums">{reviewTime(review)}</td>
  </tr>
}
function ReviewTable({ reviews, onReview, zones = [] }: { reviews: Review[]; onReview: (review: Review) => void; zones?: readonly ZoneDef[] }) {
  return reviews.length ? <><div className="hidden lg:block"><table className="w-full table-fixed text-left">
    <thead className="text-[11px] tracking-wider text-muted/80 uppercase"><tr>{['Guest', 'Zone', 'Rating', 'Comment', 'Time'].map((column, i) => <th key={column} scope="col" className={`py-2.5 font-semibold ${['w-[17%]', 'w-[13%]', 'w-[8%]', 'w-[54%]', 'w-[8%] text-right'][i]}`}>{column}</th>)}</tr></thead>
    <tbody>{reviews.map(review => <TableRow key={review.id} review={review} zones={zones} onClick={() => onReview(review)} />)}</tbody>
  </table></div><ul className="lg:hidden">{reviews.map(r => <li key={r.id} className={`border-t border-line/70 ${isLowRating(r.rating) ? 'bg-urgent/[.035]' : ''}`}><button type="button" onClick={() => onReview(r)} className="grid min-h-12 w-full gap-1 py-3 text-left hover:bg-hover"><span className="flex flex-wrap items-center gap-2"><strong className="text-[13px] font-medium">{r.guest}</strong><Stars rating={r.rating} /><span className="ml-auto text-xs text-muted">{reviewTime(r)}</span></span><span className="text-xs text-muted">{getZoneName(r.zone, zones)} · {r.comment}</span></button></li>)}</ul></> : <p className="py-6 text-sm text-muted">No matching reviews.</p>
}

export type ReviewFilter = { period?: number; zone?: Zone | 'All zones'; status?: Status; insight?: { key: string; name: string; praise: boolean }; id?: string | number; query?: string; spotId?: string }

export default function Dashboard({ hotel, reviews, openReviews, zones = [], allowedZones = defaultZoneNames, setupAction, hasSpots, spots }: {
  hotel: string; reviews: Review[]; openReviews: (filter?: ReviewFilter) => void; zones?: readonly ZoneDef[]; allowedZones?: readonly Zone[];
  setupAction?: () => void; hasSpots: boolean; spots: { id: string; name?: string; zone: Zone; scans: number; active: boolean }[];
}) {
  const [period, setPeriod] = useState(30)
  const [zone, setZone] = useState<Zone | 'All zones'>('All zones')
  const [status, setStatus] = useState<Status>('New')
  const current = reviews.filter(r => r.day < period)
  const match = (r: Review) => zone === 'All zones' || r.zone === zone
  const filtered = current.filter(match)
  const previous = reviews.filter(r => r.day >= period && r.day < 2 * period && match(r))
  const shown = filtered.filter(r => r.status === status).sort((a, b) => Number(isLowRating(a.rating)) - Number(isLowRating(b.rating)) || b.rating - a.rating || (b.createdAt ?? 0) - (a.createdAt ?? 0))
  const rating = mean(filtered)
  const openReview = (review: Review) => openReviews({ id: review.id, zone, period })
  const lowNow = filtered.filter(r => isLowRating(r.rating)).length
  const lowPrevious = previous.filter(r => isLowRating(r.rating)).length
  const newLow = filtered.filter(r => isLowRating(r.rating) && r.status === 'New')
  const newAny = filtered.filter(r => r.status === 'New')
  return <div className="grid gap-5">
      <section className={`${card} animate-rise flex flex-col justify-between gap-4 px-6 py-5 sm:flex-row sm:items-center`}>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold tracking-wider text-muted/80 uppercase">{new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date())}</p>
          <h2 className="mt-1.5 wrap-anywhere text-[26px] leading-tight font-semibold tracking-[-.03em]">{hotel}</h2>
          <p className="mt-1.5 text-[13px] text-muted">Guest feedback and service performance at a glance.</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2.5" role="group" aria-label="Dashboard filters">
          <ResponsiveFilters name="Dashboard" onReset={() => { setPeriod(30); setZone('All zones') }}>
          <DatePicker value={period} onChange={setPeriod} />
          <Select name="Zone" value={zone} options={[['All zones', 'All zones'], ...allowedZones.map(id => [id, getZoneName(id, zones)] as [string, string])]} onChange={v => setZone(v as typeof zone)} />
          </ResponsiveFilters>
        </div>
      </section>

      {filtered.length > 0 && (newLow.length > 0 || newAny.length > 0) && <section aria-label="Needs attention now" className="grid gap-3 sm:grid-cols-2">
        {([{ key: 'low', title: 'Low ratings · New', items: newLow, alert: true }, { key: 'new', title: 'New reviews', items: newAny, alert: false }] as const).map((group, index) => <section key={group.key} style={{ animationDelay: `${40 + index * 45}ms` }} className={`${card} animate-rise px-4 py-3.5 ${group.items.length && group.alert ? 'ring-urgent/30' : ''}`}>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-[12px] font-semibold tracking-wide text-muted uppercase">{group.title}</h3>
            <p className={`text-xl font-semibold tabular-nums ${group.items.length && group.alert ? 'text-urgent' : group.items.length ? 'text-fg' : 'text-muted'}`}>{group.items.length}</p>
          </div>
          {group.items.length ? <ul className="mt-1.5 grid gap-0.5">{group.items.slice(0, 2).map(review => <li key={review.id}><button type="button" onClick={() => openReview(review)} className="flex w-full items-center gap-2 rounded-md py-1 text-left text-xs hover:text-fg">
            <span className="shrink-0 tabular-nums text-urgent">{review.rating}★</span>
            <span className="min-w-0 flex-1 truncate">{review.comment || 'No comment'}</span>
            <span className="shrink-0 truncate text-[11px] text-muted">{spots.find(spot => spot.id === review.spotId) ? spotName(spots.find(spot => spot.id === review.spotId)!) : getZoneName(review.zone, zones)}</span>
          </button></li>)}</ul> : <p className="mt-1.5 text-xs text-muted">Nothing here right now.</p>}
        </section>)}
      </section>}

      <div className="grid gap-4 sm:grid-cols-[1.35fr_1fr_1fr] phone:grid-cols-1!">
        <StatCard featured delay={60} icon="star" label="Average guest rating" value={filtered.length ? rating.toFixed(1) : 'No ratings'} unit={filtered.length ? '/ 5' : undefined} period={period} delta={previous.length && filtered.length ? +(rating - mean(previous)).toFixed(1) : 0} />
        <StatCard delay={110} icon="reviews" label="Reviews" value={filtered.length} period={period} delta={filtered.length - previous.length} />
        <StatCard delay={160} icon="alert" label="Low ratings (1–3)" value={lowNow} period={period} delta={lowNow - lowPrevious} inverse />
      </div>

      {!reviews.length && <section className={`${card} flex flex-wrap items-center justify-between gap-4 p-6`}><div><h2 className="text-[15px] font-semibold">No guest feedback yet</h2><p className="mt-1 text-[13px] text-muted">{hasSpots ? 'Guests can leave feedback once the guest form for their area is published.' : 'Create a spot and publish its area guest form to start collecting feedback.'}</p></div>{setupAction && <LinkButton onClick={setupAction}>{hasSpots ? 'Go to Questions' : 'Go to Spots & QR'}</LinkButton>}</section>}
      {reviews.length > 0 && <>
      <RatingChart key={`${period}:${zone}`} reviews={filtered} period={period} zone={zone} showValue={false} />
      <div className="grid gap-5 lg:grid-cols-2">
        <section className={`${card} flex flex-col px-6 pt-5 pb-4 animate-rise [animation-delay:160ms]`}>
          <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-[15px] font-semibold">Needs Attention</h2><LinkButton onClick={() => openReviews({ status, zone, period })}>View all</LinkButton></div>
          <div className="grid grid-cols-3 border-b border-line" role="group" aria-label="Review status">
            {statuses.map(item => <button key={item} type="button" onClick={() => setStatus(item)} aria-pressed={status === item} className={`min-h-9 border-b-2 px-1 text-[13px] whitespace-nowrap hover:bg-hover ${status === item ? 'border-fg font-medium text-fg' : 'border-transparent text-muted'}`}>{item} <span className="ml-0.5 text-xs text-muted tabular-nums">{filtered.filter(r => r.status === item).length}</span></button>)}
          </div>
          <div className="mt-1.5 flex-1">{shown.length ? shown.slice(0, 4).map(review => <AttentionRow key={review.id} review={review} spots={spots} zones={zones} onClick={() => openReview(review)} />) : <p className="py-6 text-sm text-muted">No {status.toLowerCase()} reviews.</p>}</div>
        </section>
        <ZonePerformance reviews={current} allowedZones={allowedZones} zones={zones} selected={zone} onSelect={z => setZone(zone === z ? 'All zones' : z)} />
      </div>
      <section className={`${card} px-6 pt-5 pb-4 animate-rise [animation-delay:240ms]`}>
        <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-[15px] font-semibold">Recent Reviews</h2><LinkButton onClick={() => openReviews({ zone, period })}>View all</LinkButton></div>
        <ReviewTable reviews={filtered.slice(0, 5)} onReview={openReview} zones={zones} />
      </section>
      </>}
  </div>
}
