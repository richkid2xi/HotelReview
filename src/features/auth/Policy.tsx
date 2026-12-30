import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, Checkbox } from '@/ui/workspace'

const policies = {
  terms: {
    title: 'Terms of service',
    sections: [
      ['Using Revanta', 'You can use this version to evaluate hotel feedback workflows. It is not a live guest service or a system of record. Use sample property, staff and guest information only.'],
      ['Trials and billing', 'Starting a trial does not collect money or authorize future charges. Plan changes and sample Paystack payments are simulated. Editing can be restricted after the trial ends.'],
      ['Workspace access', 'Do not reuse a real password. Team access, verification codes and password recovery are simulated. Do not give a prototype QR code to guests expecting a live service.'],
    ],
  },
  privacy: {
    title: 'Privacy notice',
    sections: [
      ['What is stored', 'The prototype stores the workspace data you enter, including sample account details, feedback and agreement status, in your current tab’s session. This is not secure production storage.'],
      ['Where it is used', 'Records are used to show the workspace, run the local review flows and record your agreement. Verification and recovery codes are displayed on screen rather than sent by email.'],
      ['Keeping information private', 'Use fictional contact details and do not enter real guest information. Exports save files to your device. Closing the tab normally ends the session; any downloaded files remain on your device.'],
    ],
  },
} as const
type PolicyKey = keyof typeof policies

export function PolicyNotices() {
  const [open, setOpen] = useState<PolicyKey>()
  return <div className="flex flex-wrap gap-2">
    {(Object.keys(policies) as PolicyKey[]).map(key => <Button key={key} onClick={() => setOpen(key)}>{policies[key].title}</Button>)}
    {open && <PolicyDialog keys={[open]} close={() => setOpen(undefined)} />}
  </div>
}

export function PolicyDialog({ keys = ['terms', 'privacy'], close, create, hotel }: { keys?: PolicyKey[]; close: () => void; create?: () => Promise<void>; hotel?: string }) {
  const titleId = useId()
  const hintId = useId()
  const modal = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const documentBody = useRef<HTMLDivElement>(null)
  const [atEnd, setAtEnd] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const combined = Boolean(create)
  const checkEnd = () => {
    const area = scroll.current
    if (area && area.scrollHeight - area.clientHeight - area.scrollTop <= 2) setAtEnd(true)
  }
  useLayoutEffect(() => {
    const dialog = modal.current
    dialog?.showModal()
    scroll.current?.focus()
    const observer = new ResizeObserver(checkEnd)
    if (scroll.current) observer.observe(scroll.current)
    if (documentBody.current) observer.observe(documentBody.current)
    checkEnd()
    return () => { observer.disconnect(); dialog?.close() }
  }, [])
  return <dialog ref={modal} aria-labelledby={titleId} aria-describedby={hintId} onCancel={e => { e.preventDefault(); if (!busy) close() }} className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border border-line bg-card text-fg shadow-2xl backdrop:bg-black/65 open:flex open:flex-col motion-safe:open:animate-[popover-in_180ms_ease-out]">
    <header className="border-b border-line px-5 py-4 sm:px-6"><h2 id={titleId} className="text-xl font-semibold tracking-tight">{combined ? 'Review the Terms and Privacy notice' : policies[keys[0]].title}</h2><p id={hintId} className="mt-1 text-muted">{combined ? `Read both notices before creating ${hotel || 'your workspace'}. No payment is collected.` : 'Information for your use of Revanta.'}</p></header>
    <div ref={scroll} data-mobile-scroll tabIndex={0} role="region" aria-label={combined ? 'Terms and Privacy text' : policies[keys[0]].title} onScroll={checkEnd} className={`min-h-0 overflow-y-auto overscroll-contain outline-offset-[-3px] ${combined ? 'max-h-[min(42dvh,21rem)]' : ''}`}>
      <div ref={documentBody} className="divide-y divide-line px-5 sm:px-6">
        {keys.map(key => <section key={key} className="grid gap-4 py-5">{combined && <h3 className="text-lg font-semibold">{policies[key].title}</h3>}{policies[key].sections.map(([title, copy]) => <div key={title}><h4 className="font-semibold">{title}</h4><p className="mt-1 leading-relaxed text-muted">{copy}</p></div>)}</section>)}
      </div>
    </div>
    <footer className="grid gap-2 border-t border-line px-5 py-4 sm:px-6">
      {combined && (atEnd ? <Checkbox checked={accepted} onChange={setAccepted}>I have reviewed and accept the Terms and Privacy notice</Checkbox> : <p role="status" className="text-muted">Scroll to the end of both notices to continue.</p>)}
      {error && <p role="alert" className="text-urgent">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2"><Button disabled={busy} onClick={close}>{combined ? 'Back' : 'Close'}</Button>{create && <Button primary disabled={!atEnd || !accepted || busy} onClick={async () => {
        if (!atEnd || !accepted || busy) return
        setBusy(true); setError('')
        try { await create() } catch (err) { setError(err instanceof Error ? err.message : 'Could not create the account. Try again.'); setBusy(false) }
      }}>{busy ? 'Creating account…' : 'Agree and create account'}</Button>}</div>
    </footer>
  </dialog>
}
