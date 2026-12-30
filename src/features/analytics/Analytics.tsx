import { useEffect, useState } from 'react'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import { formatDate, mean, rankInsights } from '@/features/reviews/review-metrics'
import { Stars } from '@/features/dashboard/Dashboard'
import type { ReviewFilter } from '@/features/dashboard/Dashboard'
import { spotName } from '@/features/spots/spot-model'
import type { Review, Spot, Zone, ZoneDef } from '../../../shared/models'
import { getZoneName } from '@/lib/zones'
import { isLowRating } from '@/features/reviews/review-metrics'
import { Badge, Button, csv, DatePicker, Empty, Panel, ResponsiveFilters, section, Select } from '@/ui/workspace'
import { usePhone } from '@/ui/mobile'

const dayKey = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
const signed = (n: number, fraction = 0) => new Intl.NumberFormat('en', { signDisplay: 'exceptZero', minimumFractionDigits: fraction, maximumFractionDigits: fraction }).format(n)
type Sort = 'name' | 'rating' | 'reviews' | 'open' | 'trend'
const columns = [{ id: 'name', label: 'Location' }, { id: 'rating', label: 'Rating' }, { id: 'reviews', label: 'Reviews' }, { id: 'open', label: 'Unresolved' }, { id: 'trend', label: 'Rating trend' }] as const

