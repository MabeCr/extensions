// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What each station sends in the ARRL 10-Meter Contest, and which it is.
//
// "All stations send a signal report. W/VE stations, including Alaska and
// Hawaii send their state or province. (District of Columbia stations send
// "DC".) Mexican stations send their state or province. DX stations send a
// serial number. Maritime mobile stations send their ITU Region (1, 2 or 3)."
// (rules v2.0, Exchange and 4.2–4.4)
//
// The states, provinces and Mexican states are the multipliers, and checked
// against the ARRL's own lists (contests.arrl.org/contestmultipliers.php): the
// 50 states and DC, Canada's 14 — Labrador (LB) counted apart from
// Newfoundland and Labrador (NF), "plus Labrador" (5.2.2) — and Mexico's 32.
//
// INLINE DATA. A scorer is synchronous and a host call is not, so these could
// not live behind `dbLookupSelectAll`.
//
// Separate from index.ts so these can be unit-tested: index.ts calls
// `defineExtension` at import time.

import type { JSONValue } from "@ham2k/extension-sdk"
import { annotateCallAgainstCountryFile } from "@ham2k/extension-sdk"
import { parseCallsign } from "@ham2k/lib-callsigns"

export const US_STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DC: 'District of Columbia', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii',
  ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
  MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}

export const CANADIAN_PROVINCES: Record<string, string> = {
  AB: 'Alberta', BC: 'British Columbia', LB: 'Labrador', MB: 'Manitoba', NB: 'New Brunswick',
  NF: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories', NU: 'Nunavut',
  ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon',
}

export const MEXICAN_STATES: Record<string, string> = {
  AGS: 'Aguascalientes', BAC: 'Baja California', BCS: 'Baja California Sur', CAM: 'Campeche',
  CHI: 'Chiapas', CHH: 'Chihuahua', CMX: 'Ciudad de México', COA: 'Coahuila', COL: 'Colima',
  DGO: 'Durango', EMX: 'Estado de México', GTO: 'Guanajuato', GRO: 'Guerrero', HGO: 'Hidalgo',
  JAL: 'Jalisco', MIC: 'Michoacán', MOR: 'Morelos', NAY: 'Nayarit', NLE: 'Nuevo León', OAX: 'Oaxaca',
  PUE: 'Puebla', QRO: 'Querétaro', QUI: 'Quintana Roo', SLP: 'San Luis Potosí', SIN: 'Sinaloa',
  SON: 'Sonora', TAB: 'Tabasco', TAM: 'Tamaulipas', TLX: 'Tlaxcala', VER: 'Veracruz', YUC: 'Yucatán',
  ZAC: 'Zacatecas',
}

/// Every location a W/VE or Mexican station may send, and every one of them a
/// multiplier.
export const ALL_LOCATIONS: Record<string, string> = { ...US_STATES, ...CANADIAN_PROVINCES, ...MEXICAN_STATES }

/// The codes an operator types for a location the ARRL spells otherwise:
/// ADIF and Canada Post write Newfoundland and Labrador as NL.
const ALIASES: Record<string, string> = { NL: 'NF' }

/// A location as sent or received, if it is one of the 97; '' otherwise.
export function normalizeLocation(value: JSONValue | undefined): string {
  const code = (typeof value === 'string' ? value : '').trim().toUpperCase()
  const known = ALIASES[code] ?? code
  return known in ALL_LOCATIONS ? known : ''
}

/// What kind of station [call] is, which decides what it sends:
///
///   * `wve` — the US, Alaska and Hawaii ("operate as US stations and not DX
///     stations", 4.2) and Canada: a state or province;
///   * `xe` — Mexico: a Mexican state;
///   * `mm` — maritime mobile: an ITU region;
///   * `dx` — everyone else, US possessions such as KP4 included: a serial.
///
/// "Call signs must indicate the DXCC entity of operation" (6.3), so the
/// country file's reading of the call is the station's. A call the country
/// file cannot place is not assumed foreign.
export type StationKind = 'wve' | 'xe' | 'mm' | 'dx'

const WVE_ENTITIES = new Set(['K', 'KL', 'KH6', 'VE'])

export function kindOf(call: string): StationKind {
  const upper = call.trim().toUpperCase()
  if (/\/MM$/.test(upper)) return 'mm'
  const entity = entityOf(upper)
  if (!entity || WVE_ENTITIES.has(entity)) return 'wve'
  if (entity === 'XE') return 'xe'
  return 'dx'
}

