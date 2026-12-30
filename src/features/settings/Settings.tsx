import { useState } from 'react'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import type { IconName } from '@/ui/Icon'
import { Badge, Button, Checkbox, DataList, DetailLayout, field, FilePicker, label, Panel, section, Select, toolbar } from '@/ui/workspace'
import type { Prompt } from '@/ui/workspace'
import AuditLog from './AuditLog'
import { ChangePreviewPassword } from '@/features/auth/Auth'
import { currentPolicyVersion } from '@/features/auth/policy-constants'
import { PolicyNotices } from '@/features/auth/Policy'
import { billingStatus, cedis, dayMs, planNames, planPrice, plans } from './plans'
import type { AuditEntry, BillingState, Cycle, Member, Plan, Preferences } from '../../../shared/models'

const settingsSections = [
  ['Hotel details', 'settings', 'The property information guests and staff see.'],
  ['Notifications', 'bell', 'Decide what appears in your notification panel.'],
  ['Account & security', 'team', 'Manage your profile, password, and sign-in activity.'],
  ['Plan & billing', 'billing', 'Review your plan, usage, payment method, and sample invoices.'],
  ['Audit log', 'history', 'Review activity and changes in this workspace.'],
  ['Terms & privacy', 'shield', 'Read the notices and review your agreement.'],
] as const satisfies readonly (readonly [string, IconName, string])[]
export function Settings({ preferences, save, initial = 'Hotel details', notify, billing, entries, owner, signOut, member, changePassword, acceptPolicy, readOnly, changePasswordSubmit }: { preferences: Preferences; save: (settings: Preferences, area: string) => string | void; initial?: string; notify: (message: string) => void; billing?: Omit<Parameters<typeof Billing>[0], 'hotel' | 'notify'>; entries: AuditEntry[]; owner: boolean; signOut: () => void; member: Member; changePassword: (member: Member) => void; acceptPolicy: () => void; readOnly: boolean; changePasswordSubmit?: (currentPassword: string | undefined, newPassword: string) => Promise<void> }) {
  const [tab, setTab] = useState(initial)
  const [values, setValues] = useState(preferences)
  const [message, setMessage] = useState('')
  const change = (part: Partial<Preferences>) => setValues(v => ({ ...v, ...part }))
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [accept, setAccept] = useState(false)
  const agreement = member.agreement?.version === currentPolicyVersion ? member.agreement : undefined
  const options = settingsSections.filter(([id]) => id === 'Plan & billing' ? Boolean(billing) : id === 'Account & security' || id === 'Terms & privacy' || owner)
  const selected = options.find(([id]) => id === tab) ?? options[0]
  if (!selected) return null
  const [area, icon, description] = selected
  return <div className="@container/settings"><div className="grid items-start gap-5 @min-[620px]/settings:grid-cols-[minmax(175px,216px)_minmax(0,1fr)] phone:grid-cols-[minmax(0,1fr)]! phone:gap-3!">
    <nav aria-label="Settings sections" className={`${card} grid gap-1 p-2 sm:grid-cols-2 @min-[620px]/settings:grid-cols-1 phone:hide-scrollbar phone:flex! phone:overflow-x-auto phone:overscroll-x-contain`}>{options.map(([id, glyph]) => <button key={id} type="button" aria-current={id === area ? 'page' : undefined} onClick={() => { setTab(id); setValues(preferences); setMessage('') }} className={`flex min-h-9 items-center gap-2.5 rounded-lg px-3 text-left text-[13.5px] font-medium phone:min-h-11 phone:shrink-0 phone:whitespace-nowrap ${id === area ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-fg'}`}><Icon name={glyph} size={16} />{id}</button>)}</nav>
    <section key={area} className={`${card} min-w-0 border border-line/70`}>
      <header className="flex items-start gap-3 border-b border-line px-6 py-4"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><Icon name={icon} size={17} /></span><div><h2 className="text-[15px] font-semibold tracking-tight">{area}</h2><p className="mt-1 text-xs text-muted">{description}</p></div></header>
      {area === 'Plan & billing' && billing ? <div className="p-4 sm:p-5"><Billing {...billing} hotel={preferences.hotel} notify={notify} /></div> : area === 'Audit log' ? <div className="p-4 sm:p-5"><AuditLog entries={entries} /></div> : area === 'Terms & privacy' ? <div className="grid gap-4 p-4 sm:p-5"><PolicyNotices />{agreement ? <p className="text-muted">Accepted on <time dateTime={new Date(agreement.acceptedAt).toISOString()}>{new Date(agreement.acceptedAt).toLocaleDateString()}</time>.</p> : <div><p className="text-muted">No agreement recorded for this account.</p><Checkbox checked={accept} onChange={setAccept}>I accept the Terms and Privacy notice</Checkbox><Button disabled={!accept} onClick={() => { acceptPolicy(); setAccept(false) }}>Save agreement</Button></div>}</div> : <form onSubmit={e => {
    e.preventDefault()
    const keys = area === 'Account & security' ? ['name', 'email'] as const : area === 'Notifications' ? ['lowAlerts', 'summary'] as const : ['hotel', 'address', 'contactEmail', 'phone', 'logo', 'type', 'city'] as const
    const error = save({ ...preferences, ...Object.fromEntries(keys.map(key => [key, values[key]])) }, area)
    setMessage(error ?? '')
    if (error) return
    notify('Settings saved')
  }}>
    <div className="grid gap-4 p-5 sm:p-6">
      {area === 'Hotel details' ? <>
        <label className={label}>Hotel name<input className={field} required placeholder="e.g. Palm Court Hotel" value={values.hotel} onChange={e => change({ hotel: e.target.value })} /></label>
        {(values.type || values.city) && <div className="grid gap-3 sm:grid-cols-2"><label className={label}>Hotel type<input className={field} placeholder="e.g. Boutique hotel" value={values.type ?? ''} onChange={e => change({ type: e.target.value })} /></label><label className={label}>City<input className={field} placeholder="e.g. Accra" value={values.city ?? ''} onChange={e => change({ city: e.target.value })} /></label></div>}
        <label className={label}>Address<input className={field} placeholder="Street address" value={values.address} onChange={e => change({ address: e.target.value })} /></label>
        <div className="grid gap-3 sm:grid-cols-2"><label className={label}>Contact email<input type="email" className={field} placeholder="hello@hotel.example" value={values.contactEmail} onChange={e => change({ contactEmail: e.target.value })} /></label><label className={label}>Phone<input type="tel" className={field} placeholder="e.g. +233 24 000 0000" value={values.phone} onChange={e => change({ phone: e.target.value })} /></label></div>
        <div className={label}>Hotel logo<FilePicker hasFile={Boolean(values.logo)} accept="image/png,image/jpeg,image/webp" onChange={file => {
          if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) { setMessage('Choose a PNG, JPEG, or WebP under 2 MB.'); return }
          const reader = new FileReader()
          reader.onload = () => { change({ logo: String(reader.result) }); setMessage('') }
          reader.onerror = () => setMessage('Could not read the image.')
          reader.readAsDataURL(file)
        }} /></div>
        {values.logo && <div className="flex items-center gap-3"><img src={values.logo} onError={e => { e.currentTarget.hidden = true; setMessage('Could not display the logo.') }} alt="Hotel logo" className="size-12 rounded-lg object-contain" /><Button onClick={() => change({ logo: '' })}>Remove logo</Button></div>}
        <p className="text-xs text-muted">Best fit: a square image, 256 × 256 px (PNG, JPEG, or WebP, under 2 MB). It shows at 48 × 48 px in the guest form.</p>
      </> : area === 'Notifications' ? <>
        <div className="divide-y divide-line rounded-xl border border-line px-2"><Checkbox trailing checked={values.lowAlerts} onChange={lowAlerts => change({ lowAlerts })}><span>Low rating alerts<span className="block font-normal text-muted">Alert the team in Notifications when a guest gives 1–3 stars. Low ratings are always highlighted in Reviews.</span></span></Checkbox>
        <Checkbox trailing checked={values.summary} onChange={summary => change({ summary })}><span>Daily manager summary<span className="block font-normal text-muted">Show today’s reviews, average rating, and low ratings that are still New.</span></span></Checkbox></div>
      </> : <>
        <div className="grid gap-3 sm:grid-cols-2"><label className={label}>Name<input required placeholder="Your full name" value={values.name} className={field} onChange={e => change({ name: e.target.value })} /></label><label className={label}>Email<input required type="email" placeholder="you@hotel.example" value={values.email} className={field} onChange={e => change({ email: e.target.value })} /></label></div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-4"><div><h3 className="font-semibold">Password</h3><p className="mt-1 text-muted">{member.credential ? 'A password is set for this account.' : member.email ? 'No password is set for this account.' : 'Save an email address before setting a password.'}</p></div><Button icon="edit" disabled={!member.email} onClick={() => setPasswordOpen(true)}>{member.credential ? 'Change password' : 'Set password'}</Button></div>
        <section className="rounded-xl border border-line p-4"><h3 className="font-semibold">Sign-in activity</h3><ul className="mt-2 divide-y divide-line">{entries.filter(e => e.user === member.name && ['Sign-in', 'Sign-out', 'Session opened', 'Account security'].includes(e.action)).slice(0, 6).map(e => <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span>{e.action}</span><time className="text-muted" dateTime={new Date(e.time).toISOString()}>{new Date(e.time).toLocaleString()}</time></li>)}</ul>{!entries.some(e => e.user === member.name && ['Sign-in', 'Sign-out', 'Session opened', 'Account security'].includes(e.action)) && <p className="mt-2 text-muted">No sign-in activity recorded.</p>}<div className="mt-3 flex flex-wrap gap-2"><Button icon="logout" onClick={signOut}>Sign out</Button></div></section>
      </>}
      {message && <p role="alert" className="text-urgent">{message}</p>}
    </div>
    <footer className="flex justify-end border-t border-line p-4 sm:px-6"><Button primary type="submit" disabled={readOnly || JSON.stringify(values) === JSON.stringify(preferences)}>Save changes</Button></footer>
  </form>}{passwordOpen && <Panel title={member.credential ? 'Change password' : 'Set password'} eyebrow="Account & security" close={() => setPasswordOpen(false)}><ChangePreviewPassword member={member} mode="account" submit={changePasswordSubmit} onSave={updated => { changePassword(updated); setPasswordOpen(false) }} /></Panel>}</section></div></div>
}

