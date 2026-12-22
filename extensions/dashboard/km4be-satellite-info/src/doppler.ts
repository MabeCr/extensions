// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// The one Doppler calculation: given how fast the satellite is closing or opening and the frequency at the satellite being
// listened to, where the downlink is heard and where the uplink has to be sent. Doppler tracking tunes the radio with it, and
// the readout in the sky plot's corners, live and while scrubbing, writes it, so the two always say the same thing.

import type { Link, Satellite } from "./data.ts"
import { downlinkDoppler, uplinkDoppler } from "./orbit.ts"

/// Whether a link's range is a band a transponder could be: above zero, low to high, and
/// no wider than half again its own bottom. The Ham2K list is kept by hand and has had a
/// downlink of 145.825–435.88 MHz, whose center is a frequency nothing transmits on; a
/// figure like that is left out, not tuned to.
export const plausible = (l: Link): boolean => l.lowerMHz > 0 && l.upperMHz >= l.lowerMHz && l.upperMHz <= l.lowerMHz * 1.5

export const middle = (l: Link): number => (l.lowerMHz + l.upperMHz) / 2

/// Whether the list says a linear transponder inverts: only when it says so outright, not of one of several modes.
export const inverting = (satellite: Satellite): boolean => satellite.modulation === "linear" && /^\s*inverting\b/i.test(satellite.info.inversion ?? "")

/// The downlink and uplink that Doppler is worked out for: the first of each that the list has plausibly.
export function linksOf(satellite: Satellite): { down?: Link; up?: Link } {
  return { down: satellite.downlinks.find(plausible), up: satellite.uplinks.find(plausible) }
}

/// Where to send, at the satellite, for it to be heard on `downMHz` at the satellite. On a linear transponder that is
/// the same place in the uplink's band, counted from the bottom or, inverting, from the top; elsewhere the uplink's middle.
export function uplinkFor(satellite: Satellite, down: Link, up: Link, downMHz: number): number {
  if (satellite.modulation !== "linear" || up.lowerMHz === up.upperMHz || down.lowerMHz === down.upperMHz) return middle(up)
  const along = inverting(satellite) ? down.upperMHz - downMHz : downMHz - down.lowerMHz
  return Math.min(up.upperMHz, Math.max(up.lowerMHz, up.lowerMHz + along))
}

/// A frequency to tune to or send on right now, and how far the Doppler shift has moved it from the frequency at the satellite.
export interface LiveShift {
  mhz: number
  /// Positive when above the frequency at the satellite.
  kHz: number
}

/// Where the downlink is heard and the uplink must go, with the satellite closing at `rangeRateKmS` (negative) or opening
/// (positive), for a station listening to `downAtSatellite` MHz at the satellite: the middle of the downlink unless the
/// operator has tuned elsewhere. The uplink is the matching place through the transponder.
export function dopplerPair(satellite: Satellite, rangeRateKmS: number, downAtSatellite?: number | null): { down?: LiveShift; up?: LiveShift } {
  const { down, up } = linksOf(satellite)
  const shift = (atSatellite: number, mhz: number): LiveShift => ({ mhz, kHz: (mhz - atSatellite) * 1000 })
  const downAt = down ? (downAtSatellite ?? middle(down)) : null
  const upAt = up ? (down && downAt !== null ? uplinkFor(satellite, down, up, downAt) : middle(up)) : null
  return {
    ...(downAt !== null ? { down: shift(downAt, downlinkDoppler(downAt, rangeRateKmS)) } : {}),
    ...(upAt !== null ? { up: shift(upAt, uplinkDoppler(upAt, rangeRateKmS)) } : {}),
  }
}

/// A frequency for the readouts, to the 10 Hz that tracking tunes to.
export const freqText = (mhz: number): string => mhz.toFixed(5)
