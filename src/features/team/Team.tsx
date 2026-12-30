import { useEffect, useId, useState } from 'react'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import { memberStages, permissions, roles } from '../../../shared/models'
import type { Member, MemberStage, Role, Zone, ZoneDef } from '../../../shared/models'
import { allows, locationsOf, logMember, statusOf, zoneNameOf } from './permissions'
import { Avatar, Badge, Button, Checkbox, DataList, field, label, Panel, Segments, Select, toolbar } from '@/ui/workspace'
import type { Prompt } from '@/ui/workspace'

const temporaryPassword = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!?-_'
  const bytes = crypto.getRandomValues(new Uint8Array(18))
  return Array.from(bytes, value => alphabet[value % alphabet.length]).join('')
}
export default function Team({ members, actor, zones, saveMember, notify, prompt, readOnly }: { members: Member[]; actor: Member; zones: ZoneDef[]; saveMember: (member: Member, password?: string) => Promise<{ member: Member; temporaryPassword?: string } | null>; notify: (message: string) => void; prompt: Prompt; readOnly: boolean }) {
  const [tab, setTab] = useState<MemberStage>('Active')
  const [selected, setSelected] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [issuedPassword, setIssuedPassword] = useState('')
  const scope = locationsOf(actor, zones)
  const visible = members.filter(m => actor.role === 'Owner' || m.id === actor.id || (m.role !== 'Owner' && m.zones.length > 0 && m.zones.every(zone => scope.includes(zone))))
  const member = visible.find(m => m.id === selected)
  const counts = Object.fromEntries(memberStages.map(stage => [stage, visible.filter(m => statusOf(m) === stage).length]))
  const close = () => { setAdding(false); setSelected(undefined); setIssuedPassword('') }
  const save = async (updated: Member, action: string, password = '') => {
    const result = await saveMember(logMember(updated, action, actor.name), password || undefined)
    if (!result) return
    setAdding(false)
    setSelected(result.member.id)
    setIssuedPassword(password ? result.temporaryPassword ?? password : '')
    setTab(statusOf(result.member))
    notify(action)
  }
  return <>
    <div className={`${toolbar} ${card} animate-rise justify-between border border-line/70 px-5 py-3.5`}><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-lg bg-accent-soft text-accent"><Icon name="team" size={17} /></span><div><h2 className="text-[14px] font-semibold">Team directory</h2><p className="mt-0.5 text-xs text-muted">{visible.length} {visible.length === 1 ? 'member' : 'members'} · people are never deleted</p></div></div><Button primary icon="plus" disabled={readOnly || !scope.length} onClick={() => { setSelected(undefined); setIssuedPassword(''); setAdding(true) }}>Add member</Button></div>
    <section className={`${card} animate-rise @container/list overflow-hidden [animation-delay:60ms]`} aria-label="Team members">
      <Segments name="Member status" items={[...memberStages]} active={tab} onChange={v => setTab(v as MemberStage)} counts={counts} />
      <DataList columns={['Member', 'Phone', 'Role', 'Zones', 'Status']} widths="1.55fr 1fr .75fr 1.45fr .83fr" select={id => setSelected(String(id))} active={selected} empty={`No ${tab.toLowerCase()} members.`} rows={visible.filter(m => statusOf(m) === tab).map(m => {
        const locations = locationsOf(m, zones)
        const place = locations.length === zones.length ? 'All zones' : locations.map(id => zoneNameOf(zones, id)).join(', ') || 'No zones'
        const identity = <span className="flex min-w-0 items-center gap-3"><Avatar name={m.name} /><span className="min-w-0"><strong className="block truncate font-semibold">{m.name}</strong><span className="block truncate text-muted">{m.email}</span></span></span>
        const stage = statusOf(m) === 'Invited' && m.firstLogin ? 'Must change' : statusOf(m)
        return { id: m.id, cells: [identity, <span className="text-muted">{m.phone || 'Not provided'}</span>, <Badge>{m.role}</Badge>, <span className="text-muted">{place}</span>, <Badge tone={tab === 'Active' ? 'good' : tab === 'Deactivated' ? 'urgent' : 'neutral'}>{stage}</Badge>], mobile: <><span className="flex items-center justify-between gap-2">{identity}<Badge tone={tab === 'Active' ? 'good' : 'neutral'}>{stage}</Badge></span><span className="mt-2 block text-muted">{m.role} · {place}{m.phone ? ` · ${m.phone}` : ''}</span></> }
      })} />
    </section>
    {adding && !readOnly && <MemberDrawer key="new" actor={actor} close={close} members={members} zones={zones} save={save} prompt={prompt} />}
    {member && <MemberDrawer key={member.id} member={member} actor={actor} close={close} members={members} zones={zones} save={save} prompt={prompt} issuedPassword={issuedPassword} readOnly={readOnly} />}
  </>
}

