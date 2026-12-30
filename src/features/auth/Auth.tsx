import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Icon } from '@/ui/Icon'
import { areas } from '../../../shared/models'
import type { Cycle, Member, Plan, TrialInput } from '../../../shared/models'
import { Button, Checkbox, field, label, Select } from '@/ui/workspace'
import { usePhone } from '@/ui/mobile'
import { emailSchema } from '../../../shared/validation'
import { PolicyDialog, PolicyNotices } from './Policy'
import { currentPolicyVersion } from './policy-constants'
import { statusOf } from '@/features/team/permissions'
import { cedis, planNames, planPrice, plans, recommendPlan } from '@/features/settings/plans'

const media = [
  { image: 'lobby', position: '56% 46%', topic: 'Guest feedback', title: 'Know how each stay went.', detail: 'Collect feedback with QR codes in rooms, dining areas, and around the hotel.' },
  { image: 'suite', position: '52% 50%', topic: 'Low rating alerts', title: 'Catch low ratings before checkout.', detail: 'See low ratings, mark reviews as Read, and resolve them with a note.' },
  { image: 'breakfast', position: '62% 42%', topic: 'Location performance', title: 'See where service needs attention.', detail: 'Compare guest feedback across the front desk, restaurant, rooms, and other locations.' },
  { image: 'pool', position: '52% 46%', topic: 'Rating trends', title: 'Spot patterns, not just ratings.', detail: 'Track ratings over time and see which complaints or compliments keep coming up.' },
  { image: 'courtyard', position: '56% 48%', topic: 'Shift handover', title: 'Know what is still New.', detail: 'Check reviews that are still New and read internal notes before the next shift takes over.' },
] as const
const link = 'inline-flex min-h-11 items-center rounded-md text-left font-semibold text-accent hover:underline underline-offset-4'
const issue = 'rounded-lg border border-urgent/40 bg-urgent/8 px-3 py-2 text-urgent'
const steps = ['Create your account', 'Verify your email', 'Hotel details', 'Set up your spots', 'Choose a plan']
const workEmailExample = 'you@hotel.example'
const signupPlaceholders = { name: 'e.g. Ama Mensah', email: workEmailExample, phone: 'e.g. 24 000 0000', hotel: 'e.g. Palm Court Hotel', city: 'e.g. Accra', rooms: 'e.g. 24' }
const minPassword = 12
const text = (form: FormData, key: string) => String(form.get(key) ?? '')
function Carousel() {
  const [current, setCurrent] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [failed, setFailed] = useState<string[]>([])
  const photo = useRef<HTMLDivElement>(null)
  const slide = media[current]
  const rotating = playing && !hovered && !focused && !reducedMotion
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(preference.matches)
    preference.addEventListener('change', update)
    return () => preference.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    if (!rotating) return
    const timer = setTimeout(() => setCurrent(v => (v + 1) % media.length), 9000)
    return () => clearTimeout(timer)
  }, [current, rotating])
  return <aside aria-label="Revanta for hotel teams" aria-roledescription="carousel" className="sticky top-0 isolate hidden h-dvh overflow-hidden md:block phone:hidden!" onFocus={() => setFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }} onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(true) }} onPointerMove={e => {
    if (e.pointerType !== 'mouse' || reducedMotion || !photo.current) return
    const bounds = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - bounds.left) / bounds.width - .5
    const y = (e.clientY - bounds.top) / bounds.height - .5
    photo.current.style.setProperty('--photo-x', `${x * -20}px`)
    photo.current.style.setProperty('--photo-y', `${y * -16}px`)
    photo.current.style.setProperty('--photo-tilt-x', `${y * 5}deg`)
    photo.current.style.setProperty('--photo-tilt-y', `${x * -6}deg`)
  }} onPointerLeave={() => {
    setHovered(false)
    for (const property of ['--photo-x', '--photo-y', '--photo-tilt-x', '--photo-tilt-y']) photo.current?.style.removeProperty(property)
  }}>
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden bg-[#293226]">
      <div ref={photo} className="absolute inset-0 bg-[radial-gradient(ellipse_at_74%_25%,#746e54,#293226_78%)] motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-out motion-safe:[transform:perspective(1100px)_translate3d(var(--photo-x,0px),var(--photo-y,0px),0px)_rotateX(var(--photo-tilt-x,0deg))_rotateY(var(--photo-tilt-y,0deg))_scale(1.075)]">
        {media.map(({ image, position }, index) => !failed.includes(image) && <img key={image} src={`${import.meta.env.BASE_URL}hospitality/${image}.webp`} alt="" decoding="async" fetchPriority={index === 0 ? 'high' : 'low'} onError={() => setFailed(old => [...old, image])} style={{ objectPosition: position }} className={`absolute inset-0 size-full object-cover motion-safe:transition-opacity motion-safe:duration-1000 ${current === index ? 'opacity-100' : 'opacity-0'}`} />)}
      </div>
      <div className="absolute inset-0 bg-[linear-gradient(to_top,rgba(11,14,10,.98)_0%,rgba(11,14,10,.89)_27%,rgba(11,14,10,.52)_50%,rgba(11,14,10,.06)_82%)]" />
    </div>
    <div className="absolute inset-x-0 bottom-0 pb-[clamp(0.75rem,3.5vh,3.5rem)] pl-[14%] pr-[clamp(1.25rem,4vw,5rem)] text-white">
      <div aria-live={rotating ? 'off' : 'polite'} aria-atomic="true">
        <div key={slide.image} className="motion-safe:animate-[workspace-enter_360ms_ease-out]">
          <h2 className="max-w-[17ch] text-balance text-[clamp(1.75rem,min(3.2vw,5vh),3.5rem)] leading-[1.04] font-bold tracking-[-.055em]">{slide.title}</h2>
          <p className="mt-2.5 max-w-[42ch] text-pretty text-base leading-relaxed text-[#f3f2ec]">{slide.detail}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-2">
        <div className="flex" role="group" aria-label="Carousel slides">{media.map(({ image, topic }, i) => <button key={image} aria-label={`Slide ${i + 1} of ${media.length}: ${topic}`} aria-pressed={i === current} className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-white/12" type="button" onClick={() => setCurrent(i)}><span className={`h-0.5 rounded-full motion-safe:transition-[width,background-color] duration-200 ${i === current ? 'w-7 bg-[#d3dfb8]' : 'w-4 bg-white/70'}`} /></button>)}</div>
        {!reducedMotion && <button type="button" aria-label={playing ? 'Pause slideshow' : 'Play slideshow'} onClick={() => setPlaying(v => !v)} className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-white/12"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d={playing ? 'M4 3h2v10H4zm6 0h2v10h-2z' : 'M5 2.5v11l8-5.5z'} /></svg></button>}
      </div>
    </div>
  </aside>
}

export function AccessShell({ light, toggleTheme, logo, children }: { light: boolean; toggleTheme: () => void; logo: ReactNode; children: ReactNode }) {
  const phone = usePhone()
  return <div data-theme={light ? 'light' : 'dark'} className="grid min-h-dvh grid-cols-[minmax(0,1fr)] bg-page text-sm text-fg md:h-dvh md:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:overflow-hidden phone:h-auto! phone:grid-cols-[minmax(0,1fr)]! phone:grid-rows-none! phone:overflow-visible!">
    <div className="flex min-h-0 min-w-0 flex-col md:border-r md:border-line">
      <header className="flex min-h-[clamp(4rem,11vh,5rem)] shrink-0 items-center justify-between px-5 sm:px-10 phone:min-h-16 phone:pt-[var(--safe-top)] phone:pr-[calc(16px+var(--safe-right))]! phone:pl-[calc(16px+var(--safe-left))]!"><div className="flex items-center gap-2.5 text-xl font-semibold tracking-tight"><span className="grid size-9 place-items-center rounded-xl bg-accent text-accent-ink">{logo}</span>Revanta</div><Button icon={light ? 'moon' : 'sun'} title={light ? 'Switch to dark mode' : 'Switch to light mode'} onClick={toggleTheme} /></header>
      <main className="flex flex-1 flex-col md:hide-scrollbar md:min-h-0 md:overflow-y-auto md:overscroll-contain phone:overflow-visible!">
        <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center px-5 pt-2 pb-[clamp(1rem,3vh,2rem)] sm:px-10 phone:pr-[calc(16px+var(--safe-right))]! phone:pb-[calc(24px+var(--safe-bottom))] phone:pl-[calc(16px+var(--safe-left))]!">{children}</div>
      </main>
    </div>
    {!phone && <Carousel />}
  </div>
}

function Password({ name = 'password', title = 'Password', current, onChange, value, placeholder = current ? 'Enter your password' : 'At least 12 characters' }: { name?: string; title?: string; current?: boolean; onChange?: (v: string) => void; value?: string; placeholder?: string }) {
  const [show, setShow] = useState(false)
  const id = `access-${name}`
  return <div className={label}><label htmlFor={id}>{title}</label><div className="relative"><input id={id} name={name} required type={show ? 'text' : 'password'} placeholder={placeholder} value={value} onChange={e => onChange?.(e.target.value)} autoComplete={current ? 'current-password' : 'new-password'} className={`${field} w-full pr-20`} /><button type="button" aria-controls={id} aria-pressed={show} onClick={() => setShow(v => !v)} className="absolute inset-y-0 right-0 min-w-16 rounded-r-lg px-2 font-semibold text-accent hover:bg-hover">{show ? 'Hide' : 'Show'}</button></div></div>
}

const workspaceNames = { D: 'Demo workspace', E: 'Empty workspace', T: 'Trial workspace' } as const
export type WorkspaceShortcut = keyof typeof workspaceNames
const workspaceShortcuts = Object.keys(workspaceNames) as WorkspaceShortcut[]

export function ChangePreviewPassword({ member, onSave, cancel, mode = 'first', submit }: { member: Member; onSave: (member: Member) => void; cancel?: () => void; mode?: 'first' | 'reset' | 'account'; submit?: (currentPassword: string | undefined, newPassword: string) => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return <form className="grid gap-3" onSubmit={async e => {
    e.preventDefault()
    if (busy) return
    const data = new FormData(e.currentTarget)
    const password = text(data, 'password')
    if (password.length < minPassword) { setError('Use at least 12 characters.'); return }
    if (password !== text(data, 'confirmation')) { setError('Passwords don’t match.'); return }
    setBusy(true); setError('')
    try {
      if (submit) {
        await submit(mode === 'account' ? text(data, 'current-password') : undefined, password)
        return
      }
      onSave({ ...member, firstLogin: false })
    } catch { setError('Could not change the password. Try again.') }
    finally { setBusy(false) }
  }}>
    {mode === 'account' && member.credential && <Password name="current-password" title="Current password" current />}
    {mode === 'account' && !member.credential && <p className="text-muted">This demo account doesn’t have a password yet.</p>}
    <Password title="New password" />
    <Password name="confirmation" title="Confirm new password" placeholder="Re-enter new password" />
    {error && <p role="alert" className={issue}>{error}</p>}
    <Button primary type="submit" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
    {cancel && <Button onClick={cancel}>Back to log in</Button>}
  </form>
}
