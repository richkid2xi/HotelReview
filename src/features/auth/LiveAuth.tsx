import { useState } from 'react'
import type { ReactNode } from 'react'
import { areas } from '../../../shared/models'
import type { Cycle, Member, Plan, TrialInput } from '../../../shared/models'
import { Button, Checkbox, field, label, Select } from '@/ui/workspace'
import { emailSchema } from '../../../shared/validation'
import { AccessShell } from './Auth'
import { currentPolicyVersion } from './policy-constants'
import { PolicyNotices } from './Policy'
import { PolicyDialog } from './Policy'
import { api, ApiError, setToken } from '@/data/api'
import type { AdminProfile } from '@/data/api'
import { getFriendlyErrorMessage } from '@/lib/errors'

const link = 'inline-flex min-h-11 items-center rounded-md text-left font-semibold text-accent hover:underline underline-offset-4'
const issue = 'rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent'
const workEmailExample = 'you@hotel.example'
const minPassword = 12
const planNames: Plan[] = ['Starter', 'Growth', 'Pro']
const planSpots: Record<Plan, number> = { Starter: 15, Growth: 50, Pro: 150 }
const planPrice: Record<Plan, number> = { Starter: 250, Growth: 550, Pro: 1200 }

function Password({ name = 'password', title = 'Password', current, placeholder = current ? 'Enter your password' : 'At least 12 characters', value, onChange }: { name?: string; title?: string; current?: boolean; placeholder?: string; value?: string; onChange?: (value: string) => void }) {
  const [show, setShow] = useState(false)
  const id = `live-access-${name}`
  return <div className={label}><label htmlFor={id}>{title}</label><div className="relative"><input id={id} name={name} required type={show ? 'text' : 'password'} placeholder={placeholder} autoComplete={current ? 'current-password' : 'new-password'} className={`${field} w-full pr-20`} {...(value !== undefined ? { value, onChange: e => onChange?.(e.target.value) } : {})} /><button type="button" aria-controls={id} aria-pressed={show} onClick={() => setShow(v => !v)} className="absolute inset-y-0 right-0 min-w-16 rounded-r-lg px-2 font-semibold text-accent hover:bg-hover">{show ? 'Hide' : 'Show'}</button></div></div>
}

function message(error: unknown) {
  return getFriendlyErrorMessage(error)
}

export function LiveAccess({ light, toggleTheme, logo, onSignedIn, onAdminSignedIn }: {
  light: boolean; toggleTheme: () => void; logo: ReactNode;
  onSignedIn: (token: string, member: Member, requiresPasswordChange: boolean) => void
  onAdminSignedIn: (token: string, admin: AdminProfile) => void
}) {
  const [screen, setScreen] = useState<'login' | 'signup' | 'forgot' | 'sent'>('login')
  const [email, setEmail] = useState('')
  const [remember, setRemember] = useState(false)
  const [info, setInfo] = useState('')
  const shell = (children: ReactNode) => <AccessShell light={light} toggleTheme={toggleTheme} logo={logo}>{children}</AccessShell>
  if (screen === 'signup') return shell(<LiveSignup close={() => setScreen('login')} finish={async input => {
    const result = await api.trial(input)
    setToken(result.token)
    onSignedIn(result.token, result.member, false)
  }} />)
  if (screen === 'forgot') return shell(<div className="animate-[popover-in_220ms_ease-out]"><h1 className="mb-6 text-3xl font-semibold tracking-tight sm:text-4xl">Forgot password</h1>
    <form className="grid gap-4" onSubmit={async e => {
      e.preventDefault()
      try { const result = await api.forgotPassword(email); setInfo(result.message ?? 'If that email exists, a recovery link has been sent. Check your inbox.'); setScreen('sent') }
      catch (error) { setInfo(message(error)) }
    }}><label className={label}>Work email<input required type="email" autoComplete="username" className={field} placeholder={workEmailExample} value={email} onChange={e => setEmail(e.target.value)} /></label><Button primary type="submit">Send recovery email</Button></form>
    <button type="button" className={`${link} mt-3`} onClick={() => setScreen('login')}>Back to log in</button></div>)
  if (screen === 'sent') return shell(<div className="animate-[popover-in_220ms_ease-out]"><h1 className="mb-4 text-3xl font-semibold tracking-tight sm:text-4xl">Check your email</h1><p className="text-muted">{info}</p><button type="button" className={`${link} mt-4`} onClick={() => setScreen('login')}>Back to log in</button></div>)
  return shell(<div className="animate-[popover-in_220ms_ease-out] flex flex-1 flex-col">
    <div className="my-auto">
      <h1 className="mb-6 text-3xl font-semibold tracking-tight sm:text-4xl">Log in</h1>
      <form className="grid gap-4" onSubmit={async e => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const button = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
        if (button?.disabled) return
        if (button) button.disabled = true
        setInfo('')
        try {
          const result = await api.signIn(email.trim(), String(data.get('password') ?? ''))
          if (result.kind === 'admin') {
            if (remember) { try { localStorage.setItem('revanta.remember', email.trim()) } catch { /* Storage may be unavailable. */ } }
            setToken(result.token)
            onAdminSignedIn(result.token, result.admin)
            return
          }
          if (remember) { try { localStorage.setItem('revanta.remember', email.trim()) } catch { /* Storage may be unavailable. */ } }
          setToken(result.token)
          onSignedIn(result.token, result.member, result.requiresPasswordChange)
        } catch (error) { setInfo(message(error)) }
        finally { if (button) button.disabled = false }
      }}>
        <label className={label}>Work email<input required type="email" autoComplete="username" className={field} placeholder={workEmailExample} value={email} onChange={e => setEmail(e.target.value)} /></label>
        <Password current />
        <div className="flex flex-wrap items-center justify-between gap-x-3"><Checkbox checked={remember} onChange={setRemember}>Remember me</Checkbox><button type="button" className={link} onClick={() => { setInfo(''); setScreen('forgot') }}>Forgot password?</button></div>
        {info && <p role="alert" className={issue}>{info}</p>}
        <Button primary type="submit">Log in</Button>
      </form>
      <p className="mt-3 flex flex-wrap items-center gap-x-1.5 text-muted">New to Revanta? <button type="button" className={link} onClick={() => { setInfo(''); setScreen('signup') }}>Start free trial</button></p>
      <PolicyNotices />
    </div>
  </div>)
}