function MemberDrawer({ member, actor, close, members, zones, save, prompt, issuedPassword, readOnly }: { member?: Member; actor: Member; close: () => void; members: Member[]; zones: ZoneDef[]; save: (member: Member, event: string, password?: string) => Promise<void> | void; prompt: Prompt; issuedPassword?: string; readOnly?: boolean }) {
  const [tab, setTab] = useState('Details')
  const [editing, setEditing] = useState(!member)
  const [name, setName] = useState(member?.name ?? '')
  const [email, setEmail] = useState(member?.email ?? '')
  const [phone, setPhone] = useState(member?.phone ?? '')
  const [role, setRole] = useState<Role>(member?.role ?? 'Staff')
  const [assigned, setAssigned] = useState<Zone[]>(member ? locationsOf(member, zones) : [])
  const [password, setPassword] = useState(() => member ? '' : temporaryPassword())
  const [show, setShow] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const form = useId()
  const scope = locationsOf(actor, zones)
  const status = member ? statusOf(member) : 'Invited'
  const canEdit = !readOnly && (!member || (member.id !== actor.id && (actor.role === 'Owner' || (member.role !== 'Owner' && allows(actor, 'team')))))
  const canChangeStatus = member && canEdit && member.role !== 'Owner'
  const all = role === 'Owner' || (scope.length > 0 && scope.every(z => assigned.includes(z)))
  const roleOptions = member?.role === 'Owner' ? ['Owner'] : actor.role === 'Owner' ? [...roles] : ['Staff']
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1500); return () => clearTimeout(timer) }, [copied])
  const transition = (next: MemberStage) => {
    if (!member || !canChangeStatus) return
    const verb = next === 'Archived' ? 'Archive' : status === 'Archived' ? 'Restore' : next === 'Active' ? 'Reactivate' : 'Deactivate'
    const event = verb === 'Archive' ? 'Member archived' : verb === 'Restore' ? 'Member restored' : verb === 'Reactivate' ? 'Member reactivated' : 'Member deactivated'
    const run = () => void save({ ...member, status: next, restoreStatus: next === 'Archived' ? (status === 'Deactivated' ? 'Deactivated' : 'Active') : undefined }, event)
    if (next === 'Archived' || verb === 'Deactivate') prompt({ title: `${verb} ${member.name}?`, message: 'This member will lose access. Their history is kept.', confirm: verb, run })
    else run()
  }
  const footer = tab === 'Details' && editing && canEdit ? <Button primary type="submit" form={form} disabled={busy}>{busy ? 'Saving…' : member ? 'Save changes' : 'Add member'}</Button> : tab === 'Details' && canEdit ? <Button icon="edit" onClick={() => setEditing(true)}>Edit details</Button> : undefined
  return <Panel title={member?.name ?? 'Add member'} eyebrow="Team directory" icon="team" close={close} footer={footer}>
    {member && <Segments name="Member drawer tabs" items={['Details', 'Activity']} active={tab} onChange={setTab} />}
    {member && tab === 'Activity' ? <ol className="grid gap-4">{member.activity?.length ? member.activity.map((entry, index) => <li key={`${entry.at}-${index}`} className="border-l border-line pl-4"><strong className="font-medium">{entry.label}</strong><p className="mt-1 text-muted">{entry.actor} · <time dateTime={entry.at}>{new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.at))}</time></p></li>) : <li className="text-muted">No activity recorded.</li>}</ol> : editing && canEdit ? <form id={form} className="grid gap-5" onSubmit={async e => {
      e.preventDefault()
      if (busy) return
      if (!name.trim()) { setError('Enter a member name.'); return }
      if (members.some(m => m.id !== member?.id && m.email.toLowerCase() === email.trim().toLowerCase())) { setError('A member already uses this email.'); return }
      if (role !== 'Owner' && !assigned.length) { setError('Select at least one zone.'); return }
      setError(''); setBusy(true)
      const commit = async () => { try {
        const nextStatus: MemberStage = password ? 'Invited' : member?.status ?? 'Invited'
        const nextFirstLogin = password ? true : member?.firstLogin
        await save({
          ...member, id: member?.id ?? crypto.randomUUID(), name: name.trim(), email: email.trim(), phone: phone.trim(), role,
          zones: role === 'Owner' ? zones.map(zone => zone.id) : assigned,
          status: nextStatus, firstLogin: nextFirstLogin, assignee: member?.assignee ?? name.trim().split(/\s+/)[0],
        }, member ? (password ? 'Details updated; temporary password set' : 'Member details updated') : 'Member added', password)
        setEditing(false); setBusy(false); setPassword(''); setShow(false)
      } catch { setError('Could not save this member.'); setBusy(false) } }
      if (!member || password || member.role !== role || member.zones.some(z => !assigned.includes(z))) {
        setBusy(false)
        prompt({ title: member ? 'Confirm member changes' : 'Add this team member?', message: member ? 'Changes to the role, zones or temporary password apply immediately in this tab.' : `${name.trim()} will be added as ${role}. They are Invited until they sign in and change their temporary password. No invitation email will be sent.`, confirm: member ? 'Save changes' : 'Add member', run: commit })
      } else await commit()
    }}>
      <div className="grid gap-3">
        <label className={label}>Name<input className={field} required placeholder="e.g. Ama Mensah" value={name} onChange={e => setName(e.target.value)} /></label>
        <label className={label}>Phone<input className={field} type="tel" placeholder="e.g. +233 24 000 0000" value={phone} onChange={e => setPhone(e.target.value)} /></label>
        <label className={label}>Email<input className={field} required type="email" placeholder="name@hotel.example" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <div className={label}>Role<Select name="Role" value={role} options={roleOptions} onChange={v => setRole(v as Role)} /></div>
      </div>
      <fieldset className="border-t border-line pt-2"><legend className="font-semibold">Zones</legend>
        {role === 'Owner' ? <p className="mt-2 text-muted">Owners have access to every zone.</p> : <><Checkbox checked={all} onChange={on => setAssigned(on ? scope : [])}>All available zones</Checkbox><div className="grid grid-cols-2 gap-x-2">{scope.map(id => <Checkbox key={id} checked={assigned.includes(id)} onChange={on => setAssigned(old => on ? [...old, id] : old.filter(x => x !== id))}>{zoneNameOf(zones, id)}</Checkbox>)}</div></>}
      </fieldset>
      <div className="grid gap-2 border-t border-line pt-4">
        <fieldset className="border-line"><legend className="font-semibold">Access by role</legend>
          <p className="mt-1.5 text-muted">{role === 'Owner' ? 'Owners have every tool, including billing, team, and all zones.' : role === 'Manager' ? `Managers can work on reviews, spots, questions, staff, and analytics in their zones. ${permissions.team} is included.` : 'Staff can read reviews and act on them (mark as read or resolved) in their zones.'}</p>
          <p className="mt-1.5 text-[11px] text-muted">Roles set access. There are no extra permission toggles.</p>
        </fieldset>
      </div>
      <div className="grid gap-2 border-t border-line pt-4">
        <h3 className="font-semibold">Temporary password</h3>
        {password && <div className="flex flex-wrap items-center gap-2 rounded-xl bg-pop p-2"><code className="min-w-0 flex-1 break-all px-1 text-sm">{show ? password : '••••••••••••••••••'}</code><Button onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</Button><Button icon="copy" title={copied ? 'Copied' : 'Copy password'} onClick={async () => { try { await navigator.clipboard.writeText(password); setCopied(true) } catch { setShow(true); setError('Clipboard unavailable. Select the password to copy it.') } }} /></div>}
        <div className="flex flex-wrap items-center gap-2"><Button onClick={() => { setPassword(temporaryPassword()); setShow(false); setCopied(false) }}>{password ? 'Regenerate' : 'Generate password'}</Button>{copied && <span role="status" className="text-good">Copied</span>}</div>
        <p className="text-muted">The member is Invited with this temporary password. They must change it at first sign-in, then they become Active.</p>
      </div>
      {error && <p role="alert" className="text-urgent">{error}</p>}
    </form> : member && <>
      <div className="rounded-xl border border-line bg-page p-4"><div className="flex items-center gap-3"><Avatar name={member.name} large /><div className="min-w-0 grow"><p className="wrap-anywhere font-medium">{member.email}</p><p className="mt-1 text-muted">{member.phone || 'No phone recorded'}</p></div><Badge tone={status === 'Active' ? 'good' : 'neutral'}>{status === 'Invited' && member.firstLogin ? 'Invited · must change' : status}</Badge></div>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-4 border-t border-line pt-3"><div><dt className="text-muted">Role</dt><dd className="mt-1 font-medium">{member.role}</dd></div><div><dt className="text-muted">Zones</dt><dd className="mt-1">{locationsOf(member, zones).map(id => zoneNameOf(zones, id)).join(', ') || 'No zones assigned'}</dd></div></dl></div>
      <section className="grid gap-2 rounded-xl border border-line p-4"><h3 className="font-semibold">Access by role</h3><p className="text-muted">{member.role === 'Owner' ? 'Owners have every tool, including billing and all zones.' : member.role === 'Manager' ? 'Managers can work on reviews, spots, questions, staff, and analytics in their zones.' : 'Staff can read reviews and mark them as read or resolved in their zones.'}</p></section>
      {member.firstLogin && <p className="text-muted">Must change the temporary password at first sign-in. Until then, the account is Invited.</p>}
      {issuedPassword && <div className="grid gap-2 rounded-xl border border-line p-3">
        <h3 className="font-semibold">Temporary password</h3><p className="text-muted">Available until you close this drawer. No invitation was sent.</p>
        <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 break-all">{show ? issuedPassword : '••••••••••••••••••'}</code><Button onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</Button><Button icon="copy" title={copied ? 'Copied' : 'Copy password'} onClick={async () => { try { await navigator.clipboard.writeText(issuedPassword); setCopied(true) } catch { setShow(true) } }} /></div>
        {copied && <p role="status" className="text-good">Copied</p>}
      </div>}
      {canChangeStatus && <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        {status === 'Archived' ? <Button onClick={() => transition(member.restoreStatus ?? 'Deactivated')}>Restore</Button> : <><Button onClick={() => transition(status === 'Active' ? 'Deactivated' : 'Active')}>{status === 'Active' ? 'Deactivate' : 'Reactivate'}</Button><Button onClick={() => transition('Archived')}>Archive</Button></>}
        <p className="w-full text-[11px] text-muted">Deactivated and archived members keep their history. Reviews are never deleted.</p>
      </div>}
    </>}
  </Panel>
}
