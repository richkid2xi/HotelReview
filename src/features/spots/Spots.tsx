import { useEffect, useState } from 'react'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import type { Forms, Review, Scope, Spot, Zone, ZoneDef } from '../../../shared/models'
import { getZoneName } from '@/lib/zones'
import { roomNamesFromRanges, spotName } from './spot-model'
import { Badge, Button, DataList, DetailLayout, download, Empty, field, label, Panel, ResponsiveFilters, Select, toolbar } from '@/ui/workspace'
import type { Prompt } from '@/ui/workspace'
import { spotScope } from '@/features/questions/forms'

const qrLink = (id: string) => `${location.origin}/review/${encodeURIComponent(id)}`
async function qrPNG(spot: Spot, width: number) {
  const { default: qr } = await import('qrcode')
  return qr.toDataURL(qrLink(spot.publicToken ?? spot.id), { width, margin: 3 })
}
function QRPreview({ spot, large }: { spot: Spot; large?: boolean }) {
  const [image, setImage] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    qrPNG(spot, large ? 420 : 92).then(url => { if (active) setImage(url) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [spot.id, spot.publicToken, large])
  return <span className={`inline-grid shrink-0 place-items-center overflow-hidden rounded-md bg-white text-black ${large ? 'size-44' : 'size-8'}`}>{image && !failed ? <img src={image} alt={`${spotName(spot)} QR code`} className="size-full" onError={() => setFailed(true)} /> : failed ? <span className="text-center text-xs">{large ? 'QR unavailable' : <Icon name="qr" />}<span className="sr-only">{!large && 'QR unavailable'}</span></span> : <span role="status" aria-label="Loading QR code"><Icon name="qr" /></span>}</span>
}
async function qrPDF(spots: Spot[], zones: ZoneDef[] = []) {
  const [{ jsPDF }, images] = await Promise.all([import('jspdf'), Promise.all(spots.map(spot => qrPNG(spot, 720)))])
  const pdf = new jsPDF()
  spots.forEach((spot, i) => {
    if (i) pdf.addPage()
    pdf.setFontSize(19); pdf.text(pdf.splitTextToSize(spotName(spot), 168), 20, 26)
    pdf.setFontSize(11); pdf.text(`Revanta / ${getZoneName(spot.zone, zones)}`, 20, 43)
    pdf.addImage(images[i], 'PNG', 50, 49, 110, 110)
    pdf.setFontSize(10); pdf.text(pdf.splitTextToSize(qrLink(spot.publicToken ?? spot.id), 167), 20, 174)
  })
  pdf.save(spots.length === 1 ? `revanta-${spots[0].id}.pdf` : 'revanta-qr-codes.pdf')
}

export function QRCodes({ spots, reviews, zones, forms, addSpots, toggleSpot, prompt, notify, allowedZones, readOnly, onPrint, openQuestions, saveZone, addZone }: {
  spots: Spot[]; reviews: Review[]; zones: ZoneDef[]; forms: Forms;
  addSpots: (spots: Spot[]) => void; toggleSpot: (spot: Spot) => void; prompt: Prompt; notify: (text: string) => void;
  allowedZones: readonly Zone[]; readOnly: boolean; onPrint: () => void;
  openQuestions: (scope?: Scope) => void; saveZone: (zone: ZoneDef, action?: string) => void; addZone: (name: string) => void;
}) {
  const [selected, setSelected] = useState('')
  const [creating, setCreating] = useState(false)
  const [zonesOpen, setZonesOpen] = useState(false)
  const [filter, setFilter] = useState('All zones')
  const [zoneDrafts, setZoneDrafts] = useState<Record<string, string>>({})
  const [newZone, setNewZone] = useState('')
  const nameOf = (id: Zone) => getZoneName(id, zones)
  const visibleZones = allowedZones.map(id => zones.find(zone => zone.id === id) ?? { id, name: getZoneName(id, zones) })
  const occupied = allowedZones.filter(id => spots.some(spot => spot.zone === id))
  const visible = spots.filter(spot => allowedZones.includes(spot.zone) && (filter === 'All zones' || spot.zone === filter))
  const spot = visible.find(item => item.id === selected)
  const activeSpots = visible.filter(item => item.active)
  const formState = (item: Spot) => forms[`spot:${item.id}`] ? 'Zone + own' : 'Zone'
  const downloadPDF = (list: Spot[]) => prompt({ title: list.length === 1 ? 'Download QR code' : 'Download QR codes', message: `${list.length} ${list.length === 1 ? 'code' : 'codes'} · PDF`, confirm: 'Download PDF', run: async () => { await qrPDF(list, zones); onPrint(); notify('QR PDF downloaded') } })
  return <>
    <div className={toolbar}>
      <ResponsiveFilters name="Spots & QR" onReset={() => setFilter('All zones')}><Select name="Spot zone" value={filter} options={[['All zones', 'All zones'], ...visibleZones.map(zone => [zone.id, zone.name] as [string, string])]} onChange={setFilter} /></ResponsiveFilters>
      <Button icon="download" disabled={!activeSpots.length} onClick={() => downloadPDF(activeSpots)}>Download all</Button>
      {!readOnly && <Button icon="settings" onClick={() => { setZoneDrafts({}); setNewZone(''); setZonesOpen(true) }}>Zones</Button>}
      <div className="ml-auto"><Button primary icon="plus" disabled={!allowedZones.length || readOnly} onClick={() => { setSelected(''); setCreating(true) }}>New spot</Button></div>
    </div>
    <DetailLayout detail={creating && !readOnly ? <SpotCreator spots={spots} zones={visibleZones} initialZone={filter === 'All zones' ? visibleZones[0] : { id: filter, name: nameOf(filter) }} close={() => setCreating(false)} create={next => { addSpots(next); if (filter !== 'All zones') setFilter(next[0].zone); setCreating(false); setSelected(next.length === 1 ? next[0].id : '') }} prompt={prompt} /> : spot && <SpotDrawer key={spot.id} spot={spot} zoneName={nameOf(spot.zone)} reviewCount={reviews.filter(r => r.spotId === spot.id).length} formState={formState(spot)} close={() => setSelected('')} downloadPDF={() => downloadPDF([spot])} prompt={prompt} notify={notify} toggle={() => toggleSpot(spot)} readOnly={readOnly} openQuestions={() => openQuestions(spotScope(spot.id))} />}>
      <div className={`grid items-start gap-5 ${filter === 'All zones' ? '2xl:grid-cols-2' : ''}`}>{occupied.filter(id => filter === 'All zones' || id === filter).map(id => {
        const list = visible.filter(item => item.zone === id)
        return <section className={`${card} @container/list overflow-hidden animate-rise`} aria-label={`${nameOf(id)} spots`} key={id}>
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5"><h2 className="text-[14px] font-semibold">{nameOf(id)}</h2><Badge>{list.length} {list.length === 1 ? 'spot' : 'spots'}</Badge></div>
          <DataList columns={['Spot name', 'QR code', 'Scans', 'Reviews', 'Status', 'Guest form']} widths="1.55fr .7fr .54fr .6fr .8fr 1.1fr" select={id => setSelected(String(id))} active={selected} rows={list.map(item => {
            const count = reviews.filter(r => r.spotId === item.id).length
            const status = <Badge tone={item.active ? 'good' : 'neutral'}>{item.active ? 'Active' : 'Inactive'}</Badge>
            const form = formState(item)
            return { id: item.id, cells: [spotName(item), <QRPreview spot={item} />, item.scans, count, status, <span className="text-muted">{form}</span>], mobile: <span className="flex items-center gap-3"><span className="phone:hidden"><QRPreview spot={item} /></span><span className="min-w-0 grow"><strong className="block truncate font-semibold">{spotName(item)}</strong><span className="block text-muted phone:hidden">{item.scans} scans · {count} reviews</span><span className="block truncate text-muted">{form}</span></span>{status}</span> }
          })} empty="No spots in this zone yet." />
        </section>
      })}{!occupied.length && <div className={`${card} 2xl:col-span-2`}><Empty icon="qr">{allowedZones.length ? 'No spots yet. Add a spot to create its guest QR code.' : 'No locations assigned.'}</Empty></div>}</div>
    </DetailLayout>

    {zonesOpen && !readOnly && <Panel title="Zones" eyebrow="Hotel structure" icon="settings" close={() => setZonesOpen(false)}>
      <p className="text-muted">Zones group your spots (for example Room or Restaurant). Rename a zone or add a new one.</p>
      <div className="grid gap-2">
        {visibleZones.map(zone => <div key={zone.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-2.5">
          <input aria-label={`Rename ${zone.name}`} className={`${field} min-w-0 flex-1`} value={zoneDrafts[zone.id] ?? zone.name} maxLength={40} onChange={e => setZoneDrafts(old => ({ ...old, [zone.id]: e.target.value }))} onBlur={() => { const next = (zoneDrafts[zone.id] ?? zone.name).trim(); if (next && next !== zone.name) { saveZone({ ...zone, name: next }, `Zone renamed from ${zone.name} to ${next}`); setZoneDrafts(old => { const copy = { ...old }; delete copy[zone.id]; return copy }) } }} />
          <span className="shrink-0 text-xs text-muted">{spots.filter(item => item.zone === zone.id).length} spots</span>
        </div>)}
      </div>
      <div className="grid gap-2 rounded-xl border border-line p-3.5">
        <h3 className="font-semibold">Add a zone</h3>
        <div className="flex flex-wrap items-center gap-2"><input aria-label="New zone name" placeholder="e.g. Gym" maxLength={40} value={newZone} onChange={e => setNewZone(e.target.value)} className={`${field} min-w-0 flex-1`} /><Button icon="plus" disabled={!newZone.trim()} onClick={() => { addZone(newZone.trim()); setNewZone('') }}>Add zone</Button></div>
      </div>
    </Panel>}
  </>
}

export function SpotCreator({ spots, zones, initialZone, close, create, prompt }: { spots: Spot[]; zones: ZoneDef[]; initialZone?: ZoneDef; close: () => void; create: (spots: Spot[]) => void; prompt: Prompt }) {
  const [zone, setZone] = useState(initialZone?.id ?? zones[0]?.id ?? 'General')
  const isRoom = zone === 'Room' || zones.find(item => item.id === zone)?.name === 'Room'
  const [mode, setMode] = useState<'single' | 'range'>(isRoom ? 'range' : 'single')
  const [name, setName] = useState('')
  const [range, setRange] = useState('')
  const [error, setError] = useState('')
  const zoneName = zones.find(item => item.id === zone)?.name ?? zone
  const existing = new Set(spots.filter(item => item.zone === zone).map(item => spotName(item).trim().replace(/\s+/g, ' ').toLowerCase()))
  const parsed = roomNamesFromRanges(range)
  const fresh = parsed.error ? [] : parsed.names.filter(item => !existing.has(item.toLowerCase()))
  const rangeMode = isRoom && mode === 'range'
  const make = (spot: string): Spot => ({ id: `s-${crypto.randomUUID().slice(0, 12)}`, zone, name: spot, active: true, scans: 0, scanTimes: [] })
  const footerLabel = rangeMode && fresh.length > 1 ? `Create ${fresh.length} spots` : 'Create spot'
  return <Panel title={rangeMode && fresh.length > 1 ? 'New spots' : 'New spot'} eyebrow="Spots & QR" icon="qr" close={close} footer={<Button primary type="submit" form="new-qr-form">{footerLabel}</Button>}>
    <p className="text-muted">Give the spot a name guests and staff will recognize. Revanta creates its QR code automatically.</p>
    <form id="new-qr-form" className="grid gap-4" onSubmit={e => {
      e.preventDefault()
      if (rangeMode) {
        if (parsed.error) { setError(parsed.error); return }
        if (!fresh.length) { setError('These rooms already exist.'); return }
        const list = fresh.map(make)
        const skipped = parsed.names.length - fresh.length
        prompt({ title: list.length === 1 ? 'Create this spot?' : `Create ${list.length} spots?`, message: `${list.length} ${list.length === 1 ? 'room' : 'rooms'} will be added to ${zoneName} and receive a QR code each.${skipped ? ` ${skipped} already exist and will be skipped.` : ''}`, confirm: list.length === 1 ? 'Create spot' : 'Create spots', run: () => create(list) })
        return
      }
      const clean = name.trim().replace(/\s+/g, ' ')
      if (!clean) { setError(isRoom ? 'Enter a room name.' : 'Enter a spot name.'); return }
      if (existing.has(clean.toLowerCase())) { setError('A spot with this name already exists in this zone.'); return }
      prompt({ title: 'Create this spot?', message: `${clean} will be added to ${zoneName} and receive its own QR code.`, confirm: 'Create spot', run: () => create([make(clean)]) })
    }}>
      <div className={label}>Zone<Select name="New spot zone" value={zone} options={zones.map(item => [item.id, item.name] as [string, string])} onChange={v => { setZone(v); setMode(v === 'Room' || zones.find(item => item.id === v)?.name === 'Room' ? 'range' : 'single'); setError('') }} /></div>
      {isRoom && <div className={label}>
        <span>Add rooms</span>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-page/60 p-1 ring-1 ring-inset ring-line/60" role="group" aria-label="Room entry mode">
          {([['range', 'Room range'], ['single', 'One room']] as const).map(([id, text]) => <button key={id} type="button" aria-pressed={mode === id} onClick={() => { setMode(id); setError('') }} className={`min-h-9 rounded-md text-xs font-medium transition-colors ${mode === id ? 'bg-card text-fg shadow-xs ring-1 ring-inset ring-line' : 'text-muted hover:text-fg'}`}>{text}</button>)}
        </div>
      </div>}
      {rangeMode
        ? <label className={label}>Room numbers<input className={field} placeholder="e.g. 101-110, 201, 205" required value={range} onChange={e => { setRange(e.target.value); setError('') }} /><span className="text-[11px] font-normal text-muted">Use single rooms or ranges, separated by commas.</span>{range.trim() && !parsed.error && <span className="text-[11px] font-normal text-muted">{fresh.length ? `${fresh.length} new ${fresh.length === 1 ? 'room' : 'rooms'} ready to add${parsed.names.length > fresh.length ? ` · ${parsed.names.length - fresh.length} already exist` : ''}.` : 'All of these rooms already exist.'}</span>}</label>
        : <label className={label}>{isRoom ? 'Room name' : 'Spot name'}<input className={field} placeholder={isRoom ? 'e.g. Room 204' : 'e.g. Pool Bar'} maxLength={70} required value={name} onChange={e => { setName(e.target.value); setError('') }} /></label>}
      {error && <p role="alert" className="text-urgent">{error}</p>}
    </form>
  </Panel>
}

function SpotDrawer({ spot, zoneName, reviewCount, formState, close, toggle, downloadPDF, prompt, notify, readOnly, openQuestions }: { spot: Spot; zoneName: string; reviewCount: number; formState: string; close: () => void; toggle: () => void; downloadPDF: () => void; prompt: Prompt; notify: (text: string) => void; readOnly: boolean; openQuestions: () => void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1800); return () => clearTimeout(timer) }, [copied])
  return <Panel title={spotName(spot)} eyebrow="Spots & QR" icon="qr" close={close} footer={!readOnly && <Button onClick={() => spot.active ? prompt({ title: 'Deactivate this spot?', message: 'Guests who scan its QR code will see a closed message. Existing reviews will be kept.', confirm: 'Deactivate', run: toggle }) : toggle()}>{spot.active ? 'Deactivate' : 'Activate'}</Button>}>
    <div className="flex items-center justify-between gap-2 rounded-xl border border-line p-3">
      <div><p className="text-muted">{zoneName} · {formState === 'Zone + own' ? 'Zone + own questions' : 'Zone questions'}</p><p className="mt-1 text-xs text-muted">{spot.active ? 'Guests can scan and send feedback.' : 'Link closed. Guests see a closed message.'}</p><button type="button" onClick={openQuestions} className="min-h-11 rounded-lg text-left font-semibold text-accent hover:underline">Open Questions</button></div>
      <Badge tone={spot.active ? 'good' : 'neutral'}>{spot.active ? 'Active' : 'Inactive'}</Badge>
    </div>
    <p className="hidden text-muted phone:block">{spot.scans} scans · {reviewCount} reviews</p>
    <div className="grid place-items-center rounded-xl border border-line bg-page p-5"><QRPreview spot={spot} large /></div>
    <div><h3 className="font-semibold">Review link</h3><div className="mt-2 flex min-w-0 items-center gap-2 rounded-xl border border-line bg-page p-1.5 pl-3">
      <a href={qrLink(spot.publicToken ?? spot.id)} className="min-w-0 flex-1 truncate text-muted underline underline-offset-4" title={qrLink(spot.publicToken ?? spot.id)}>Open review link</a>
      <span className="relative shrink-0"><Button icon={copied ? 'check' : 'copy'} title={copied ? 'Copied' : 'Copy review link'} onClick={async () => { try { await navigator.clipboard.writeText(qrLink(spot.publicToken ?? spot.id)); setCopied(true) } catch { notify('Couldn’t copy the link. Use the link’s context menu to copy it.') } }} />{copied && <span role="status" className="absolute right-0 bottom-full mb-2 rounded-md border border-line bg-pop px-2 py-1 shadow-lg">Copied</span>}</span>
    </div></div>
    <div className="flex flex-wrap gap-2"><a href={qrLink(spot.publicToken ?? spot.id)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 font-medium hover:bg-hover">Open link<Icon name="right" /></a><Button icon="download" onClick={() => prompt({ title: 'Download QR code', message: `${spotName(spot)} · PNG`, confirm: 'Download PNG', run: async () => download(await (await fetch(await qrPNG(spot, 960))).blob(), `revanta-${spot.id}.png`) })}>PNG</Button><Button icon="download" onClick={downloadPDF}>PDF</Button></div>
  </Panel>
}