export default function Analytics({ reviews, spots: allSpots, zones = [], sampleDay, allowedZones, canViewReviews, openReviews }: {
  reviews: Review[]; spots: Spot[]; zones?: readonly ZoneDef[]; sampleDay: number; allowedZones: readonly Zone[];
  canViewReviews: boolean; openReviews: (filter: ReviewFilter) => void;
}) {
  const phone = usePhone()
  const [locationId, setLocationId] = useState<string>()
  const [volumePoint, setVolumePoint] = useState<number>()
  const [period, setPeriod] = useState(30)
  const [zone, setZone] = useState<Zone | 'All zones'>('All zones')
  const [sort, setSort] = useState<{ by: Sort; asc: boolean }>({ by: 'name', asc: true })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => innerHeight < 650 ? 4 : 5)
  useEffect(() => {
    const update = () => setPageSize(innerHeight < 650 ? 4 : 5)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  const focusZones = allowedZones.filter(z => zone === 'All zones' || z === zone)
  const scoped = reviews.filter(r => focusZones.includes(r.zone))
  const current = scoped.filter(r => r.day < period)
  const previous = scoped.filter(r => r.day >= period && r.day < period * 2)
  const spots = allSpots.filter(c => focusZones.includes(c.zone))
  const now = dayKey(new Date())
  const scans = (start: number, end: number) => spots.reduce((sum, spot) => {
    const recorded = spot.scanTimes ?? []
    // Older demo counts had no timestamps. Spread them across the demo's first 30 days.
    const historical = Math.max(0, spot.scans - recorded.length)
    const age = now - dayKey(new Date(sampleDay))
    let demo = 0
    for (let i = 0; i < 30; i++) if (age + i >= start && age + i < end) demo += Math.floor(historical / 30) + Number(i < historical % 30)
    return sum + demo + recorded.filter(time => { const day = now - dayKey(new Date(time)); return day >= start && day < end }).length
  }, 0)
  const scanCount = scans(0, period)
  const previousScans = scans(period, period * 2)
  const spotIds = new Set(spots.map(s => s.id))
  const qrCount = (list: Review[]) => list.filter(r => r.spotId && spotIds.has(r.spotId)).length
  const rate = scanCount ? qrCount(current) / scanCount * 100 : null
  const priorRate = previousScans ? qrCount(previous) / previousScans * 100 : null
  const openFor = (list: Review[]) => list.filter(r => isLowRating(r.rating) && r.status !== 'Resolved').length
  const durationFor = (list: Review[]) => {
    const values = list.filter(r => r.status === 'Resolved' && r.resolvedAt !== undefined && r.createdAt !== undefined).map(r => (r.resolvedAt! - r.createdAt!) / 3600000)
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
  }
  const openNow = openFor(current)
  const resolution = durationFor(current)
  const priorResolution = durationFor(previous)
  const locations = [
    ...focusZones.map(z => ({ id: `zone-${z}`, name: getZoneName(z, zones), type: 'Zone', zone: z, spotId: undefined as string | undefined })),
    ...spots.map(c => ({ id: c.id, name: spotName(c), type: getZoneName(c.zone, zones), zone: c.zone, spotId: c.id as string | undefined })),
  ].map(place => {
    const match = (r: Review) => r.zone === place.zone && (!place.spotId || r.spotId === place.spotId)
    const here = current.filter(match)
    const before = previous.filter(match)
    return { ...place, rating: here.length ? mean(here) : null, reviews: here.length, open: openFor(here), trend: before.length && here.length ? mean(here) - mean(before) : null }
  }).sort((a, b) => {
    if (sort.by === 'name') return a.name.localeCompare(b.name) * (sort.asc ? 1 : -1)
    const first = a[sort.by], second = b[sort.by]
    return first === null ? (second === null ? 0 : 1) : second === null ? -1 : (first - second) * (sort.asc ? 1 : -1)
  })
  const locationDetail = locations.find(item => item.id === locationId)
  const pages = Math.max(1, Math.ceil(locations.length / pageSize))
  const activePage = Math.min(page, pages)
  const complaints = rankInsights(current, false).filter(t => t.count > 1).slice(0, 3)
  const praise = rankInsights(current, true).slice(0, 3)
  const short = period <= 14
  const buckets = Math.min(period, phone ? 5 : short ? 14 : 10)
  const bars = Array.from({ length: buckets }, (_, i) => {
    const end = Math.round((buckets - i) * period / buckets)
    const start = Math.round((buckets - i - 1) * period / buckets)
    return { label: start === end - 1 ? formatDate(start) : `${formatDate(end - 1)} to ${formatDate(start)}`, count: current.filter(r => r.day >= start && r.day < end).length }
  })
  const max = Math.max(1, ...bars.map(b => b.count))
  const jump = (filter: ReviewFilter = {}) => openReviews({ period, zone, ...filter })
  const zoneName = (id: Zone) => getZoneName(id, zones)
  return <div className="@container/analytics grid min-w-0 gap-5">
    <div className={`${card} animate-rise flex flex-wrap items-center justify-between gap-3 border border-line/70 px-5 py-3.5`}>
      <h2 className="text-[14px] font-semibold">Guest feedback performance</h2>
      <div className="flex min-w-0 flex-wrap gap-2"><ResponsiveFilters name="Analytics" onReset={() => { setPeriod(30); setZone('All zones'); setPage(1); setVolumePoint(undefined); setSort({ by: 'name', asc: true }) }}><DatePicker value={period} onChange={value => { setPeriod(value); setPage(1); setVolumePoint(undefined) }} /><Select name="Analytics zone" value={zone} options={[['All zones', 'All zones'], ...allowedZones.map(id => [id, zoneName(id)] as [string, string])]} onChange={v => { setZone(v as typeof zone); setPage(1); setVolumePoint(undefined) }} />{phone && <><Select name="Sort locations by" value={sort.by} options={columns.map(col => [col.id, col.label] as [string, string])} onChange={by => { setSort({ ...sort, by: by as Sort }); setPage(1) }} /><Select name="Sort direction" value={sort.asc ? 'Ascending' : 'Descending'} options={['Ascending', 'Descending']} onChange={v => { setSort({ ...sort, asc: v === 'Ascending' }); setPage(1) }} /></>}</ResponsiveFilters><Button icon="download" title="Export location analytics" disabled={!locations.length} onClick={() => csv('revanta-location-analytics.csv', [['Location', 'Type or zone', 'Rating', 'Reviews', 'Unresolved', 'Rating change'], ...locations.map(r => [r.name, r.type, r.rating?.toFixed(2) ?? 'No ratings', r.reviews, r.open, r.trend?.toFixed(2) ?? 'No comparison'])])} /></div>
    </div>
    <div className="grid gap-4">
      <section className={`${card} animate-rise grid gap-4 border border-line/70 bg-accent-soft/65 px-6 py-5 [animation-delay:50ms] @min-[720px]/analytics:grid-cols-[1.25fr_1fr] phone:grid-cols-1!`}>
        <div><h2 className="flex items-center gap-2 text-[14px] font-semibold"><Icon name="insights" size={15} />What to follow up<Badge>AI summary</Badge></h2><p className="mt-2 text-[13px] leading-relaxed text-muted">{current.length ? `${current.length} reviews averaged ${mean(current).toFixed(1)} out of 5. ${openNow} low ${openNow === 1 ? 'rating is' : 'ratings are'} not resolved yet.${!complaints.length ? ' No complaint repeated in this period.' : ''}` : 'No reviews in this period.'}</p>{canViewReviews && current.length > 0 && <button type="button" className="mt-2 inline-flex min-h-8 items-center gap-1.5 text-xs font-semibold text-accent hover:underline" onClick={() => jump()}>View reviews<Icon name="right" size={12} /></button>}</div>
        {complaints.length > 0 && <ul className="divide-y divide-line/60">{complaints.slice(0, 2).map(topic => <li key={topic.key}>{canViewReviews ? <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-hover" onClick={() => jump({ insight: { ...topic, praise: false } })}><span className="min-w-0"><strong className="block truncate text-[13px] font-medium">{topic.name}</strong><span className="mt-0.5 block truncate text-xs text-muted">Follow up with the team</span></span><span className="shrink-0 text-xs text-muted tabular-nums">{topic.count} mentions</span></button> : <p className="py-2 text-xs">{topic.name} · {topic.count} mentions</p>}</li>)}</ul>}
      </section>
    </div>
    <>
      <div className="grid gap-3 @min-[520px]/analytics:grid-cols-3 phone:grid-cols-1!">
        <Metric delay={80} title="Reviews received" icon="reviews" value={String(current.length)} detail={`${signed(current.length - previous.length)} vs previous period`} />
        <Metric delay={130} title="Scan-to-review rate" icon="qr" value={rate === null ? 'No scans' : `${rate.toFixed(1)}%`} detail={rate !== null && priorRate !== null ? `${signed(rate - priorRate, 1)} pp vs previous period` : `${qrCount(current)} QR reviews from ${scanCount} scans`} />
        <Metric delay={180} title="Avg. resolution time" icon="check" value={resolution === null ? 'No resolutions' : `${resolution.toFixed(1)} h`} detail={resolution !== null && priorResolution !== null ? `${signed(resolution - priorResolution, 1)} h vs previous period` : 'No comparable resolution times'} />
      </div>
      <div className="grid gap-3 @min-[570px]/analytics:grid-cols-[1.45fr_1fr] phone:grid-cols-1!">
        <section className={`${section} animate-rise [animation-delay:200ms]`}><h2 className="text-base font-semibold">Review volume</h2>{phone ? <>
          <p aria-live="polite" className="mt-2 min-h-5 text-muted">{volumePoint !== undefined && bars[volumePoint] ? `${bars[volumePoint].label}: ${bars[volumePoint].count} reviews` : 'Tap a bar to see its review count.'}</p>
          <div className="mt-3 flex h-24 gap-1 border-b border-line" role="group" aria-label="Review volume by date">{bars.map((bar, index) => <button key={bar.label} type="button" aria-label={`${bar.label}: ${bar.count} reviews`} aria-pressed={volumePoint === index} onClick={() => setVolumePoint(index)} className="flex min-w-11 flex-1 items-end rounded-t px-1.5 hover:bg-hover"><span className="block min-h-0.5 w-full origin-bottom animate-grow rounded-t transition-[height,background-color] duration-500" style={{ height: `${bar.count / max * 100}%`, animationDelay: `${index * 35}ms`, background: volumePoint === index ? 'var(--accent)' : 'var(--chart)' }} /></button>)}</div>
        </> : <div className="mt-4 flex h-29 items-end gap-1.5 border-b border-line" role="img" aria-label={bars.map(b => `${b.label}: ${b.count}`).join('; ')}>{bars.map((b, index) => <span key={index} title={`${b.label}: ${b.count} reviews`} className="min-w-0 flex-1 origin-bottom animate-grow rounded-t bg-chart transition-[height,background-color] duration-500 hover:bg-accent" style={{ height: `${b.count / max * 100}%`, animationDelay: `${index * 35}ms` }} />)}</div>}<div className="mt-2 flex justify-between text-muted"><span>{formatDate(period - 1)}</span><span>Today</span></div></section>
        <section className={`${section} animate-rise [animation-delay:240ms]`}><h2 className="mb-4 text-[14px] font-semibold">Rating distribution</h2>{[5, 4, 3, 2, 1].map((n, index) => { const count = current.filter(r => r.rating === n).length; return <div key={n} className="my-3 flex items-center gap-3.5"><Stars rating={n} /><span className="h-2 grow overflow-hidden rounded-full bg-hover"><span className="block h-full origin-left animate-grow-x rounded-full bg-chart transition-[width] duration-500" style={{ width: `${current.length ? count / current.length * 100 : 0}%`, animationDelay: `${index * 60}ms` }} /></span><span className="w-8 text-right text-xs text-muted tabular-nums">{count}</span></div> })}</section>
      </div>
    </>
    <section className={`${card} min-w-0 overflow-hidden border border-line animate-rise motion-safe:animate-[workspace-enter_280ms_ease-out]`}>
      <h2 className="border-b border-line px-4 py-3.5 text-base font-semibold">Location performance</h2>
      {phone ? <ul className="divide-y divide-line">{locations.slice((activePage - 1) * pageSize, activePage * pageSize).map(r => <li key={r.id}><button type="button" aria-haspopup="dialog" className="flex min-h-14 w-full items-center justify-between gap-2 px-4 py-2 text-left hover:bg-hover" onClick={() => setLocationId(r.id)}><span className="min-w-0"><strong className="block truncate">{r.name}</strong><span className="text-muted">{r.reviews} reviews</span></span><span className="flex shrink-0 items-center gap-2">{r.rating?.toFixed(1) ?? 'No ratings'}<Icon name="next" size={14} /></span></button></li>)}</ul> : <div className="overflow-x-auto"><table className="w-full min-w-[585px] text-left"><caption className="sr-only">Zone and spot metrics. Rating trend compares the selected and previous periods.</caption><thead className="bg-pop text-muted"><tr>{columns.map(col => <th key={col.id} scope="col" aria-sort={sort.by === col.id ? sort.asc ? 'ascending' : 'descending' : 'none'} className="px-3 first:pl-4"><button type="button" className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap hover:text-fg" onClick={() => { setPage(1); setSort({ by: col.id, asc: sort.by === col.id ? !sort.asc : col.id === 'name' }) }}>{col.label}{sort.by === col.id && <Icon name={sort.asc ? 'up' : 'down'} size={14} />}</button></th>)}</tr></thead><tbody key={`${activePage}-${sort.by}-${sort.asc}`} className="divide-y divide-line motion-safe:animate-[workspace-enter_240ms_ease-out]">{locations.slice((activePage - 1) * pageSize, activePage * pageSize).map(r => <tr key={r.id} className="transition-colors hover:bg-hover focus-within:bg-hover">
        <td className="px-4 py-1.5">{canViewReviews ? <button type="button" className="grid min-h-11 content-center text-left font-semibold hover:underline" onClick={() => jump({ zone: r.zone, spotId: r.spotId })}>{r.name}<span className="font-normal text-muted">{r.type}</span></button> : <span className="grid">{r.name}<span className="text-muted">{r.type}</span></span>}</td>
        <td className="px-3">{r.rating?.toFixed(1) ?? 'No ratings'}</td><td className="px-3">{r.reviews}</td><td className="px-3">{r.open ? <Badge tone="urgent">{r.open}</Badge> : '0'}</td><td className={`px-3 ${r.trend === null ? 'text-muted' : r.trend > 0 ? 'text-good' : r.trend < 0 ? 'text-urgent' : 'text-muted'}`}>{r.trend === null ? 'No comparison' : `${signed(r.trend, 1)} pts`}</td>
      </tr>)}</tbody></table></div>}
      {locations.length ? <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2"><span className="text-muted">{locations.length} locations · Page {activePage} of {pages}</span><div className="flex gap-1"><Button title="Previous locations" icon="left" disabled={activePage === 1} onClick={() => setPage(activePage - 1)} /><Button title="Next locations" icon="next" disabled={activePage === pages} onClick={() => setPage(activePage + 1)} /></div></div> : <Empty>No locations to show.</Empty>}
    </section>
    {phone && locationDetail && <Panel title={locationDetail.name} eyebrow="Location performance" icon="analytics" close={() => setLocationId(undefined)} footer={canViewReviews && <Button primary onClick={() => jump({ zone: locationDetail.zone, spotId: locationDetail.spotId })}>View reviews</Button>}><dl className="divide-y divide-line rounded-xl border border-line px-4">{([
      ['Type or zone', locationDetail.type], ['Rating', locationDetail.rating?.toFixed(1) ?? 'No ratings'], ['Reviews', locationDetail.reviews], ['Unresolved low ratings', locationDetail.open], ['Rating trend', locationDetail.trend === null ? 'No comparison' : `${signed(locationDetail.trend, 1)} pts`],
    ] as const).map(([name, value]) => <div key={name} className="flex justify-between gap-3 py-3"><dt className="text-muted">{name}</dt><dd className="font-medium">{value}</dd></div>)}</dl></Panel>}
    <div className="grid gap-3 @min-[570px]/analytics:grid-cols-2 phone:grid-cols-1!">
      {([{ title: 'Recurring complaints', items: complaints, positive: false }, { title: 'Praise', items: praise, positive: true }]).map(group => <section key={group.title} className={`${card} animate-rise p-4`}><h2 className="text-base font-semibold">{group.title}</h2>{group.items.length ? <ul className="mt-2 divide-y divide-line">{group.items.map(topic => <li key={topic.key}>{canViewReviews ? <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg py-1 text-left hover:bg-hover" onClick={() => jump({ insight: { ...topic, praise: group.positive } })}><span className="min-w-0 truncate" title={topic.name}>{topic.name}</span><span className="flex shrink-0 items-center gap-1 text-muted">{topic.count}<Icon name="next" size={14} /></span></button> : <p className="py-2 text-muted">{topic.name} ({topic.count})</p>}</li>)}</ul> : <p className="mt-2 text-muted">Nothing to highlight in this period.</p>}</section>)}
    </div>
  </div>
}

function Metric({ title, icon, value, detail, delay = 0 }: { title: string; icon: 'reviews' | 'qr' | 'check'; value: string; detail: string; delay?: number }) {
  return <section style={{ animationDelay: `${delay}ms` }} className={`${card} animate-rise border border-line/70 px-5 py-4.5`}><h2 className="flex items-center justify-between gap-2 text-[13px] font-medium text-muted">{title}<span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent-soft/80 text-accent"><Icon name={icon} size={14} /></span></h2><p className="mt-2.5 animate-fade text-2xl font-semibold tracking-tight tabular-nums">{value}</p><p className="mt-1.5 text-xs text-muted">{detail}</p></section>
}
