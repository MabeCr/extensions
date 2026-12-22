// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Who can work you on a pass: every place on the Earth that has the satellite above its horizon at some moment while it is above
// yours. At each moment the satellite is heard within a circle round the point under it, as wide as its height lets it see
// (`footprintKm`). The map draws one very faint teal circle for each of a number of moments spread evenly over your pass, and
// where they overlap they add up, so the ground is darker the more of the pass a station shares the satellite with you: how long
// they can work you is how many circles they are in. The app's own map control fills circles, so nothing new is asked of it.

import type { Pass } from "./orbit.ts"
import { footprintKm, subPoint } from "./orbit.ts"
import type { SatRec } from "./vendor/satellite.js/index.js"

/// How the area is drawn: not at all, from many circles for a smooth shading, or from a few for a lighter map that is quicker on a phone.
export type CoverageMode = "off" | "fine" | "coarse"
export const COVERAGE_MODES: CoverageMode[] = ["off", "fine", "coarse"]
export const DEFAULT_COVERAGE: CoverageMode = "fine"
/// A setting kept from 0.14.0, which had "shaded" and "area", reads as the default.
export const coverageMode = (v: unknown): CoverageMode => (COVERAGE_MODES.includes(v as CoverageMode) ? (v as CoverageMode) : DEFAULT_COVERAGE)

/// Soft teal, unlike the blue of the track and the footprint.
export const COVERAGE_RGB = "5EE0C8"

/// How many circles, and how opaque each is out of 255, so that the middle, where every one overlaps, comes to about 40%.
export const COVERAGE_STEPS: Record<Exclude<CoverageMode, "off">, { circles: number; alpha: number }> = {
  fine: { circles: 32, alpha: 4 },
  coarse: { circles: 12, alpha: 9 },
}

export interface CoverageCircle {
  id: string
  at: { lat: number; lon: number }
  km: number
  fill: string
  width: number
}

const hex = (n: number): string => n.toString(16).padStart(2, "0").toUpperCase()

/// The circles for a pass, or none when it is off or the satellite cannot be placed.
export function coverageCircles(satrec: SatRec, pass: Pass, mode: CoverageMode): CoverageCircle[] {
  if (mode === "off") return []
  const { circles, alpha } = COVERAGE_STEPS[mode]
  const out: CoverageCircle[] = []
  for (let i = 0; i < circles; i++) {
    // The middle of each of equal slices of the pass.
    const p = subPoint(satrec, pass.aos + ((pass.los - pass.aos) * (i + 0.5)) / circles)
    if (!p) continue
    out.push({ id: `cover${i}`, at: { lat: +p.lat.toFixed(2), lon: +p.lon.toFixed(2) }, km: Math.round(footprintKm(p.altKm)), fill: `#${hex(alpha)}${COVERAGE_RGB}`, width: 0 })
  }
  return out
}

const memo = new Map<string, CoverageCircle[]>()

/// The circles for a pass, worked out once: the map is drawn again every few seconds while it is open.
export function passCoverageCircles(satrec: SatRec, pass: Pass, mode: CoverageMode): CoverageCircle[] {
  if (mode === "off") return []
  const key = `${satrec.satnum}:${pass.aos}:${pass.los}:${mode}`
  if (!memo.has(key)) {
    if (memo.size >= 8) memo.delete(memo.keys().next().value!)
    memo.set(key, coverageCircles(satrec, pass, mode))
  }
  return memo.get(key)!
}
