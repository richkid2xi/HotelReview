import { permissions } from '../../../shared/models'
import type { Member, MemberStatus, Permission, Role, Zone, ZoneDef } from '../../../shared/models'

export const statusOf = (member: Member): MemberStatus => member.status
export const allPermissions = Object.keys(permissions) as Permission[]
/** Roles decide access. There are no permission toggles. Billing is for owners only. */
export const defaultGrants = (role: Role): Permission[] =>
  role === 'Owner' ? allPermissions
    : role === 'Manager' ? ['reviews', 'spots', 'questions', 'analytics', 'team']
      : ['reviews']
export const grantsOf = (member: Member): Permission[] => defaultGrants(member.role)
export const allows = (member: Member, permission: Permission) =>
  permission === 'billing' ? member.role === 'Owner' : grantsOf(member).includes(permission)
export const locationsOf = (member: Member, zones: ZoneDef[]): Zone[] =>
  member.role === 'Owner' ? zones.map(zone => zone.id) : member.zones
export const logMember = (m: Member, label: string, actor: string): Member => ({ ...m, activity: [{ at: new Date().toISOString(), label, actor }, ...(m.activity ?? [])] })
export const zoneNameOf = (zones: readonly ZoneDef[], id: Zone) => zones.find(zone => zone.id === id)?.name ?? 'Unknown zone'
export const zoneIdFromName = (name: string) => name.trim()
