import { useEffect, useState } from "react"
import { reviewStatuses } from '../../../shared/models'
import type { ReviewStatus } from '../../../shared/models'

export type PublicReview = { ref: string; status: ReviewStatus; createdAt?: number; readAt?: number; resolvedAt?: number; resolutionNote?: string }
import { Icon } from '@/ui/Icon'

const when = (at?: number) => at ? new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(at) : undefined

const inputClass = 'w-full min-h-11 rounded-xl border border-line bg-page/60 px-3.5 font-mono text-[15px] tracking-wider text-fg placeholder:font-sans placeholder:tracking-normal placeholder:text-muted/70 hover:border-chart/50 focus:border-accent phone:text-base'

export function StatusLookup({ hotel, lookup, initialRef = '' }: {
  hotel: string; lookup: (ref: string) => PublicReview | undefined | Promise<PublicReview | undefined>; initialRef?: string;
}) {
  const [query, setQuery] = useState(initialRef)
  const [result, setResult] = useState<PublicReview | undefined>()
  const [searched, setSearched] = useState(false)
  const [busy, setBusy] = useState(Boolean(initialRef))
  const [error, setError] = useState('')
  hotel = hotel.trim() || 'Revanta'
  const check = async (value?: string) => {
    const clean = (value ?? query).trim()
    if (!clean) { setError('Enter your reference code.'); setResult(undefined); setSearched(false); return }
    setBusy(true)
    try {
      const found = await lookup(clean)
      setResult(found)
      setSearched(true)
      setError(found ? '' : 'We could not find a review with this code. Check the code and try again.')
    } catch (error) { setResult(undefined); setSearched(true); setError(error instanceof Error ? error.message : 'We could not check this code. Try again.') }
    finally { setBusy(false) }
  }
  useEffect(() => { if (initialRef) void check(initialRef) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [])
  const reached = (status: PublicReview['status'], step: string) => {
    const order = reviewStatuses.indexOf(status)
    return reviewStatuses.indexOf(step as typeof reviewStatuses[number]) <= order
  }
  return <>
    <div className="flex items-center gap-3.5 border-b border-line/60 bg-gradient-to-br from-accent-soft/70 via-card to-card px-5 py-5 sm:px-7 sm:py-6">
      <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm"><Icon name="reviews" size={21} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-[10.5px] font-semibold tracking-[.14em] text-muted uppercase">Review status</p>
        <h1 className="mt-0.5 wrap-anywhere text-[17px] leading-tight font-semibold tracking-tight sm:text-xl">{hotel}</h1>
      </div>
    </div>
    <div className="grid gap-5 px-5 py-6 sm:px-7 sm:py-7">
      <label className="grid min-w-0 gap-2">
        <span className="text-[14px] leading-snug font-medium sm:text-[15px]">Reference code</span>
        <input value={query} onChange={e => { setQuery(e.target.value.toUpperCase()); setError('') }} placeholder="e.g. RV-7KQ2-M9XD" autoCapitalize="characters" autoComplete="off" spellCheck={false} className={inputClass} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void check() } }} />
        <span className="text-xs font-normal text-muted">This is the code shown after you sent your review.</span>
      </label>
      <button type="button" onClick={() => void check()} disabled={busy} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 text-[15px] font-semibold text-accent-ink shadow-sm transition-all duration-150 hover:brightness-95 active:scale-[.99] disabled:cursor-not-allowed disabled:opacity-60">
        {busy ? <><span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />Checking…</> : 'Check status'}
      </button>
      {error && <p role="alert" className="rounded-xl border border-urgent/30 bg-urgent/8 px-3.5 py-3 text-center text-[13px] font-medium text-urgent">{error}</p>}

      {result && <section aria-label="Review status" className="grid animate-fade gap-4 rounded-2xl border border-line/70 bg-page/60 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-sm font-semibold tracking-wider">{result.ref}</span>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${result.status === 'Resolved' ? 'bg-good/12 text-good' : result.status === 'Read' ? 'bg-accent-soft text-accent' : 'bg-urgent/12 text-urgent'}`}><span className="size-1.5 rounded-full bg-current" />{result.status}</span>
        </div>
        <ol className="grid grid-cols-3 gap-1.5" aria-label="Review progress">
          {reviewStatuses.map(step => <li key={step} className={`rounded-xl border px-2 py-2.5 text-center text-xs font-medium ${reached(result.status, step) ? 'border-accent/40 bg-accent-soft text-accent' : 'border-line bg-card text-muted'}`}>{step}</li>)}
        </ol>
        <dl className="grid gap-2 text-xs">
          <div className="flex justify-between gap-3"><dt className="text-muted">Sent</dt><dd>{when(result.createdAt) ?? '—'}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Read by the team</dt><dd>{when(result.readAt) ?? 'Not yet'}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Resolved</dt><dd>{when(result.resolvedAt) ?? 'Not yet'}</dd></div>
        </dl>
        {result.resolutionNote && <div className="rounded-xl bg-good/8 px-3 py-2.5 text-[13px] text-good"><span className="font-medium">Note from the hotel: </span>{result.resolutionNote}</div>}
        <p className="border-t border-line pt-3 text-[11px] text-muted">The team marks your review Read when they see it. They mark it Resolved after they act on it. Internal notes stay private.</p>
      </section>}
      {searched && !result && !error && null}
    </div>
  </>
}
