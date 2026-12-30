import { useCallback, useEffect, useState } from 'react'
import type { GuestEntry, GuestSubmitResult } from './GuestForm'
import { GuestForm } from './GuestForm'
import { StatusLookup } from './StatusLookup'
import GuestShell from './GuestShell'
import { guestCard } from '@/ui/tokens'
import { api, ApiError } from '@/data/api'
import { getFriendlyErrorMessage as errText } from '@/lib/errors'

const getRoute = () => {
  const path = window.location.pathname.replace(/^\/+/, '')
  return path.startsWith('guest/') || path.startsWith('review/') || path.startsWith('status') ? path : ''
}

export default function LiveGuestRoute() {
  const [route, setRoute] = useState(getRoute)
  useEffect(() => { const changed = () => setRoute(getRoute()); window.addEventListener('popstate', changed); return () => window.removeEventListener('popstate', changed) }, [])
  const guestMatch = route.startsWith('guest/') ? route.slice(6) : route.startsWith('review/') ? route.slice(7) : ''
  const statusRef = route.startsWith('status/') ? decodeURIComponent(route.slice(7)) : ''
  const [guestView, setGuestView] = useState<{ token: string; hotel: string; logo: string; spotName: string; zone: string; questions: any[]; closed: boolean; cooldown?: { remainingMs: number; submittedAt: number } | null } | null>(null)
  const [guestError, setGuestError] = useState('')

  useEffect(() => {
    if (!guestMatch) { setGuestView(null); setGuestError(''); return }
    const controller = new AbortController()
    const token = decodeURIComponent(guestMatch)
    api.guest(token).then(result => {
      if (controller.signal.aborted) return
      setGuestView({ token, hotel: result.hotel.name, logo: result.hotel.logo, spotName: result.spot.name, zone: result.spot.zone, questions: result.questions, closed: result.closed, cooldown: result.cooldown ?? null })
    }).catch((error: unknown) => { if (!controller.signal.aborted) setGuestError(errText(error)) })
    return () => controller.abort()
  }, [guestMatch])

  if (route.startsWith('status')) {
    return <GuestShell>
      <div className={guestCard}><StatusLookup key={statusRef} hotel="Revanta" initialRef={statusRef} lookup={async ref => { try { return await api.status(ref) } catch (error) { if (error instanceof ApiError && error.status === 404) return undefined; throw error } }} /></div>
    </GuestShell>
  }

  return <GuestShell>
    {guestView ? <GuestForm key={guestView.token} hotel={guestView.hotel} logo={guestView.logo} spotName={guestView.spotName} zone={guestView.zone} questions={guestView.closed ? [] : guestView.questions} closed={guestView.closed} cooldown={guestView.cooldown} onSystemFeedback={async (rating, comment) => { try { await api.systemFeedback(guestView.token, { rating, comment }) } catch { /* ignore */ } }} submit={guestView.closed ? undefined : async (entry: GuestEntry): Promise<GuestSubmitResult> => {
      try { const result = await api.guestSubmit(guestView.token, entry); return { ref: result.reference } }
      catch (error) { return errText(error) }
    }} /> : guestError ? <div className={`${guestCard} p-6`}><p className="text-urgent">{guestError}</p></div> : <div className={`${guestCard} p-8 text-center text-muted`} role="status">Loading review form…</div>}
  </GuestShell>
}