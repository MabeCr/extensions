// Reading a contact the way the satellite awards need it: whether it went
// through a satellite and which one, the transponder kind, both stations'
// grids, the other station's state, call area, entity and continent, and how
// well it is confirmed. Every function here reads one contact and nothing
// else, because a chasing program's claims must be a pure function of the
// contact (the app asks about spots and drafts too).

import { parseCallsign } from "@ham2k/lib-callsigns"
import { DXCC_BY_CODE } from "@ham2k/lib-dxcc-data"
import { locationToGrid4 } from "@ham2k/lib-geo-tools"
import { entityForCall } from "@ham2k/extension-sdk"
import type { JSONValue, QsoClaim } from "@ham2k/extension-sdk"

export type Qso = Record<string, JSONValue>
export type Side = Record<string, JSONValue>

export function obj(value: JSONValue | undefined): Record<string, JSONValue> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {}
}

export function str(value: JSONValue | undefined): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function num(value: JSONValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

/// A contact that is a real, live contact with a call on both sides.
export function isContact(qso: Qso): boolean {
  if (qso.band === "event" || qso.deleted === true) return false
  return !!str(obj(qso.their).call) && !!str(obj(qso.our).call)
}

/// The satellite a contact went through, from the Satellites activity's
/// reference (`SO-50/145.85/fm`, or a bare `AO-7` from an ADIF import).
export interface SatelliteUse {
  name: string
  transponder?: "fm" | "linear" | "digital"
}

export function satelliteOf(qso: Qso): SatelliteUse | undefined {
  if (!Array.isArray(qso.refs)) return undefined
  for (const ref of qso.refs) {
    const r = obj(ref)
    if (r.type !== "satellite") continue
    const code = str(r.ref)
    if (!code) continue
    const [name, , kind] = code.split("/")
    const lower = kind?.toLowerCase()
    const transponder = lower === "fm" || lower === "linear" || lower === "digital" ? lower : undefined
    return { name: name!.toUpperCase(), ...(transponder ? { transponder } : {}) }
  }
  return undefined
}

/// The Rover award scores a grid by the kind of transponder: FM 1, linear 2,
/// digital 3. The satellite reference says which when it was picked from the
/// app's list; otherwise the contact's mode decides.
export type TransponderKind = "FM" | "LINEAR" | "DIGITAL"

const VOICE_LINEAR = new Set(["SSB", "USB", "LSB", "CW", "AM"])

export function transponderKindOf(qso: Qso, sat: SatelliteUse): TransponderKind | undefined {
  if (sat.transponder === "fm") return "FM"
  if (sat.transponder === "linear") return "LINEAR"
  if (sat.transponder === "digital") return "DIGITAL"
  const mode = str(qso.mode)?.toUpperCase()
  if (!mode) return undefined
  if (mode === "FM") return "FM"
  if (VOICE_LINEAR.has(mode)) return "LINEAR"
  return "DIGITAL"
}

/// Satellites that are not in low earth orbit. The South Africa award counts
/// LEO satellites only, and names AO-10, AO-13 and AO-40 as not counting;
/// QO-100 is geostationary.
const NOT_LEO = new Set(["AO-10", "AO-13", "AO-40", "QO-100", "ES'HAIL-2", "P4-A"])

export function isLeo(sat: SatelliteUse): boolean {
  return !NOT_LEO.has(sat.name)
}

const GRID4 = /^[A-R]{2}[0-9]{2}$/

function square(text: string | undefined): string | undefined {
  const four = text?.slice(0, 4).toUpperCase()
  return four && GRID4.test(four) ? four : undefined
}

/// Every 4-character grid a grid field names. A station on a grid line sends
/// two or four (`EM12/EM13`, `EM12,EM13,EM22,EM23`), and a contact with it
/// counts for each.
export function gridsIn(text: string | undefined): string[] {
  if (!text) return []
  const grids = text.split(/[\s,/;]+/).map(square).filter((grid): grid is string => !!grid)
  return [...new Set(grids)]
}

/// The grids the other station was in, as sent: what the contact records.
/// A lookup's grid is the station's home, often not where a satellite
/// operator is, so it counts only as a guess.
export function theirGrids(their: Side): { grids: string[]; guess?: boolean } {
  const own = gridsIn(str(their.grid))
  if (own.length) return { grids: own }
  const guessed = gridsIn(str(obj(their.guess).grid))
  return guessed.length ? { grids: guessed, guess: true } : { grids: [] }
}

/// The grids we were in: the contact's own grid field (several on a line),
/// else its coordinate.
export function ourGrids(our: Side): string[] {
  const own = gridsIn(str(our.grid))
  if (own.length) return own
  const lat = num(our.lat)
  const lon = num(our.lon)
  const fromCoords = lat != null && lon != null ? square(locationToGrid4(lat, lon)) : undefined
  return fromCoords ? [fromCoords] : []
}

/// A holder is the base call, so KM4BE and KM4BE/P share one checklist.
export function baseCall(call: string): string {
  const upper = call.trim().toUpperCase()
  return parseCallsign(upper).baseCall || upper
}

export function holderOf(side: Side): string | undefined {
  const call = str(side.call)
  return call ? baseCall(call) : undefined
}

function storedCode(side: Side): number | undefined {
  return typeof side.dxccCode === "number" ? side.dxccCode : undefined
}

/// ADIF's entity 0 is "none": maritime and aeronautical mobile.
const NO_ENTITY = 0
const MOBILE_IN_NO_ENTITY = /\/(MM|AM)\d?(\/|$)/i

/// The entity the other station was in: the contact's own record, then the
/// lookup's, then the callsign's. A lookup's answer the callsign disagrees
/// with is a guess.
export function theirEntity(their: Side): { code?: number; guess?: boolean } {
  const call = str(their.call)?.toUpperCase()
  if (!call) return {}
  if (storedCode(their) === NO_ENTITY || MOBILE_IN_NO_ENTITY.test(call)) return {}
  const fromCall = entityForCall(call).dxccCode
  const stored = storedCode(their)
  const code = stored ?? storedCode(obj(their.guess)) ?? fromCall
  if (code == null || code === NO_ENTITY) return {}
  return { code, ...(stored == null && code !== fromCall ? { guess: true } : {}) }
}

export function entityName(code: number): string | undefined {
  return DXCC_BY_CODE[code]?.name
}

export const STATE_NAMES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
}

