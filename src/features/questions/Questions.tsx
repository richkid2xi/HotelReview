import { useRef, useState } from 'react'
import type { FormBody, Forms, Question, QuestionType, Scope, Spot, Template, Zone, ZoneDef } from '../../../shared/models'
import { card } from '@/ui/tokens'
import { Icon } from '@/ui/Icon'
import type { IconName } from '@/ui/Icon'
import { Badge, Button, Checkbox, Empty, field, label, Panel, Select } from '@/ui/workspace'
import type { Prompt } from '@/ui/workspace'
import { GuestForm } from '@/features/guest/GuestForm'
import { zoneNameOf } from '@/features/team/permissions'
import { editorState, formStage, hotelScope, zoneScope, spotScope, zoneQuestions } from './forms'
import { blankQuestion, cloneQuestions, questionTypes } from './presets'
import { options } from './options'
import { usePhone } from '@/ui/mobile'
import { spotName } from '@/features/spots/spot-model'

const typeIcon: Record<QuestionType, IconName> = { Stars: 'star', 'Yes / no': 'check', 'Single choice': 'reviews', 'Multiple choice': 'reviews', 'Short text': 'edit' }
const showOptions: [string, string][] = [['Always', 'Always show'], ['Low', 'Only for 1–3 stars'], ['High', 'Only for 4–5 stars']]
const showLabel: Record<string, string> = { Low: 'Only 1–3 stars', High: 'Only 4–5 stars' }
const stageTone = (stage: string) => stage === 'Published' ? 'good' : stage === 'Changes' || stage === 'Draft' ? 'urgent' : 'neutral'

