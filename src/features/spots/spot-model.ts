import type { Spot } from '../../../shared/models'

export const spotName = (spot: Spot) => spot.name || `${spot.zone} · ${spot.id.split('-').at(-1)}`

export function roomNamesFromRanges(input: string): { names: string[]; error?: string } {
  const text = input.trim()
  if (!text) return { names: [], error: 'Enter room numbers or ranges, like 101-110, 201.' }
  if (/[^0-9\s,\-–—]/.test(text)) return { names: [], error: 'Use room numbers and ranges only, like 101-110, 201.' }
  const numbers: number[] = []
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const range = part.match(/^(\d+)[-–—](\d+)$/)
    if (range) {
      const from = Number(range[1])
      const to = Number(range[2])
      if (from < 1 || to < 1 || from > 9999 || to > 9999) return { names: [], error: 'Use room numbers from 1 to 9999.' }
      if (to < from) return { names: [], error: `The range ${part} starts after it ends.` }
      if (to - from > 299) return { names: [], error: 'Add up to 300 rooms at once.' }
      for (let n = from; n <= to; n++) numbers.push(n)
    } else if (/^\d+$/.test(part)) {
      const n = Number(part)
      if (n < 1 || n > 9999) return { names: [], error: 'Use room numbers from 1 to 9999.' }
      numbers.push(n)
    } else return { names: [], error: 'Use room numbers and ranges only, like 101-110, 201.' }
  }
  const unique = [...new Set(numbers)].sort((a, b) => a - b)
  if (unique.length > 300) return { names: [], error: 'Add up to 300 rooms at once.' }
  return { names: unique.map(n => `Room ${n}`) }
}
