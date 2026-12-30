// Explicit size records (art review and appearance mockup) carry their own unit enum.
// This helper changes the displayed numbers, never the meaning of an entered size.
import { CM_PER_INCH, measurementMode } from './units.js'

const mmPerUnit = Object.freeze({ in: CM_PER_INCH * 10, cm: 10, mm: 1 })
export const defaultArtSizeUnit = preference => measurementMode(preference) === 'metric' ? 'cm' : 'in'
export function convertArtSizeValue(raw, from, to) {
  if (raw === undefined || raw === null || raw === '' || from === to) return raw ?? ''
  if (!Object.hasOwn(mmPerUnit, from) || !Object.hasOwn(mmPerUnit, to)) return raw
  const n = Number(raw)
  if (!Number.isFinite(n)) return raw
  return String(Number((n * mmPerUnit[from] / mmPerUnit[to]).toPrecision(15)))
}
export function displayedArtSize({ width, height, units }, preference) {
  const target = units === 'in' && defaultArtSizeUnit(preference) === 'cm' ? 'cm' : units
  return { width: convertArtSizeValue(width, units, target), height: convertArtSizeValue(height, units, target), units: target }
}