function LiveSignup({ finish, close }: { finish: (input: TrialInput & { password: string; type: string; city: string }) => Promise<void>; close: () => void }) {
  const steps = ['Create your account', 'Hotel details', 'Set up your spots', 'Choose a plan']
  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [hotel, setHotel] = useState('')
  const [type, setType] = useState('Hotel')
  const [city, setCity] = useState('')
  const [rooms, setRooms] = useState('10')
  const [pickedAreas, setPickedAreas] = useState<TrialInput['areas']>(['Lobby'])
  const [planPicked, setPlanPicked] = useState<Plan>('Growth')
  const [cycle, setCycle] = useState<Cycle>('Monthly')
  const [reviewPolicy, setReviewPolicy] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const count = Math.max(0, Number(rooms) || 0) + pickedAreas.length
  const plan = planSpots[planPicked] >= count ? planPicked : planNames.find(p => planSpots[p] >= count) ?? 'Pro'
  const areasList = areas
  const createAccount = async () => {
    setError(''); setBusy(true)
    try {
      if (name.trim().length < 2) throw new Error('Enter your full name.')
      const cleanEmail = emailSchema.parse(email.trim().toLowerCase())
      if (!/^0?\d{9}$/.test(phone.replace(/[\s-]/g, ''))) throw new Error('Enter a Ghanaian phone number after +233.')
      if (password.length < minPassword) throw new Error('Use at least 12 characters for the password.')
      if (!hotel.trim() || !city.trim()) throw new Error('Enter the hotel name and city.')
      if (count < 1) throw new Error('Add at least one room or area spot.')
      const member: Member = { id: '', name: name.trim(), email: cleanEmail, phone: `+233${phone.replace(/[\s-]/g, '').replace(/^0/, '')}`, role: 'Owner', zones: [], status: 'Active', assignee: name.trim(), agreement: { version: currentPolicyVersion, acceptedAt: Date.now() } }
      await finish({ member, hotel: hotel.trim(), type, city: city.trim(), rooms: Math.max(0, Math.floor(Number(rooms) || 0)), areas: pickedAreas, plan, cycle, custom: false, password })
    } catch (err) { setError(message(err)); setReviewPolicy(false) }
    finally { setBusy(false) }
  }
  function next() {
    setError('')
    if (step === 0) {
      if (name.trim().length < 2) { setError('Enter your full name.'); return }
      try { emailSchema.parse(email.trim().toLowerCase()) } catch { setError('Enter a valid work email.'); return }
      if (!/^0?\d{9}$/.test(phone.replace(/[\s-]/g, ''))) { setError('Enter a Ghanaian phone number after +233.'); return }
      if (password.length < minPassword) { setError('Use at least 12 characters for the password.'); return }
    }
    if (step === 1) {
      if (!hotel.trim()) { setError('Enter your hotel name.'); return }
      if (!city.trim()) { setError('Enter a city.'); return }
    }
    if (step === 2) {
      if (count < 1) { setError('Add at least one room or area spot.'); return }
    }
    if (step < steps.length - 1) setStep(n => n + 1)
    else setReviewPolicy(true)
  }
  return <>
    <p className="mb-2 text-sm font-semibold text-accent">Step {step + 1} of {steps.length}</p>
    <h1 className="mb-2 text-3xl font-semibold tracking-tight">{steps[step]}</h1>
    <p className="mb-5 text-muted">Growth features for 30 days. No payment details required.</p>
    <form className="grid gap-3 animate-[popover-in_200ms_ease-out]" key={step} noValidate onSubmit={e => { e.preventDefault(); next() }}>
      {step === 0 && <>
        <label className={label}>Full name<input className={field} required placeholder="e.g. Ama Mensah" value={name} onChange={e => setName(e.target.value)} /></label>
        <label className={label}>Work email<input className={field} required type="email" placeholder={workEmailExample} value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label className={label}>Phone (+233)<input className={field} required type="tel" placeholder="e.g. 24 000 0000" value={phone} onChange={e => setPhone(e.target.value)} /></label>
        <Password value={password} onChange={setPassword} />
      </>}
      {step === 1 && <>
        <label className={label}>Hotel name<input className={field} required placeholder="e.g. Palm Court Hotel" value={hotel} onChange={e => setHotel(e.target.value)} /></label>
        <div className={label}>Hotel type<Select name="Hotel type" value={type} options={['Hotel', 'Boutique hotel', 'Resort', 'Guesthouse', 'Serviced apartments']} onChange={setType} /></div>
        <label className={label}>City<input className={field} required placeholder="e.g. Accra" value={city} onChange={e => setCity(e.target.value)} /></label>
      </>}
      {step === 2 && <>
        <label className={label}>Number of rooms<input className={field} type="number" min={0} max={500} step={1} value={rooms} onChange={e => setRooms(e.target.value)} /></label>
        <fieldset><legend className="mb-2 text-muted">Other areas</legend><div className="flex flex-wrap gap-2">{areasList.map(area => <button key={area} type="button" aria-pressed={pickedAreas.includes(area)} onClick={() => setPickedAreas(old => old.includes(area) ? old.filter(a => a !== area) : [...old, area])} className={`min-h-11 rounded-full border px-3 ${pickedAreas.includes(area) ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-card hover:bg-hover'}`}>{area}</button>)}</div></fieldset>
        <p className="text-muted">{count || 0} spots will be created automatically.</p>
      </>}
      {step === 3 && <>
        <div className={label}>Billing frequency<Select name="Billing frequency" value={cycle} options={['Monthly', 'Yearly']} onChange={v => setCycle(v as Cycle)} /></div>
        {cycle === 'Yearly' && <p className="text-muted">Yearly billing gives you two months free.</p>}
        <div role="group" aria-label="Plans" className="grid gap-2">{planNames.map(p => <button key={p} type="button" disabled={count > planSpots[p]} aria-pressed={p === plan} onClick={() => setPlanPicked(p)} className={`flex min-h-14 items-center justify-between gap-2 rounded-xl border px-3 text-left ${p === plan ? 'border-accent bg-accent-soft' : 'border-line bg-card hover:bg-hover'} disabled:opacity-60`}><span><strong>{p}</strong><span className="block text-muted">{planSpots[p]} spots</span></span><span className="font-medium">GH₵{(planPrice[p] * (cycle === 'Yearly' ? 10 : 1)).toLocaleString('en-GH')} / {cycle === 'Yearly' ? 'year' : 'month'}</span></button>)}</div>
        <p className="text-muted">Growth features for 30 days. No payment details required.</p>
      </>}
      {error && <p role="alert" className={issue}>{error}</p>}
      <div className="mt-2 flex flex-wrap justify-between gap-2"><Button onClick={() => { setError(''); if (step) setStep(n => n - 1); else close() }}>{step ? 'Back' : 'Back to log in'}</Button><Button primary type="submit" disabled={busy}>{step === steps.length - 1 ? (busy ? 'Creating…' : 'Start 30-day free trial') : 'Continue'}</Button></div>
    </form>
    {reviewPolicy && <PolicyDialog create={createAccount} hotel={hotel.trim()} close={() => setReviewPolicy(false)} />}
  </>
}

