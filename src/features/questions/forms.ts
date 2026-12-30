import type { FormBody, FormVersion, Forms, Question, Scope, Spot, StoredForm, Zone } from '../../../shared/models'
import { defaultHotelBody } from './presets'

export const formKey = (scope: Scope) => scope.type === 'hotel' ? 'hotel' : `${scope.type}:${scope.id}`

export const hotelScope: Scope = { type: 'hotel' }
export const zoneScope = (id: Zone): Scope => ({ type: 'zone', id })
export const spotScope = (id: string): Scope => ({ type: 'spot', id })

export function parentScope(scope: Scope, spot?: Spot): Scope | undefined {
  if (scope.type === 'spot') {
    const found = spot?.zone ?? undefined
    return found ? { type: 'zone', id: found } : { type: 'hotel' }
  }
  if (scope.type === 'zone') return { type: 'hotel' }
  return undefined
}

export function ownForm(forms: Forms, scope: Scope): StoredForm | undefined {
  return forms[formKey(scope)]
}

/** Questions a zone inherits: its own published form, else the hotel default. */
export function zoneQuestions(forms: Forms, zone: Zone): Question[] {
  return forms[formKey(zoneScope(zone))]?.published?.questions ?? forms.hotel?.published?.questions ?? defaultHotelBody().questions
}

/** The live (published) question list. A spot shows its zone's questions plus its own. */
export function publishedQuestions(forms: Forms, scope: Scope, spot?: Spot): Question[] {
  if (scope.type === 'hotel') return forms.hotel?.published?.questions ?? defaultHotelBody().questions
  if (scope.type === 'zone') return zoneQuestions(forms, scope.id)
  const base = zoneQuestions(forms, spot?.zone ?? '')
  const own = forms[formKey(scope)]?.published?.questions ?? []
  return [...base, ...own]
}

export function publishedVersion(forms: Forms, scope: Scope, spot?: Spot): FormVersion | undefined {
  if (scope.type === 'spot') {
    const parent = parentScope(scope, spot)
    return forms[formKey(scope)]?.published ?? (parent ? publishedVersion(forms, parent, spot) : undefined)
  }
  if (scope.type === 'zone') return forms[formKey(scope)]?.published ?? forms.hotel?.published
  return forms.hotel?.published
}

/** What the editor shows for a scope. A spot edits only its own extra questions. */
export function editorState(forms: Forms, scope: Scope, spot?: Spot): {
  own?: StoredForm; body: FormBody; published?: FormVersion; inheritedFrom?: Scope; live?: FormVersion
} {
  const own = ownForm(forms, scope)
  if (own) return { own, body: own.draft, published: own.published }
  if (scope.type === 'spot') {
    const parent = parentScope(scope, spot)
    return { body: { questions: [] }, inheritedFrom: parent, live: parent ? publishedVersion(forms, parent, spot) : undefined }
  }
  if (scope.type === 'hotel') return { body: defaultHotelBody() }
  const live = forms.hotel?.published
  return { body: { questions: live?.questions ?? defaultHotelBody().questions }, inheritedFrom: hotelScope, live }
}

export type FormStage = 'Inherited' | 'Draft' | 'Published' | 'Changes'

export function formStage(forms: Forms, scope: Scope): FormStage {
  const own = ownForm(forms, scope)
  if (!own) return 'Inherited'
  if (!own.published) return 'Draft'
  return JSON.stringify(own.draft.questions) === JSON.stringify(own.published.questions) ? 'Published' : 'Changes'
}

export const scopeLabel = (scope: Scope, zoneName?: string, spotName?: string) =>
  scope.type === 'hotel' ? 'Hotel default' : scope.type === 'zone' ? `${zoneName ?? scope.id} zone` : spotName ?? scope.id