export function Billing({ state, save, hotel, count, spots, notify, prompt, now, demo }: { state: BillingState; save: (state: BillingState, reason: string) => void; hotel: string; count: number; spots: number; notify: (message: string) => void; prompt: Prompt; now: number; demo: boolean }) {
  const [panel, setPanel] = useState(false)
  const [plan, setPlan] = useState(state.plan)
  const [cycle, setCycle] = useState<Cycle>(state.cycle ?? 'Monthly')
  const current = plans[state.plan] ?? plans.Growth
  const status = billingStatus(state, now)
  const invoices: { id: string; number: string; amountMinor: number; amount: number; currency: string; status: string; method: string; reference?: string; date: number }[] = []
  const nextDate = state.paidUntil ?? state.trialEnds
  return <>
    <div className={`${toolbar} justify-between`}><p className="text-muted">Workspace status: <strong className={status.stage === 'Past due' || status.stage === 'Read-only' ? 'text-urgent' : 'text-fg'}>{status.stage}</strong>{status.stage === 'Past due' && status.graceDays !== null ? ` · ${status.graceDays} ${status.graceDays === 1 ? 'day' : 'days'} before read-only` : status.stage === 'Read-only' ? ' · guests can still submit' : ''}</p><Button primary disabled={spots > 150} onClick={() => { setPlan(state.plan); setCycle(state.cycle ?? 'Monthly'); setPanel(true) }}>Change plan</Button></div>
    <DetailLayout detail={panel && <Panel title="Change plan" eyebrow="Plan & billing" icon="billing" close={() => setPanel(false)}>
      <Select name="Billing frequency" value={cycle} options={['Monthly', 'Yearly']} onChange={v => setCycle(v as Cycle)} /><Select name="Plan" value={plan} options={planNames.filter(p => plans[p].spots >= spots).map(p => [p, `${p} · ${cedis(planPrice(p, cycle))}`])} onChange={v => setPlan(v as Plan)} />{cycle === 'Yearly' && <p className="text-muted">Pay for 10 months and get 12.</p>}<Button disabled={plans[plan].spots < spots || plan === state.plan && cycle === (state.cycle ?? 'Monthly')} onClick={() => prompt({ title: 'Confirm plan change', message: `${plan} · ${cedis(planPrice(plan, cycle))} / ${cycle === 'Yearly' ? 'year' : 'month'}. No charge is made.`, confirm: 'Change plan', run: () => { save({ ...state, plan, cycle }, 'Plan changed'); setPanel(false); notify('Plan updated') } })}>Apply plan</Button>
    </Panel>}>
      <div className="@container/billing"><div className="grid gap-4 @min-[620px]/billing:grid-cols-3">
        <section className={section}><h2 className="text-muted">{status.activeTrial ? 'Plan after trial' : 'Current plan'}</h2><p className="mt-2 text-xl font-semibold">{state.custom ? 'Custom plan' : state.plan}</p><p className="mt-1 text-muted">{state.custom ? 'Contact sales for pricing' : `${cedis(planPrice(state.plan, state.cycle ?? 'Monthly'))} / ${state.cycle === 'Yearly' ? 'year' : 'month'}`}</p>{nextDate && <p className="mt-2 text-muted">{state.paidUntil ? 'Payment due' : 'Trial ends'} {new Date(nextDate).toLocaleDateString()}</p>}</section>
        <section className={section}><h2 className="text-muted">Workspace usage</h2><p className="mt-2 font-semibold">{spots} of {status.activeTrial ? 50 : state.custom ? 'unlimited' : current.spots} spots</p><p className="mt-1 text-muted">{count} reviews in the last 30 days</p><p className="mt-1 text-xs text-muted">Spot limits only block new spots. Guests can always submit.</p></section>
        <section className={section}><h2 className="text-muted">Payment method</h2><p className="mt-2 font-semibold">Paystack</p><p className="mt-1 text-muted">Card and Mobile Money checkout through Paystack. No payment is taken in this preview.</p></section>
        <section className={`${card} @min-[620px]/billing:col-span-3 p-4`}><h2 className="font-semibold">Payment and access</h2><p className="my-2 text-muted">Trial for 30 days, then Active. If payment is late, the workspace is Past due for 7 days and then Read-only. Guests can still submit in read-only mode. New spots are blocked when the plan spot limit is reached. The live service verifies Paystack payments on the server.</p><div className="flex flex-wrap gap-2">{state.custom || spots > 150 ? <a href="mailto:sales@revanta.example?subject=Revanta%20custom%20plan" className="inline-flex min-h-11 items-center rounded-lg border border-line px-3 font-semibold text-accent">Contact sales</a> : state.trialEnds && <Button disabled={spots > current.spots} onClick={() => prompt({ title: 'Record sample Paystack payment?', message: 'This records a sample payment. No money is collected.', confirm: 'Record sample payment', run: () => { const next = new Date(Math.max(now, state.paidUntil ?? 0)); next.setMonth(next.getMonth() + (state.cycle === 'Yearly' ? 12 : 1)); save({ ...state, paidUntil: +next, manualLock: false }, 'Sample payment recorded'); notify('Sample payment recorded') } })}>Record sample payment</Button>}{!status.locked && state.paidUntil && now >= state.paidUntil + 7 * dayMs && <Button onClick={() => prompt({ title: 'Lock the workspace?', message: 'Staff will be unable to make changes. All data will be kept.', confirm: 'Lock workspace', run: () => { save({ ...state, manualLock: true }, 'Workspace locked'); notify('Workspace is now read-only') } })}>Lock workspace</Button>}</div></section>
        <section className={`${card} @container/list overflow-hidden @min-[620px]/billing:col-span-3`}><h2 className="border-b border-line px-5 py-4 font-semibold">Invoices</h2><DataList columns={['Invoice', 'Date', 'Amount', 'Status', 'Download']} widths="1fr 1fr 1fr .7fr 1fr" rows={invoices.map(invoice => {
          const file = <Button icon="download" title={`Download ${invoice.number}`} onClick={() => prompt({ title: 'Download invoice', message: `${invoice.number} · PDF`, confirm: 'Download PDF', run: async () => {
            const { jsPDF } = await import('jspdf'); const pdf = new jsPDF()
            pdf.setFontSize(23); pdf.text('Revanta', 20, 27)
            pdf.setFontSize(13); pdf.text([`Invoice ${invoice.number}`, hotel, `Date: ${invoice.date}`, `Amount: GHS ${invoice.amount.toFixed(2)}`, 'Status: Paid', 'Sample invoice'], 20, 45); pdf.save(`${invoice.number}.pdf`)
          } })} />
          return { id: invoice.number, cells: [invoice.number, invoice.date, cedis(invoice.amount), <Badge>Paid</Badge>, file], mobile: <div className="flex items-center justify-between gap-3"><div><p>{invoice.number} · {cedis(invoice.amount)}</p><p className="text-muted">{invoice.date} · Paid</p></div>{file}</div> }
        })} empty="No invoices yet." /></section>
      </div></div>
    </DetailLayout>
  </>
}
export function Help() {
  return <div className={`${card} max-w-[780px] divide-y divide-line`}>{[
    ['Work on a review', 'Open Reviews and select a review. The drawer shows the answers and the comment. Select Mark as read when the team sees it. Select Resolve, add an optional note, then confirm. You can reopen a resolved review.'],
    ['Low ratings and alerts', 'Ratings from 1 to 3 are shown in red and trigger an alert in Notifications. The Dashboard shows new low ratings first.'],
    ['Reference codes', 'Each guest review gets a unique code, for example RV-7KQ2-M9XD. The guest uses it on the status page to see New, Read or Resolved. Staff can search by code in Reviews. Internal notes stay private.'],
    ['Place a QR code', 'Open Spots & QR, select a spot in its zone, then download its PNG or PDF. Inactive spots show guests a closed message.'],
    ['Edit guest questions', 'Open Questions. Pick a zone, a spot, or the hotel default. A spot shows its zone questions plus its own questions. Edit the questions, then Publish. Publishing creates a new version.'],
    ['Use templates', 'Open Questions and select Templates. Use a template, start blank, or save your form as a template. Templates are copied when used.'],
    ['Team access', 'Open Team to add people. New members get a temporary password and are Invited until they change it. Deactivate or Archive members instead of deleting them. Roles decide access: Owner, Manager, or Staff. Access can be limited to certain zones.'],
  ].map(([question, answer]) => <details className="px-5" key={question}><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 py-2 font-medium hover:text-muted">{question}<Icon name="chevron" size={14} /></summary><p className="pb-4 text-muted">{answer}</p></details>)}</div>
}