export function Questions({ hotel, logo, zones, spots, forms, allowedZones, readOnly, prompt, setForm, publish, reset, copy, templates, saveTemplate, removeTemplate, initialScope, onReview }: {
  hotel: string; logo?: string; zones: ZoneDef[]; spots: Spot[]; forms: Forms;
  allowedZones: readonly Zone[];
  readOnly: boolean; prompt: Prompt;
  setForm: (scope: Scope, body: FormBody, action?: string) => void;
  publish: (scope: Scope, body: FormBody) => void;
  reset: (scope: Scope) => void;
  copy: (body: FormBody, spotIds: string[], label: string) => void;
  templates: Template[];
  saveTemplate: (name: string, questions: Question[]) => void;
  removeTemplate: (id: string) => void;
  initialScope?: Scope;
  onReview?: () => void;
}) {
  const phone = usePhone()
  const visibleZones = zones.filter(zone => allowedZones.includes(zone.id))
  const [scope, setScope] = useState<Scope>(() => initialScope ?? (allowedZones.length ? zoneScope(allowedZones[0]) : hotelScope))
  const [expanded, setExpanded] = useState<string[]>(() => allowedZones.length ? [allowedZones[0]] : [])
  const [editing, setEditing] = useState<string>()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const [copyOpen, setCopyOpen] = useState(false)
  const [copyTargets, setCopyTargets] = useState<string[]>([])
  const [templateName, setTemplateName] = useState('')
  const [templateNote, setTemplateNote] = useState('')
  const editorRef = useRef<HTMLDivElement>(null)

  if (!allowedZones.length) return <Empty icon="questions">No locations assigned to your account.</Empty>

  const spot = scope.type === 'spot' ? spots.find(item => item.id === scope.id) : undefined
  const zoneId = scope.type === 'zone' ? scope.id : spot?.zone
  const current = editorState(forms, scope, spot)
  const inherited = !current.own
  const isSpot = scope.type === 'spot'
  const stage = formStage(forms, scope)
  const editable = !inherited && !readOnly
  const body = current.body
  const questions = body.questions
  const zoneBase = isSpot ? zoneQuestions(forms, spot?.zone ?? '') : []
  const labelFor = (item: Scope) => item.type === 'hotel' ? 'Hotel default' : item.type === 'zone' ? `${zoneNameOf(zones, item.id)} zone` : spotName(spots.find(entry => entry.id === item.id) ?? { id: item.id, zone: '', scans: 0, active: true })
  const name = labelFor(scope)
  const parentLabel = current.inheritedFrom ? labelFor(current.inheritedFrom) : current.live && inherited ? 'the inherited questions' : 'the parent form'
  const invalid = questions.some(q => !q.text.trim()) ? 'Add text to every question, or delete the empty question.'
    : questions.some(q => (q.type === 'Single choice' || q.type === 'Multiple choice') && options(q).length < 2) ? 'Choice questions need at least 2 options.'
      : null
  const changed = JSON.stringify(questions) !== JSON.stringify(current.published?.questions ?? null)
  const nextVersion = (current.published?.version ?? 0) + 1
  const previewQuestions = isSpot ? [...zoneBase, ...questions] : questions

  const update = (next: FormBody, action?: string) => { if (!editable) return; setForm(scope, next, action) }
  const editQuestion = (id: string, patch: Partial<Question>) => update({ questions: questions.map(q => q.id === id ? { ...q, ...patch } : q) })
  const closeEdit = () => setEditing(undefined)
  const openEdit = (q: Question) => setEditing(editing === q.id ? undefined : q.id)
  const addQuestion = () => {
    if (!editable || questions.length >= 6) return
    const q = blankQuestion()
    update({ questions: [...questions, q] }, 'Question added')
    setEditing(q.id)
    requestAnimationFrame(() => editorRef.current?.querySelector<HTMLElement>(`[data-question="${CSS.escape(q.id)}"]`))
  }
  const removeQuestion = (q: Question) => prompt({ title: 'Delete this question?', message: q.text || 'Untitled question', confirm: 'Delete', run: () => { update({ questions: questions.filter(item => item.id !== q.id) }, 'Question removed'); closeEdit() } })
  const reorder = (id: string, index: number) => {
    const from = questions.findIndex(q => q.id === id)
    if (from < 0 || from === index || index < 0 || index >= questions.length) return
    const next = [...questions]
    next.splice(index, 0, next.splice(from, 1)[0])
    update({ questions: next }, 'Questions reordered')
  }
  const customise = () => {
    if (readOnly) return
    if (isSpot) { setForm(scope, { questions: [] }, 'Spot questions added'); closeEdit(); return }
    setForm(scope, { questions: cloneQuestions(body.questions) }, `${name} customised`)
    closeEdit()
  }
  const resetScope = () => isSpot
    ? prompt({ title: `Remove ${name} spot questions?`, message: 'This spot will show only its zone questions again.', confirm: 'Remove', run: () => { reset(scope); closeEdit() } })
    : prompt({ title: `Reset ${name} to default?`, message: 'This removes its own questions. It will use the hotel default questions again.', confirm: 'Reset', run: () => { reset(scope); closeEdit() } })
  const publishScope = () => prompt({
    title: `Publish ${name}?`,
    message: `This creates version ${nextVersion} of this form. Guests who scan a spot that uses it will see the new questions. Old reviews keep their answers.`,
    confirm: 'Publish', run: () => { publish(scope, body); closeEdit() },
  })
  const useTemplate = (template: Template | 'blank') => {
    if (readOnly) return
    const next: FormBody = template === 'blank' ? { questions: [] } : { questions: cloneQuestions(template.questions) }
    const action = template === 'blank' ? 'Started from blank' : `Template used: ${template.name}`
    const apply = () => { setForm(scope, next, action); setGalleryOpen(false); closeEdit(); setEditing(undefined) }
    if (questions.length) prompt({ title: template === 'blank' ? 'Start from blank?' : `Use the ${template.name} template?`, message: 'This replaces the questions in this draft. You can edit them before publishing. Templates are copied, so later template changes do not affect this form.', confirm: template === 'blank' ? 'Start blank' : 'Use template', run: apply })
    else apply()
  }
  const saveAsTemplate = () => {
    const clean = templateName.trim()
    if (!clean) { setTemplateNote('Enter a template name.'); return }
    if (!questions.length) { setTemplateNote('Add at least one question first.'); return }
    if (questions.some(q => !q.text.trim())) { setTemplateNote('Give every question text before saving.'); return }
    saveTemplate(clean, questions)
    setTemplateName('')
    setTemplateNote(`Saved “${clean}” to your templates.`)
  }
  const openCopy = () => {
    setCopyTargets(spot ? [spot.id] : [])
    setCopyOpen(true)
  }
  const previewZone = zones.find(z => z.id === (zoneId ?? ''))?.name ?? zoneId ?? 'General'
  const previewSpot = scope.type === 'hotel' ? 'Any spot in your hotel' : name

  return <>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold tracking-tight">Guest questions</h2>
        <p className="mt-0.5 text-xs text-muted">Set questions for the hotel default or a zone. A spot shows its zone questions plus its own.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button icon="questions" onClick={() => { setTemplateNote(''); setGalleryOpen(true) }}>Templates</Button>
        {onReview && <Button icon="check" onClick={onReview}>Mark reviewed</Button>}
        {phone && <Button onClick={() => setPreviewOpen(true)}>Preview</Button>}
      </div>
    </div>

    <div className="@container/questions">
      <div className="grid items-start gap-5 @min-[760px]/questions:grid-cols-[205px_minmax(0,1fr)] @min-[1120px]/questions:grid-cols-[205px_minmax(0,1fr)_286px]">
        <aside className={`${card} p-2 @min-[760px]/questions:sticky @min-[760px]/questions:top-0`} aria-label="Forms tree">
          <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-wider text-muted/80 uppercase">Hotel</p>
          <button type="button" aria-pressed={scope.type === 'hotel'} onClick={() => { setScope(hotelScope); closeEdit() }} className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[13px] font-medium transition-colors ${scope.type === 'hotel' ? 'bg-accent-soft text-accent' : 'text-fg hover:bg-hover'}`}>
            <span className="min-w-0 flex-1 truncate">Hotel default</span>
            <span className={`shrink-0 text-[10.5px] font-medium ${stage === 'Published' ? 'text-good' : 'text-muted'}`}>{stage === 'Published' ? 'Published' : stage === 'Inherited' ? '' : stage}</span>
          </button>
          <div className="mt-2 border-t border-line/70 pt-2">
            {visibleZones.map(zone => {
              const zoneOwn = Boolean(forms[`zone:${zone.id}`])
              const list = spots.filter(item => item.zone === zone.id)
              const open = expanded.includes(zone.id)
              return <div key={zone.id}>
                <div className={`flex items-center gap-0.5 rounded-lg pr-1.5 transition-colors ${scope.type === 'zone' && scope.id === zone.id ? 'bg-accent-soft' : 'hover:bg-hover'}`}>
                  <button type="button" aria-label={`${open ? 'Collapse' : 'Expand'} ${zone.name}`} aria-expanded={open} onClick={() => setExpanded(old => open ? old.filter(id => id !== zone.id) : [...old, zone.id])} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:text-fg"><Icon name={open ? 'down' : 'right'} size={13} /></button>
                  <button type="button" aria-pressed={scope.type === 'zone' && scope.id === zone.id} onClick={() => { setScope(zoneScope(zone.id)); closeEdit() }} className={`flex min-h-8 min-w-0 flex-1 items-center gap-1.5 text-left text-[13px] font-medium ${scope.type === 'zone' && scope.id === zone.id ? 'text-accent' : 'text-fg'}`}>
                    <span className="min-w-0 flex-1 truncate">{zone.name}</span>
                  </button>
                  <span className={`shrink-0 text-[10.5px] font-medium ${zoneOwn ? 'text-accent' : 'text-muted/70'}`}>{zoneOwn ? 'Custom' : 'Inherited'}</span>
                </div>
                {open && <div className="mt-0.5 mb-1 ml-6 grid gap-0.5 border-l border-line/70 pl-1.5">
                  {list.length ? list.map(item => {
                    const own = Boolean(forms[`spot:${item.id}`])
                    const on = scope.type === 'spot' && scope.id === item.id
                    return <button key={item.id} type="button" aria-pressed={on} onClick={() => { setScope(spotScope(item.id)); closeEdit() }} className={`flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-[12.5px] transition-colors ${on ? 'bg-accent-soft font-medium text-accent' : 'text-muted hover:bg-hover hover:text-fg'}`}>
                      <span className="min-w-0 flex-1 truncate">{spotName(item)}</span>
                      <span className={`shrink-0 text-[10.5px] ${own ? 'text-accent' : 'text-muted/70'}`}>{own ? 'Own' : 'Zone'}</span>
                    </button>
                  }) : <p className="px-2 py-1 text-[11.5px] text-muted/70">No spots yet</p>}
                </div>}
              </div>
            })}
          </div>
        </aside>

        <div className="grid min-w-0 gap-4" ref={editorRef}>
          <section className={`${card} px-5 py-4`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold tracking-tight">{isSpot ? `${name} · spot questions` : name}</h2>
                  <Badge tone={stageTone(stage)}>{inherited ? (isSpot ? 'Zone only' : 'Inherited') : stage === 'Changes' ? 'Unpublished changes' : stage}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted">
                  {inherited ? (isSpot ? `Shows ${zoneBase.length} ${zoneBase.length === 1 ? 'question' : 'questions'} from the ${zoneNameOf(zones, spot?.zone ?? '')} zone.` : `Uses ${parentLabel}${current.live ? ` · version ${current.live.version}` : ''}.`) : stage === 'Published' ? `Live for guests · version ${current.published?.version}.${isSpot ? ` Plus ${zoneBase.length} zone ${zoneBase.length === 1 ? 'question' : 'questions'}.` : ''}` : stage === 'Draft' ? 'Draft only. Publish to make it live for guests.' : 'Changes are in draft. Publish to make them live.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {inherited && !readOnly && <Button primary icon={isSpot ? 'plus' : 'edit'} onClick={customise}>{isSpot ? 'Add spot questions' : 'Customise'}</Button>}
                {!inherited && scope.type !== 'hotel' && !readOnly && <Button onClick={resetScope}>{isSpot ? 'Remove spot questions' : 'Reset to default'}</Button>}
                {!inherited && !readOnly && <Button icon="copy" onClick={openCopy}>Copy to spots</Button>}
                {!inherited && !readOnly && <Button primary disabled={Boolean(invalid) || !changed || (questions.length === 0 && stage !== 'Published')} title={invalid ?? (questions.length === 0 && !changed ? 'Add a spot question first.' : undefined)} onClick={publishScope}>{stage === 'Published' ? 'Published' : 'Publish'}</Button>}
              </div>
            </div>
            {inherited && <p className="mt-3 flex items-start gap-2 rounded-lg bg-hover/60 px-3 py-2 text-xs text-muted"><Icon name="questions" size={13} /><span>{isSpot ? <>This spot shows the <strong className="font-medium text-fg">{zoneNameOf(zones, spot?.zone ?? '')}</strong> zone questions. Select <strong className="font-medium text-fg">Add spot questions</strong> to ask something extra here.</> : <>This zone uses the hotel default questions. Select <strong className="font-medium text-fg">Customise</strong> to edit a copy for this zone.</>}</span></p>}
            {!inherited && invalid && (questions.length || stage !== 'Draft') && <p role="status" className="mt-3 flex items-center gap-2 rounded-lg bg-urgent/8 px-3 py-2 text-xs text-urgent ring-1 ring-inset ring-urgent/20"><Icon name="alert" size={13} />{invalid}</p>}
          </section>

          <section className={`${card} flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-3`} aria-label="Locked field">
            <h3 className="text-[11px] font-semibold tracking-wider text-muted/80 uppercase">Always included</h3>
            <p className="inline-flex items-center gap-1.5 text-[13px] text-fg"><Icon name="star" size={13} />Overall star rating <span className="text-muted">· 1–5 · first and locked</span></p>
          </section>

          <section className="min-w-0" aria-label="Questions">
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 px-1">
              <h2 className="text-[15px] font-semibold">Questions</h2>
              <span className="text-xs text-muted">{questions.length} of 6 suggested</span>
            </div>
            {questions.length ? <ol className="grid gap-2">
              {questions.map((q, index) => {
                const open = editing === q.id && editable
                return <li key={q.id} data-question={q.id} className={`${card} overflow-hidden transition-shadow duration-200 ${open ? 'ring-accent/60' : 'hover:ring-chart/50'}`}>
                  <div className="flex items-center gap-2.5 px-3.5 py-3">
                    <span className="grid size-6 shrink-0 place-items-center rounded-md bg-pop text-[11.5px] font-medium text-muted tabular-nums">{index + 1}</span>
                    <button type="button" disabled={!editable} aria-expanded={open} onClick={() => openEdit(q)} className="min-w-0 flex-1 text-left disabled:cursor-default">
                      <span className="block break-words text-[13.5px] font-medium text-fg">{q.text || 'Untitled question'}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
                        <span className="inline-flex items-center gap-1 rounded-md bg-hover/80 px-1.5 py-0.5 font-medium"><Icon name={typeIcon[q.type]} size={11} />{q.type}</span>
                        {q.required && <span className="font-medium text-accent">Required</span>}
                        {q.show !== 'Always' && <span>{showLabel[q.show]}</span>}
                      </span>
                    </button>
                    {editable && <div className="flex shrink-0 items-center gap-0.5">
                      <button type="button" aria-label={`Move question ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => reorder(q.id, index - 1)} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg disabled:opacity-30"><Icon name="up" size={14} /></button>
                      <button type="button" aria-label={`Move question ${index + 1} down`} title="Move down" disabled={index === questions.length - 1} onClick={() => reorder(q.id, index + 1)} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-hover hover:text-fg disabled:opacity-30"><Icon name="down" size={14} /></button>
                      <button type="button" aria-label={open ? `Close editor for question ${index + 1}` : `Edit question ${index + 1}`} title={open ? 'Close' : 'Edit'} onClick={() => openEdit(q)} className={`grid size-8 place-items-center rounded-lg hover:bg-hover ${open ? 'bg-accent-soft text-accent' : 'text-muted hover:text-fg'}`}><Icon name={open ? 'check' : 'edit'} size={14} /></button>
                    </div>}
                  </div>
                  {open && <div className="grid gap-4 border-t border-line/70 bg-pop/30 px-4 py-4">
                    <label className={label}>Question<input autoFocus placeholder="e.g. Was your room clean?" value={q.text} onChange={e => editQuestion(q.id, { text: e.target.value })} className={field} /></label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className={label}><span>Answer type</span><Select name="Answer type" value={q.type} options={questionTypes.map(type => [type, type] as [string, string])} onChange={value => editQuestion(q.id, { type: value as QuestionType })} /></div>
                      <div className={label}><span>Show this question</span><Select name="Show this question" value={q.show} options={showOptions} onChange={value => editQuestion(q.id, { show: value as Question['show'] })} /></div>
                    </div>
                    {(q.type === 'Single choice' || q.type === 'Multiple choice') && <label className={label}>Options (comma separated)<input placeholder="e.g. Air conditioning, Hot water, Wi-Fi" value={q.options.join(', ')} onChange={e => editQuestion(q.id, { options: e.target.value.split(',').map(option => option.trim()) })} className={field} /><span className="text-[11px] font-normal text-muted">At least 2 options are required.</span></label>}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <Checkbox checked={q.required} onChange={required => editQuestion(q.id, { required })}>Required</Checkbox>
                      <div className="flex items-center gap-2">
                        <Button icon="trash" onClick={() => removeQuestion(q)}>Delete</Button>
                        <Button primary onClick={closeEdit}>Done</Button>
                      </div>
                    </div>
                  </div>}
                </li>
              })}
            </ol> : <div className={`${card} px-5 py-7 text-center text-[13px] text-muted`}>{inherited ? (isSpot ? 'No spot questions yet. Select Add spot questions to start.' : 'This inherited form has no questions yet.') : isSpot ? 'No spot questions yet. Add a question to ask something extra at this spot.' : 'No questions yet. Guests will see only the overall star rating, comment, and contact.'}</div>}
            {editable && <button type="button" disabled={questions.length >= 6} title={questions.length >= 6 ? '6 questions is the suggested maximum.' : undefined} onClick={addQuestion} className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line text-[13px] font-medium text-muted transition-colors hover:border-accent/50 hover:bg-card hover:text-fg disabled:cursor-not-allowed disabled:opacity-50">
              <Icon name="plus" size={15} />{questions.length >= 6 ? '6 questions added' : 'Add question'}
            </button>}
            {!inherited && readOnly && <p className="mt-2 px-1 text-xs text-muted">This workspace is read-only. Forms cannot be changed now.</p>}
          </section>
        </div>

        <aside className="hidden @min-[1120px]/questions:sticky @min-[1120px]/questions:top-0 @min-[1120px]/questions:block" aria-label="Phone preview">
          <div className="mb-2.5 flex items-center justify-between px-1">
            <h3 className="text-[11px] font-semibold tracking-wider text-muted/80 uppercase">Live preview</h3>
            <span className="truncate text-[11px] text-muted">{name}</span>
          </div>
          <div className="mx-auto max-w-[286px] rounded-[26px] border-[5px] border-line/80 bg-page p-2.5 shadow-lg">
            <div className="mx-auto mb-2.5 h-1 w-12 rounded-full bg-line" aria-hidden="true" />
            <GuestForm key={`${name}-${JSON.stringify(previewQuestions)}`} hotel={hotel} logo={logo} spotName={previewSpot} zone={previewZone} questions={previewQuestions} preview />
          </div>
        </aside>
      </div>
    </div>

    {phone && previewOpen && <Panel title="Guest preview" eyebrow={name} close={() => setPreviewOpen(false)}><div className="mx-auto w-full max-w-md"><GuestForm key={JSON.stringify(previewQuestions)} hotel={hotel} logo={logo} spotName={previewSpot} zone={previewZone} questions={previewQuestions} preview /></div></Panel>}

    {galleryOpen && <Panel title="Templates" eyebrow="Questions" icon="questions" close={() => setGalleryOpen(false)}>
      <p className="text-muted">Use a template to start this form. Templates are copied, so editing here does not change the template.</p>
      <div className="grid gap-2">
        {templates.map(template => <div key={template.id} className="flex items-center gap-3 rounded-xl border border-line px-3.5 py-3">
          <div className="min-w-0 flex-1"><p className="truncate text-[13.5px] font-medium">{template.name}{!template.builtin && <span className="ml-2 text-[11px] font-normal text-muted">Your template</span>}</p><p className="text-xs text-muted">{template.questions.length} {template.questions.length === 1 ? 'question' : 'questions'}</p></div>
          {!readOnly && <Button onClick={() => useTemplate(template)}>Use</Button>}
          {!template.builtin && !readOnly && <button type="button" aria-label={`Delete template ${template.name}`} title="Delete template" onClick={() => prompt({ title: `Delete template “${template.name}”?`, message: 'Forms that already use it are not changed.', confirm: 'Delete', run: () => removeTemplate(template.id) })} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-urgent/10 hover:text-urgent"><Icon name="trash" size={15} /></button>}
        </div>)}
      </div>
      {!readOnly && <div className="grid gap-2 rounded-xl border border-line p-3.5">
        <Button onClick={() => useTemplate('blank')}>Start blank</Button>
        <div className="border-t border-line pt-3">
          <h3 className="font-semibold">Save this form as a template</h3>
          <p className="mt-0.5 text-xs text-muted">Reuse these {questions.length} {questions.length === 1 ? 'question' : 'questions'} for other zones or spots.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2"><input aria-label="Template name" placeholder="e.g. Deluxe room" value={templateName} maxLength={40} onChange={e => { setTemplateName(e.target.value); setTemplateNote('') }} className={`${field} min-w-0 flex-1`} /><Button icon="plus" onClick={saveAsTemplate}>Save</Button></div>
          {templateNote && <p className="mt-1.5 text-xs text-muted" role="status">{templateNote}</p>}
        </div>
      </div>}
    </Panel>}

    {copyOpen && <Panel title="Copy form to spots" eyebrow={name} icon="copy" close={() => setCopyOpen(false)} footer={<Button primary disabled={readOnly || !copyTargets.length} onClick={() => { const chosen = copyTargets; setCopyOpen(false); prompt({ title: chosen.length === 1 ? 'Copy this form to 1 spot?' : `Copy this form to ${chosen.length} spots?`, message: 'Each chosen spot gets its own copy of these questions. It replaces their current spot form.', confirm: 'Copy form', run: () => copy(body, chosen, chosen.length === 1 ? 'Form copied to 1 spot' : `Form copied to ${chosen.length} spots`) }) }}>Copy to {copyTargets.length || 'selected'} {copyTargets.length === 1 ? 'spot' : 'spots'}</Button>}>
      <p className="text-muted">Choose the spots that should use this form. Each spot gets a copy that you can edit on its own later.</p>
      {visibleZones.map(zone => {
        const list = spots.filter(item => item.zone === zone.id)
        if (!list.length) return null
        return <fieldset key={zone.id}>
          <legend className="mb-1 text-xs font-semibold tracking-wider text-muted/80 uppercase">{zone.name}</legend>
          <div className="grid grid-cols-2 gap-x-2">
            {list.map(item => <Checkbox key={item.id} checked={copyTargets.includes(item.id)} onChange={on => setCopyTargets(old => on ? [...old, item.id] : old.filter(id => id !== item.id))}>{spotName(item)}</Checkbox>)}
          </div>
        </fieldset>
      })}
    </Panel>}
  </>
}