export function LiveResetPassword({ light, toggleTheme, logo, goLogin }: {
  light: boolean; toggleTheme: () => void; logo: ReactNode; goLogin: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const token = (() => {
    try {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
      const query = new URLSearchParams(window.location.search)
      return hash.get('access_token') || query.get('access_token') || query.get('token') || ''
    } catch { return '' }
  })()
  const linkError = (() => {
    try {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
      const query = new URLSearchParams(window.location.search)
      return hash.get('error_description') || query.get('error_description') || ''
    } catch { return '' }
  })()
  const shell = (children: ReactNode) => <AccessShell light={light} toggleTheme={toggleTheme} logo={logo}>{children}</AccessShell>
  if (done) return shell(<div className="animate-[popover-in_220ms_ease-out]"><h1 className="mb-3 text-3xl font-semibold tracking-tight sm:text-4xl">Password updated</h1><p className="text-muted">Your password is changed. Sign in with your new password.</p><div className="mt-5"><Button primary onClick={goLogin}>Go to sign in</Button></div></div>)
  if (!token) return shell(<div className="animate-[popover-in_220ms_ease-out]"><h1 className="mb-3 text-3xl font-semibold tracking-tight sm:text-4xl">Reset password</h1><p role="alert" className={issue}>{linkError || 'This reset link is invalid or has expired. Request a new link from the login page.'}</p><button type="button" className={`${link} mt-4`} onClick={goLogin}>Back to log in</button></div>)
  return shell(<div className="animate-[popover-in_220ms_ease-out]"><h1 className="mb-2 text-3xl font-semibold tracking-tight sm:text-4xl">Choose a new password</h1><p className="mb-5 text-muted">Use at least 12 characters.</p>
    <form className="grid gap-3" onSubmit={async e => {
      e.preventDefault()
      if (busy) return
      const data = new FormData(e.currentTarget)
      const next = String(data.get('password') ?? '')
      if (next.length < minPassword) { setError('Use at least 12 characters.'); return }
      if (next !== String(data.get('confirmation') ?? '')) { setError('Passwords don’t match.'); return }
      setBusy(true); setError('')
      try {
        await api.resetPassword(token, next)
        try { window.history.replaceState(null, '', '/reset-password') } catch { /* History may be unavailable. */ }
        setDone(true)
      } catch (err) { setError(message(err)) }
      finally { setBusy(false) }
    }}>
      <Password title="New password" />
      <Password name="confirmation" title="Confirm new password" placeholder="Re-enter new password" />
      {error && <p role="alert" className={issue}>{error}</p>}
      <Button primary type="submit" disabled={busy}>{busy ? 'Saving…' : 'Reset password'}</Button>
      <button type="button" className={link} onClick={goLogin}>Back to log in</button>
    </form>
  </div>)
}

export function LiveChangePassword({ light, toggleTheme, logo, member, firstLogin, onDone, cancel }: {
  light: boolean; toggleTheme: () => void; logo: ReactNode; member: Member; firstLogin?: boolean; onDone: (member: Member) => void; cancel: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <AccessShell light={light} toggleTheme={toggleTheme} logo={logo}>
    <h1 className="mb-2 text-3xl font-semibold tracking-tight">{firstLogin ? 'Change your password' : 'Change password'}</h1>
    <p className="mb-5 text-muted">{firstLogin ? 'Replace your temporary password to continue. Your account becomes Active after this step.' : 'Choose a new password for your account.'}</p>
    <form className="grid gap-3" onSubmit={async e => {
      e.preventDefault()
      if (busy) return
      const data = new FormData(e.currentTarget)
      const next = String(data.get('password') ?? '')
      const current = String(data.get('current-password') ?? '')
      if (next.length < minPassword) { setError('Use at least 12 characters.'); return }
      if (next !== String(data.get('confirmation') ?? '')) { setError('Passwords don’t match.'); return }
      setBusy(true); setError('')
      try {
        const result = await api.changePassword(next, firstLogin ? undefined : current || undefined)
        onDone(result.member)
      } catch (err) { setError(message(err)) }
      finally { setBusy(false) }
    }}>
      {!firstLogin && <Password name="current-password" title="Current password" current />}
      <Password title="New password" />
      <Password name="confirmation" title="Confirm new password" placeholder="Re-enter new password" />
      {error && <p role="alert" className={issue}>{error}</p>}
      <Button primary type="submit" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
      <Button onClick={cancel}>Sign out</Button>
      <p className="text-muted">{member.email}</p>
    </form>
  </AccessShell>
}
