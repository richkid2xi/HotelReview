import type { ZoneDef } from '../../shared/models'

export type ZonesInput = readonly ZoneDef[] | Record<string, string> | Map<string, string> | null | undefined

export function zonesToMap(zones: ZonesInput): Record<string, string> {
  if (!zones) return {}
  if (zones instanceof Map) {
    const out: Record<string, string> = {}
    zones.forEach((value, key) => { out[key] = value })
    return out
  }
  if (Array.isArray(zones)) {
    const out: Record<string, string> = {}
    for (const zone of zones) {
      if (zone && typeof zone.id === 'string') out[zone.id] = zone.name || zone.id
    }
    return out
  }
  return { ...(zones as Record<string, string>) }
}

export function getZoneName(zoneId: string | null | undefined, zones?: ZonesInput): string {
  if (!zoneId) return 'Unassigned'
  const map = zonesToMap(zones)
  const name = map[zoneId]
  if (name && name.trim()) return name
  // If a full ZoneDef-like object was passed as zoneId, try its name.
  if (typeof zoneId === 'object') return (zoneId as { name?: string }).name || 'Unknown zone'
  return 'Unknown zone'
}