export const USA = 291
export const ALASKA = 6
export const HAWAII = 110
export const CANADA = 1

/// The US state the other station was in, DC included (WAS folds it into
/// Maryland itself). Alaska and Hawaii are their own entities.
export function theirState(their: Side, entity: { code?: number; guess?: boolean }): { state: string; guess?: boolean } | undefined {
  if (entity.code === ALASKA) return { state: "AK", ...(entity.guess ? { guess: true } : {}) }
  if (entity.code === HAWAII) return { state: "HI", ...(entity.guess ? { guess: true } : {}) }
  if (entity.code !== USA) return undefined
  const own = str(their.state)?.toUpperCase()
  const code = own ?? str(obj(their.guess).state)?.toUpperCase()
  if (!code || !STATE_NAMES[code]) return undefined
  return own == null || entity.guess ? { state: code, guess: true } : { state: code }
}

/// Canada's call areas, as AMSAT's achievement awards count them. A
/// station's province outranks its prefix (a VE3 can operate from VE7 land);
/// Labrador is VO2, which a province code cannot say.
export const CANADIAN_AREAS: Record<string, string> = {
  VE1: "Nova Scotia", VE2: "Quebec", VE3: "Ontario", VE4: "Manitoba", VE5: "Saskatchewan", VE6: "Alberta",
  VE7: "British Columbia", VE8: "Northwest Territories", VE9: "New Brunswick", VO1: "Newfoundland", VO2: "Labrador",
  VY0: "Nunavut", VY1: "Yukon", VY2: "Prince Edward Island",
}

