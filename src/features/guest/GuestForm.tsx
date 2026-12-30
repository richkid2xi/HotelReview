import { useEffect, useRef, useState } from "react"
import type { Question } from '../../../shared/models'
import { Icon } from '@/ui/Icon'
import { getFriendlyErrorMessage } from '@/lib/errors'

const ratingWords: Record<number, string> = { 1: 'Very poor', 2: 'Poor', 3: 'Okay', 4: 'Good', 5: 'Great' }

export type GuestEntry = { rating: number; values: Record<string, string>; comment: string; contact: string; name?: string; anonymous?: boolean }
export type GuestSubmitResult = string | { ref: string } | void

const inputClass = 'w-full min-h-11 rounded-xl border border-line bg-page/60 px-3.5 text-[14px] text-fg placeholder:text-muted/70 hover:border-chart/50 focus:border-accent phone:text-base'
const primaryButton = 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-5 text-[15px] font-semibold text-accent-ink shadow-sm transition-all duration-150 hover:brightness-95 active:scale-[.99] disabled:cursor-not-allowed disabled:opacity-60'
const secondaryButton = 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-line bg-card px-5 text-[14px] font-semibold text-fg transition-all duration-150 hover:bg-hover active:scale-[.99]'

function formatMs(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h ? `${h}h ` : ''}${m ? `${m}m ` : ''}${s}s`
}

export function GuestForm({ hotel, logo, spotName, zone, questions, submit, preview, closed, cooldown, onSystemFeedback }: {
  hotel: string; logo?: string; spotName: string; zone: string; questions: Question[];
  submit?: (entry: GuestEntry) => GuestSubmitResult | Promise<GuestSubmitResult>; preview?: boolean; closed?: boolean;
  cooldown?: { remainingMs: number; submittedAt: number } | null;
  onSystemFeedback?: (rating: number, comment: string) => Promise<void>;
}) {
  hotel = hotel.trim() || 'Unnamed hotel'
  const place = zone === 'General' ? 'the hotel' : `the ${zone.toLowerCase()}`
  const ratingPrompt = `How was your experience in ${place}?`

  const [sent, setSent] = useState(false)
  const [ref, setRef] = useState('')
  const [copied, setCopied] = useState(false)
  const [failedLogo, setFailedLogo] = useState('')
  const [rating, setRating] = useState(0)
  const [values, setValues] = useState<Record<string, string>>({})
  const [comment, setComment] = useState('')
  const [contact, setContact] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [anonymous, setAnonymous] = useState(true)
  const [missing, setMissing] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [current, setCurrent] = useState(0)
  const formRef = useRef<HTMLFormElement>(null)
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Cooldown timer
  const [remaining, setRemaining] = useState(cooldown?.remainingMs ?? 0)
  useEffect(() => {
    if (!cooldown) return
    const start = Date.now()
    const initial = cooldown.remainingMs
    const tick = () => {
      const next = initial - (Date.now() - start)
      setRemaining(Math.max(0, next))
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [cooldown])

  // System feedback state
  const [systemRating, setSystemRating] = useState(0)
  const [systemComment, setSystemComment] = useState('')
  const [systemSent, setSystemSent] = useState(false)
  const [systemSending, setSystemSending] = useState(false)

  const initials = hotel.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()
  const visible = questions.filter(q => q.show === 'Always' || (rating >= 1 && rating <= 3 && q.show === 'Low') || (rating >= 4 && q.show === 'High'))
  const totalSteps = rating > 0 ? 1 + visible.length + 1 : 1
  const answerOf = (id: string) => (values[id] ?? '').trim()
  const setAnswer = (id: string, value: string) => { setValues(all => ({ ...all, [id]: value })); setMissing('') }
  const toggleOption = (q: Question, option: string) => {
    const picked = answerOf(q.id).split(', ').filter(Boolean)
    const next = picked.includes(option) ? picked.filter(item => item !== option) : [...picked, option]
    setAnswer(q.id, next.join(', '))
  }

  useEffect(() => {
    if (current > totalSteps - 1) setCurrent(Math.max(0, totalSteps - 1))
  }, [totalSteps, current])

  useEffect(() => () => { if (autoTimer.current) clearTimeout(autoTimer.current) }, [])

  const chooseRating = (value: number) => {
    setRating(value); setMissing(''); setError('')
    if (autoTimer.current) clearTimeout(autoTimer.current)
    autoTimer.current = setTimeout(() => { setCurrent(1) }, 400)
  }

  const currentQuestion = current >= 1 && current <= visible.length ? visible[current - 1] : undefined
  const progress = Math.round(((current + 1) / totalSteps) * 100)

  const goBack = () => {
    if (current <= 0) return
    if (autoTimer.current) clearTimeout(autoTimer.current)
    setCurrent(c => Math.max(0, c - 1))
    setMissing('')
  }

  const advance = () => {
    if (autoTimer.current) clearTimeout(autoTimer.current)
    if (current === 0) {
      if (!rating) { setMissing('rating'); return }
      setCurrent(1)
      return
    }
    if (currentQuestion) {
      if (currentQuestion.required && !answerOf(currentQuestion.id)) { setMissing(currentQuestion.id); return }
      setCurrent(c => Math.min(c + 1, totalSteps - 1))
      return
    }
  }

  const skipQuestion = () => {
    if (autoTimer.current) clearTimeout(autoTimer.current)
    setMissing('')
    setCurrent(c => Math.min(c + 1, totalSteps - 1))
  }

  const submitForm = async () => {
    if (!rating) { setCurrent(0); setMissing('rating'); return }
    const invalid = visible.find(q => q.required && !answerOf(q.id))
    if (invalid) {
      const idx = visible.indexOf(invalid) + 1
      setCurrent(idx)
      setMissing(invalid.id)
      return
    }
    const entry: GuestEntry = {
      rating, comment: comment.trim(), contact: (anonymous ? '' : (email.trim() || phone.trim() || contact.trim())),
      name: anonymous ? '' : name.trim(),
      anonymous,
      values: Object.fromEntries(visible.map(q => [q.id, answerOf(q.id)]).filter(([, value]) => value)),
    }
    if (preview) { setSent(true); return }
    setSending(true)
    try {
      const result = await submit?.(entry)
      if (typeof result === 'string') { setError(result); return }
      if (result && typeof result === 'object' && 'ref' in result) setRef(result.ref)
      setSent(true)
    } catch (e) { setError(getFriendlyErrorMessage(e)) }
    finally { setSending(false) }
  }

  const header = <div className="flex items-center gap-3.5 border-b border-line/60 bg-gradient-to-br from-accent-soft/70 via-card to-card px-5 py-5 sm:px-7 sm:py-6">
    {logo ? <img src={logo} alt="" onError={() => setFailedLogo(logo)} className={`size-12 shrink-0 rounded-2xl border border-line/60 bg-card object-contain p-1 shadow-sm ${failedLogo === logo ? 'hidden' : ''}`} /> : null}
    {(!logo || failedLogo === logo) && <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-base font-bold tracking-tight text-accent-ink shadow-sm">{initials}</span>}
    <div className="min-w-0 flex-1">
      <p className="text-[10.5px] font-semibold tracking-[.14em] text-muted uppercase">{preview ? 'Preview · Guest feedback' : 'Guest feedback'}</p>
      <h1 className="mt-0.5 wrap-anywhere text-[17px] leading-tight font-semibold tracking-tight sm:text-xl">{hotel}</h1>
      <p className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full bg-page/80 px-2.5 py-1 text-xs font-medium text-muted ring-1 ring-line/70 ring-inset">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent" />
        <span className="truncate">{zone === 'General' ? spotName : `${zone} · ${spotName}`}</span>
      </p>
    </div>
  </div>

  // Cooldown screen
  if (cooldown && remaining > 0) {
    return <section className="overflow-hidden rounded-[26px] border border-line/70 bg-card shadow-[0_24px_60px_-32px_rgba(23,28,18,0.35)]">
      {header}
      <div className="grid gap-5 px-5 py-8 text-center sm:px-7 sm:py-10">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-accent-soft text-accent ring-8 ring-accent-soft/40">
          <Icon name="history" size={30} />
        </span>
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Whoa, slow down!</h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted">
            You already shared feedback here. Give us a moment to act on it. You can send another review in <strong className="text-fg">{formatMs(remaining)}</strong>.
          </p>
        </div>
        <div className="rounded-2xl border border-dashed border-line bg-page/60 px-4 py-5 text-left">
          <p className="text-[11px] font-semibold tracking-[.12em] text-muted uppercase">While you wait</p>
          <p className="mt-2 text-sm text-fg">Revanta helps hotels turn guest feedback into action. No logins. No hassle. Just scan and share.</p>
          <a href="https://revanta.example" className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline">Learn about Revanta <Icon name="right" size={14} /></a>
        </div>
        <p className="text-[11.5px] text-muted">Trying to trick the system? Nice try. We appreciate the enthusiasm though.</p>
      </div>
    </section>
  }

  if (closed) {
    return <section className="overflow-hidden rounded-[26px] border border-line/70 bg-card shadow-[0_24px_60px_-32px_rgba(23,28,18,0.35)]">
      {header}
      <div className="grid gap-3 px-5 py-10 text-center sm:px-7 sm:py-12" role="status">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-hover text-muted"><Icon name="qr" size={28} /></span>
        <div>
          <h2 className="text-lg font-semibold tracking-tight">This feedback link is closed</h2>
          <p className="mx-auto mt-1.5 max-w-xs text-sm text-muted">Please scan the QR code at the location again or ask our team for help.</p>
        </div>
      </div>
    </section>
  }

  if (sent) {
    return <section className="overflow-hidden rounded-[26px] border border-line/70 bg-card shadow-[0_24px_60px_-32px_rgba(23,28,18,0.35)]">
      {header}
      <div className="grid gap-5 px-5 py-8 text-center sm:px-7 sm:py-10" role="status">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-good/12 text-good ring-8 ring-good/6"><Icon name="check" size={30} /></span>
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{preview ? 'Preview submitted' : 'Thank you for your feedback'}</h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted">{preview ? 'No review was saved.' : 'Your feedback goes straight to the hotel team. They will read it and act on it.'}</p>
        </div>
        {!preview && ref && <div className="rounded-2xl border border-dashed border-line bg-page/60 px-4 py-5">
          <p className="text-[11px] font-semibold tracking-[.12em] text-muted uppercase">Your reference code</p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-[.12em] select-all">{ref}</p>
          <p className="mt-2 text-xs text-muted">Save this code. Use it to check if your review is New, Read or Resolved.</p>
        </div>}
        {!preview && ref && <div className="grid gap-2.5 sm:grid-cols-2">
          <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(ref); setCopied(true) } catch { setCopied(false) } }} className={secondaryButton}>
            <Icon name={copied ? 'check' : 'copy'} size={16} />{copied ? 'Copied' : 'Copy code'}
          </button>
          <a href={`/status/${encodeURIComponent(ref)}`} className={primaryButton}>Check review status<Icon name="right" size={16} /></a>
        </div>}

        {/* Revanta system rating */}
        {!preview && !systemSent && <div className="rounded-2xl border border-line bg-page/60 px-4 py-5 text-left">
          <p className="text-[11px] font-semibold tracking-[.12em] text-muted uppercase">Quick question</p>
          <p className="mt-1.5 text-sm font-medium text-fg">How was your experience using Revanta to share feedback?</p>
          <div className="mt-3 flex gap-1.5">
            {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" onClick={() => setSystemRating(n)} className={`grid size-10 place-items-center rounded-xl transition-all ${systemRating >= n ? 'text-[#d99a2b]' : 'text-muted/40 hover:text-muted'}`}><Icon name="star" size={22} filled={systemRating >= n} /></button>)}
          </div>
          {systemRating > 0 && <div className="mt-3 grid gap-2">
            <textarea value={systemComment} onChange={e => setSystemComment(e.target.value)} placeholder="Anything else? (optional)" className={`${inputClass} min-h-16 resize-y py-2`} />
            <button type="button" disabled={systemSending} onClick={async () => {
              setSystemSending(true)
              try {
                await onSystemFeedback?.(systemRating, systemComment.trim())
                setSystemSent(true)
              } catch { setSystemSent(true) }
              finally { setSystemSending(false) }
            }} className={secondaryButton}>{systemSending ? 'Sending…' : 'Send rating'}</button>
          </div>}
        </div>}
        {systemSent && <p className="text-[11.5px] text-good">Thanks for rating Revanta.</p>}

        {!preview && <p className="text-[11.5px] text-muted">No login is needed. Internal staff notes stay private.</p>}
        {preview && <div><button type="button" onClick={() => { setSent(false); setRating(0); setValues({}); setComment(''); setContact(''); setName(''); setPhone(''); setEmail(''); setMissing(''); setCurrent(0) }} className={`${secondaryButton} w-auto px-6`}>Reset preview</button></div>}
      </div>
      <p className="px-5 pb-5 text-center text-[11.5px] tracking-wide text-muted/80 sm:px-7">Powered by Revanta</p>
    </section>
  }

  const singleSelect = (q: Question) => q.type === 'Stars' || q.type === 'Yes / no' || q.type === 'Single choice'
  const isAutoType = (q: Question) => q.type === 'Stars' || q.type === 'Yes / no' || q.type === 'Single choice'

  return <section className="overflow-hidden rounded-[26px] border border-line/70 bg-card shadow-[0_24px_60px_-32px_rgba(23,28,18,0.35)]">
    {header}

    <div className="px-5 pt-4 sm:px-7">
      <div className="mb-3 flex items-center gap-3">
        {current > 0 ? <button type="button" onClick={goBack} aria-label="Back" className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-page/60 text-muted transition hover:text-fg">
          <Icon name="left" size={16} />
        </button> : <span className="size-9 shrink-0" />}
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-hover">
          <div className="h-full rounded-full bg-accent transition-all duration-300" style={{ width: `${Math.max(8, progress)}%` }} />
        </div>
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted">{current + 1}/{totalSteps}</span>
      </div>
    </div>

    <div className="px-5 pb-6 sm:px-7 sm:pb-7">
      <div key={current} className="animate-fade flex min-h-[52vh] flex-col items-center justify-center gap-6 text-center">
        {current === 0 && <>
          <div>
            <p aria-hidden="true" className="text-[17px] leading-snug font-semibold tracking-tight sm:text-lg">{ratingPrompt}</p>
            <p className="mt-1 text-[13px] text-muted">Tap a star to rate your experience</p>
          </div>
          <div className="mx-auto flex w-full max-w-[320px] items-center justify-center gap-1.5 sm:gap-2">
            {[1, 2, 3, 4, 5].map(value => {
              const filled = value <= rating
              return <button key={value} type="button" aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`} aria-pressed={rating === value} onClick={() => chooseRating(value)} className={`grid aspect-square w-full max-w-14 place-items-center rounded-2xl transition-all duration-150 active:scale-90 ${filled ? 'text-[#d99a2b] hover:bg-[#d99a2b]/10' : 'text-muted/40 hover:bg-hover hover:text-muted'}`}><Icon name="star" size={30} filled={filled} /></button>
            })}
          </div>
          <p aria-live="polite" className={`min-h-6 text-sm font-semibold ${rating ? 'text-fg' : 'text-transparent'}`}>{rating ? ratingWords[rating] : 'No rating'}</p>
          {missing === 'rating' && <p className="text-[13px] font-medium text-urgent" role="alert">Choose a star rating to continue.</p>}
          {rating === 0 && <p className="text-[12.5px] text-muted">It takes less than a minute.</p>}
        </>}

        {currentQuestion && (() => {
          const q = currentQuestion
          const value = answerOf(q.id)
          const title = <>{q.text || 'Question'}{q.required && <span className="ml-0.5 text-urgent" aria-hidden="true">*</span>}</>
          const questionLabel = 'text-[15px] leading-snug font-medium sm:text-base'
          const advanceOnSelect = (option: string, nextValue: string) => {
            if (nextValue) {
              if (autoTimer.current) clearTimeout(autoTimer.current)
              autoTimer.current = setTimeout(() => { setCurrent(c => Math.min(c + 1, totalSteps - 1)); setMissing('') }, 400)
            }
          }
          if (q.type === 'Short text') return <div className="grid w-full max-w-md gap-3">
            <p className={questionLabel}>{title}</p>
            <textarea className={`${inputClass} min-h-28 resize-y py-3 text-left`} placeholder="Type your answer…" value={values[q.id] ?? ''} onChange={e => setAnswer(q.id, e.target.value)} />
            {missing === q.id && <span className="text-[13px] font-medium text-urgent" role="alert">This question needs an answer.</span>}
            <div className="grid gap-2">
              <button type="button" onClick={advance} className={primaryButton}>Continue</button>
              {!q.required && <button type="button" onClick={skipQuestion} className={secondaryButton}>Skip</button>}
            </div>
          </div>
          if (q.type === 'Stars') return <div className="grid w-full max-w-md gap-3">
            <p className={questionLabel}>{title}</p>
            <div className="flex w-full max-w-[250px] mx-auto gap-1.5">
              {[1, 2, 3, 4, 5].map(n => {
                const on = value === String(n)
                return <button key={n} type="button" aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} aria-pressed={on} onClick={() => {
                  const next = value === String(n) ? '' : String(n)
                  setAnswer(q.id, next)
                  if (next) advanceOnSelect(next, next)
                }} className={`grid aspect-square w-full max-w-11 place-items-center rounded-xl transition-all duration-150 active:scale-90 ${Number(value) >= n ? 'text-[#d99a2b] hover:bg-[#d99a2b]/10' : 'text-muted/40 hover:bg-hover hover:text-muted'}`}><Icon name="star" size={22} filled={Number(value) >= n} /></button>
              })}
              {value && <span className="ml-1 self-center text-xs font-medium text-muted">{ratingWords[Number(value)]}</span>}
            </div>
            {missing === q.id && <p className="text-[13px] font-medium text-urgent" role="alert">This question needs an answer.</p>}
          </div>
          const choices = q.type === 'Yes / no' ? ['Yes', 'No'] : q.options.filter(option => option.trim())
          const multiple = q.type === 'Multiple choice'
          const yesNo = q.type === 'Yes / no'
          return <div className="grid w-full max-w-md gap-3">
            <p className={questionLabel}>{title}{multiple && <span className="ml-2 text-xs font-normal text-muted">Choose all that apply</span>}</p>
            <div className={`gap-2 ${yesNo ? 'grid grid-cols-2' : 'flex flex-wrap justify-center'}`}>
              {choices.map(option => {
                const on = multiple ? value.split(', ').filter(Boolean).includes(option) : value === option
                return <button key={option} type="button" aria-pressed={on} onClick={() => {
                  if (multiple) { toggleOption(q, option); return }
                  const next = on ? '' : option
                  setAnswer(q.id, next)
                  if (next && isAutoType(q)) advanceOnSelect(next, next)
                }} className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-4 text-[13.5px] font-medium transition-all duration-150 active:scale-[.98] ${on ? 'border-accent bg-accent text-accent-ink shadow-sm' : 'border-line bg-page/50 text-fg hover:border-chart/50 hover:bg-hover'}`}>{on && <Icon name="check" size={14} />}{option}</button>
              })}
            </div>
            {missing === q.id && <p className="text-[13px] font-medium text-urgent" role="alert">{multiple ? 'Choose an answer for this question.' : 'Choose an answer for this question.'}</p>}
            {multiple && <div className="grid gap-2">
              <button type="button" onClick={advance} className={primaryButton}>Continue</button>
              {!q.required && <button type="button" onClick={skipQuestion} className={secondaryButton}>Skip</button>}
            </div>}
            {!multiple && !q.required && value === '' && <button type="button" onClick={skipQuestion} className={secondaryButton}>Skip</button>}
          </div>
        })()}

        {current === totalSteps - 1 && rating > 0 && <>
          <div className="w-full max-w-md grid gap-4 text-left">
            <div className="text-center">
              <p className="text-[16px] font-semibold tracking-tight">Almost done</p>
              <p className="mt-1 text-[13px] text-muted">Add an optional comment and choose how to share.</p>
            </div>
            <label className="flex items-center justify-between gap-3 rounded-xl border border-line bg-page/50 px-4 py-3">
              <span>
                <span className="block text-[14px] font-medium">Submit anonymously</span>
                <span className="block text-xs text-muted">Turn off to share contact details.</span>
              </span>
              <button type="button" role="switch" aria-checked={anonymous} onClick={() => setAnonymous(v => !v)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${anonymous ? 'bg-accent' : 'bg-hover'}`}>
                <span className={`inline-block size-5 transform rounded-full bg-white shadow transition ${anonymous ? 'translate-x-5' : 'translate-x-0.5'}`} />
              </button>
            </label>

            {!anonymous && <div className="grid gap-3">
              <label className="grid min-w-0 gap-2">
                <span className="text-[14px] leading-snug font-medium sm:text-[15px]">Name <span className="text-urgent">*</span></span>
                <input value={name} onChange={e => setName(e.target.value)} className={inputClass} placeholder="Your name" />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid min-w-0 gap-2">
                  <span className="text-[14px] leading-snug font-medium sm:text-[15px]">Phone</span>
                  <input value={phone} onChange={e => setPhone(e.target.value)} className={inputClass} placeholder="+233..." />
                </label>
                <label className="grid min-w-0 gap-2">
                  <span className="text-[14px] leading-snug font-medium sm:text-[15px]">Email</span>
                  <input value={email} onChange={e => setEmail(e.target.value)} className={inputClass} placeholder="you@example.com" />
                </label>
              </div>
              <p className="text-xs text-muted">We use this only to follow up on your feedback.</p>
            </div>}

            <label className="grid min-w-0 gap-2">
              <span className="text-[14px] leading-snug font-medium sm:text-[15px]">Add a comment <span className="font-normal text-muted">(optional)</span></span>
              <textarea value={comment} onChange={e => setComment(e.target.value)} className={`${inputClass} min-h-24 resize-y py-3`} placeholder="Tell us what stood out or what we can improve…" />
            </label>

            {error && <p role="alert" className="rounded-xl border border-urgent/30 bg-urgent/8 px-3.5 py-3 text-[13px] font-medium text-urgent">{error}</p>}
            <button type="submit" disabled={sending} onClick={() => void submitForm()} className={primaryButton}>
              {sending ? <><span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />Sending…</> : preview ? 'Preview submit' : 'Send feedback'}
            </button>
            <p className="flex items-center justify-center gap-1.5 text-center text-[11.5px] text-muted"><Icon name="shield" size={13} />Your feedback is private and shared only with the hotel team.</p>
          </div>
        </>}
      </div>
    </div>
  </section>
}