/// Whether a station of [kind] sends a state or province.
export function sendsLocation(kind: StationKind): boolean {
  return kind === 'wve' || kind === 'xe'
}

/// The DXCC entity [call] is in, as the country file names it (`F`, `JA`,
/// `KP4`), or '' where it cannot place it.
export function entityOf(call: string): string {
  return String(annotateCallAgainstCountryFile(call).entityPrefix ?? '')
}

/// An ITU region as sent: 1, 2 or 3; '' otherwise.
export function normalizeRegion(value: JSONValue | undefined): string {
  const digits = String(value ?? '').trim()
  return /^[123]$/.test(digits) ? digits : ''
}

/// A serial as sent: digits, without leading zeros; '' otherwise.
export function normalizeSerial(value: JSONValue | undefined): string {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 ? String(value) : ''
  const digits = String(value ?? '').trim()
  return /^\d+$/.test(digits) && Number(digits) > 0 ? String(parseInt(digits, 10)) : ''
}

/// The location each prefix names outright: Canada's provinces by their
/// prefixes, and Alaska and Hawaii by their entities. A US or Mexican call
/// area names no one state.
const PREFIX_LOCATION: Record<string, string> = {
  VE1: 'NS', VA1: 'NS', VE2: 'QC', VA2: 'QC', VE3: 'ON', VA3: 'ON', VE4: 'MB', VA4: 'MB',
  VE5: 'SK', VA5: 'SK', VE6: 'AB', VA6: 'AB', VE7: 'BC', VA7: 'BC', VE8: 'NT', VE9: 'NB',
  VO1: 'NF', VO2: 'LB', VY0: 'NU', VY1: 'YT', VY2: 'PE',
}
const ENTITY_LOCATION: Record<string, string> = { KL: 'AK', KH6: 'HI' }

/// The location [call] names by itself, or ''. A call moved to another call
/// area (KL7ABC/6) names none: the country file still reads it as Alaska.
export function prefixLocation(call: string): string {
  const upper = call.trim().toUpperCase()
  if (!upper) return ''
  const entity = entityOf(upper)
  const parsed = parseCallsign(upper)
  if (entity === 'VE') return PREFIX_LOCATION[String(parsed.prefix ?? '')] ?? ''
  const location = ENTITY_LOCATION[entity]
  if (!location) return ''
  const home = parseCallsign(String(parsed.baseCall ?? upper)).digit
  return parsed.digit === home ? location : ''
}

/// The locations a station of [call]'s country may send: the US states for a
/// US, Alaskan or Hawaiian call, the provinces for a Canadian one, the
/// Mexican states for a Mexican one. A call the country file cannot place may
/// send any of them.
export function locationsFor(call: string): Record<string, string> {
  const entity = entityOf(call)
  if (entity === 'VE') return CANADIAN_PROVINCES
  if (entity === 'XE') return MEXICAN_STATES
  if (WVE_ENTITIES.has(entity)) return US_STATES
  return ALL_LOCATIONS
}

/// [value] as a location [call]'s station may send, or ''. `MA` from W1AW is
/// Massachusetts; from XE2ABC it is no Mexican state.
export function locationFor(call: string, value: JSONValue | undefined): string {
  const location = normalizeLocation(value)
  return location in locationsFor(call) ? location : ''
}

/// Newfoundland and Labrador as [call] would send it: `LB` from a Labrador
/// call (VO2), which the ARRL counts apart, else `NF`. Every other location
/// as it is. A profile's section and a lookup's state both say only `NL`.
export function provinceFor(call: string, location: string): string {
  return location === 'NF' && prefixLocation(call) === 'LB' ? 'LB' : location
}

/// The location a lookup places [their] station in, where it is one it may
/// send: a US state or Canadian province as the lookup writes it.
export function lookupLocation(their: Record<string, JSONValue>): string {
  const guess = (their.guess as Record<string, JSONValue>) ?? {}
  const call = typeof their.call === 'string' ? their.call : ''
  const state = typeof their.state === 'string' && their.state.trim() ? their.state : guess.state
  return provinceFor(call, call ? locationFor(call, state) : normalizeLocation(state))
}

/// ADIF's STATE for a location the ARRL spells its own way: Labrador and
/// Newfoundland and Labrador are both NL there.
export function adifState(location: string): string {
  return location === 'NF' || location === 'LB' ? 'NL' : location
}