const AREA_FOR_PROVINCE: Record<string, string> = {
  NS: "VE1", QC: "VE2", ON: "VE3", MB: "VE4", SK: "VE5", AB: "VE6", BC: "VE7", NT: "VE8", NB: "VE9", NL: "VO1", NU: "VY0", YT: "VY1", PE: "VY2",
}

export function canadianArea(their: Side): { area: string; guess?: boolean } | undefined {
  const call = str(their.call)?.toUpperCase() ?? ""
  // The area a prefix names: VE3, VA3 and VO1 directly; CY/CZ/CF.. series
  // and others by their digit, read as VE<digit>.
  const parsed = parseCallsign(call)
  const prefix = (parsed.prefix ?? "").toUpperCase()
  let fromPrefix: string | undefined
  const m = /^(V[AEOY]|C[F-KX-Z])(\d)/.exec(prefix) ?? /^(V[AEOY]|C[F-KX-Z])(\d)/.exec(call)
  if (m) {
    const [, letters, digit] = m
    if (letters === "VO" || letters === "VY") fromPrefix = `${letters}${digit}`
    else if (digit !== "0") fromPrefix = `VE${digit}`
  }
  if (fromPrefix && !CANADIAN_AREAS[fromPrefix]) fromPrefix = undefined
  const own = str(their.state)?.toUpperCase()
  const province = own ?? str(obj(their.guess).state)?.toUpperCase()
  const byProvince = province ? AREA_FOR_PROVINCE[province] : undefined
  if (byProvince === "VO1" && fromPrefix === "VO2") return { area: "VO2" }
  if (byProvince) return own ? { area: byProvince } : { area: byProvince, ...(fromPrefix === byProvince ? {} : { guess: true }) }
  return fromPrefix ? { area: fromPrefix } : undefined
}

/// The continent the other station was in: its entity's, when the entity
/// is on one; a split entity (Russia, Turkey) takes the callsign's.
export const CONTINENT_NAMES: Record<string, string> = {
  NA: "North America", SA: "South America", EU: "Europe", AF: "Africa", AS: "Asia", OC: "Oceania",
}

export function theirContinent(their: Side, entity: { code?: number; guess?: boolean }): string | undefined {
  const stored = str(their.continent)?.toUpperCase()
  if (stored && CONTINENT_NAMES[stored]) return stored
  const continents = entity.code != null ? DXCC_BY_CODE[entity.code]?.continents ?? [] : []
  if (continents.length === 1 && CONTINENT_NAMES[continents[0]!]) return continents[0]
  const fromCall = entityForCall(str(their.call)).continent?.toUpperCase()
  return fromCall && CONTINENT_NAMES[fromCall] ? fromCall : undefined
}

/// AMSAT and ARRL accept LoTW and paper QSLs; eQSL and email do not count.
/// A sponsor credit on the contact under this program's key reads verified.
export function levelOf(qso: Qso, creditsKey?: string): Pick<QsoClaim, "level" | "by"> {
  if (creditsKey) {
    const credit = obj(obj(qso.credits)[creditsKey])
    if (credit.level === "verified") return { level: "verified", ...(typeof credit.by === "string" ? { by: credit.by } : {}) }
  }
  const qsl = obj(qso.qsl)
  if (obj(qsl.lotw).received === true) return { level: "confirmed", by: "lotw" }
  if (obj(qsl.qsl).received === true) return { level: "confirmed", by: "qsl" }
  return { level: "worked" }
}

export function startOf(qso: Qso): number | undefined {
  return num(qso.startAtMillis) ?? num(qso.startOnMillis)
}

export function dateOf(qso: Qso): string | undefined {
  const at = startOf(qso)
  return at != null ? new Date(at).toISOString().slice(0, 10) : undefined
}
