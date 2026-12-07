// The satellite awards this extension keeps, each a chasing program of its
// own so the app shows each as its own checklist, with worked, confirmed and
// verified kept apart. AMSAT's own awards come first, then ARRL's satellite
// endorsements, which most AMSAT chasers work toward beside them.
//
// Rules as AMSAT and ARRL published them (checked 2026-12-01):
//   https://www.amsat.org/awards-2/, https://www.amsat.org/amsat-award-instructions/,
//   https://www.amsat.org/gridmaster/, https://www.amsat.org/amsat-rover-award/,
//   https://www.amsat.org/reverse-vucc-or-vucc-r-award/, https://www.arrl.org/FFMA
//
// A program claims only contacts made through a satellite (a `satellite`
// reference on the contact), and only from the contact itself.

import { fmtInteger } from "@ham2k/lib-format-tools"
import type { ChasingHook, ClaimSlot, ClaimsTally, JSONValue, QsoClaim } from "@ham2k/extension-sdk"

import {
  CANADA,
  CANADIAN_AREAS,
  CONTINENT_NAMES,
  STATE_NAMES,
  baseCall,
  canadianArea,
  dateOf,
  entityName,
  holderOf,
  isContact,
  isLeo,
  levelOf,
  obj,
  ourGrids,
  satelliteOf,
  startOf,
  str,
  theirContinent,
  theirEntity,
  theirGrids,
  theirState,
  transponderKindOf,
} from "./common.ts"
import type { Qso, SatelliteUse } from "./common.ts"
import { GRIDMASTER_GRIDS } from "./grids.ts"

/// What one award reads from a contact: the lines it fills, before the
/// holder and level every line shares are added.
type Line = Pick<QsoClaim, "ref"> & Partial<Pick<QsoClaim, "label" | "guess" | "band" | "mode">>

/// What the summary knows beyond the slots: the operator's home grid, for
/// the awards that count grids activated away from home.
export interface SummaryOptions {
  homeGrid?: string
}

export type MapKind = "states" | "areas" | "gridmaster" | "theirGrids" | "ourGrids" | "continents"

export interface AwardDefinition {
  /// The program key's suffix: `km4be-amsat-awards_<id>`, and the setting
  /// that switches it on.
  id: string
  label: string
  refLabel: string
  icon: string
  color: string
  sponsor: "AMSAT" | "ARRL"
  /// Shown in Settings beside the switch.
  description: string
  /// On unless the operator turns it off.
  defaultOn: boolean
  version: number
  /// The key a sponsor's credit is kept under on a contact, when one exists.
  creditsKey?: string
  /// False for an award shown only in the panel, its lines kept by another
  /// award's program (Sexagesimal and Century, by Communications
  /// Achievement's), so one new state is one notice, not three.
  chasing?: boolean
  /// What the panel draws when this award is shown alone.
  map?: MapKind
  /// What earns the award itself (endorsements come after): confirmed
  /// lines, or Rover's confirmed points.
  goal: number
  lines(qso: Qso, sat: SatelliteUse): Line[]
  summarize(slots: ClaimSlot[], options: SummaryOptions): Record<string, ClaimsTally>
}

const n = (value: number) => fmtInteger(value)

function mixed(slots: ClaimSlot[]): ClaimSlot[] {
  return slots.filter((slot) => slot.band === null && slot.mode === null)
}

function confirmedCount(slots: ClaimSlot[]): number {
  return slots.filter((slot) => slot.level !== "worked").length
}

/// "Still needed: A, B, C and 12 more", for a fixed list of what counts.
function stillNeeded(all: Iterable<string>, have: Set<string>, nameOf: (ref: string) => string = (ref) => ref, max = 60): string | undefined {
  const missing = [...all].filter((ref) => !have.has(ref)).map(nameOf)
  if (!missing.length) return undefined
  const shown = missing.slice(0, max).join(", ")
  return `Still needed (${n(missing.length)}): ${shown}${missing.length > max ? `, and ${n(missing.length - max)} more` : ""}`
}

/// Endorsements every `step` after a first award at `first`.
function endorsementLadder(count: number, first: number, step: number, name: string): string {
  if (count < first) return `${n(first - count)} more for ${name}`
  const next = first + Math.ceil((count - first + 1) / step) * step
  return `${name} reached · ${n(next - count)} more for the ${n(next)} endorsement`
}

/// A tally line: "<label>: 212 worked of 488", "140 confirmed · …".
function tally(key: string, icon: string, label: string, slots: ClaimSlot[], extra: string[], longSummary?: string, of?: number): ClaimsTally {
  const worked = slots.length
  const confirmed = confirmedCount(slots)
  const unconfirmed = worked - confirmed
  const summary = [`${n(confirmed)} confirmed`, ...(unconfirmed ? [`${n(unconfirmed)} need a QSL`] : []), ...extra].join(" · ")
  return {
    key,
    icon,
    label: `${label}: ${n(worked)}${of != null ? ` of ${n(of)}` : ""} worked`,
    summary,
    ...(longSummary ? { longSummary } : {}),
    total: worked,
    confirmed,
    ...(of != null ? { goal: of } : {}),
  }
}

/// The next threshold a count is short of: the first award, then each
/// endorsement step after it.
function nextGoal(count: number, first: number, step: number): number {
  return count < first ? first : first + Math.ceil((count - first + 1) / step) * step
}

function homeGridOf(options: SummaryOptions): string | undefined {
  const grid = options.homeGrid?.trim().slice(0, 4).toUpperCase()
  return grid && /^[A-R]{2}[0-9]{2}$/.test(grid) ? grid : undefined
}

// ─── AMSAT ──────────────────────────────────────────────────────────────────

const gridmaster: AwardDefinition = {
  id: "gridmaster",
  goal: 488,
  map: "gridmaster",
  label: "GridMaster",
  refLabel: "GridMaster grid",
  icon: "grid",
  color: "#00695c",
  sponsor: "AMSAT",
  description: "All 488 grids of the contiguous United States, worked via satellite and confirmed (LoTW or QSL), from locations within 200 km of each other.",
  defaultOn: true,
  version: 1,
  lines(qso) {
    const { grids, guess } = theirGrids(obj(qso.their))
    return grids.filter((grid) => GRIDMASTER_GRIDS.has(grid)).map((grid) => ({ ref: grid, ...(guess ? { guess } : {}) }))
  },
  summarize(slots) {
    const grids = mixed(slots)
    const have = new Set(grids.map((slot) => slot.ref))
    const confirmedHave = new Set(grids.filter((slot) => slot.level !== "worked").map((slot) => slot.ref))
    const toGo = GRIDMASTER_GRIDS.size - have.size
    return {
      grids: tally("grids", "grid", "GridMaster", grids, [toGo ? `${n(toGo)} to go` : "all 488 worked"], stillNeeded(GRIDMASTER_GRIDS, have), GRIDMASTER_GRIDS.size),
      ...(confirmedHave.size < have.size
        ? { toConfirm: { key: "toConfirm", icon: "email-alert", label: "GridMaster: worked, awaiting QSL", summary: [...have].filter((g) => !confirmedHave.has(g)).sort().join(", "), total: have.size - confirmedHave.size } }
        : {}),
    }
  },
}

/// The areas AMSAT's three achievement awards count: a US state (DC too), a
/// Canadian call area, or another DXCC entity, each once. The three awards
/// aggregate: the 20 for the first count toward the 60 and the 100.
function achievementLines(qso: Qso): Line[] {
  const their = obj(qso.their)
  const entity = theirEntity(their)
  if (entity.code == null) return []
  const state = theirState(their, entity)
  if (state) return [{ ref: `US-${state.state}`, label: STATE_NAMES[state.state], ...(state.guess ? { guess: true } : {}) }]
  // A US station whose state is unknown counts for nothing yet: the US is
  // no area of its own.
  if (entity.code === 291) return []
  if (entity.code === CANADA) {
    const area = canadianArea(their)
    return area ? [{ ref: `CA-${area.area}`, label: `${area.area} ${CANADIAN_AREAS[area.area]}`, ...(area.guess || entity.guess ? { guess: true } : {}) }] : []
  }
  const name = entityName(entity.code)
  return [{ ref: `DX-${entity.code}`, ...(name ? { label: name } : {}), ...(entity.guess ? { guess: true } : {}) }]
}

function achievementAward(id: string, label: string, goal: number, chasing: boolean): AwardDefinition {
  return {
    id,
    label,
    refLabel: "Achievement area",
    icon: "trophy-outline",
    color: "#1565c0",
    sponsor: "AMSAT",
    description: `${goal} areas: each US state (DC too), Canadian call area and other DXCC entity counts once, confirmed, from within 50 miles of one place.${
      chasing ? " Its checklist also keeps Sexagesimal and Century, which count the same areas." : ""
    }`,
    defaultOn: true,
    version: 1,
    chasing,
    map: "areas",
    goal,
    lines: achievementLines,
    summarize(slots) {
      const areas = mixed(slots)
      const confirmed = confirmedCount(areas)
      const states = areas.filter((slot) => slot.ref.startsWith("US-")).length
      const canada = areas.filter((slot) => slot.ref.startsWith("CA-")).length
      const dx = areas.length - states - canada
      const status = confirmed >= goal ? `${n(goal)} confirmed: ready to apply` : `${n(goal - confirmed)} more confirmed for the award`
      return {
        areas: tally("areas", "trophy-outline", label, areas, [status], `${n(states)} US states, ${n(canada)} Canadian call areas, ${n(dx)} other DXCC entities`, goal),
      }
    },
  }
}

const achievement = achievementAward("achievement", "Communications Achievement", 20, true)
const sexagesimal = achievementAward("sexagesimal", "Sexagesimal", 60, false)
const century = achievementAward("century", "Century", 100, false)

const club: AwardDefinition = {
  id: "club",
  goal: 1,
  label: "Satellite Communicators Club",
  refLabel: "first satellite contact",
  icon: "satellite-uplink",
  color: "#00838f",
  sponsor: "AMSAT",
  description: "Satellite Communicators Club: your first satellite contact.",
  defaultOn: true,
  version: 1,
  lines(qso, sat) {
    const call = str(obj(qso.their).call)?.toUpperCase()
    return call ? [{ ref: "first", label: [call, sat.name, dateOf(qso)].filter(Boolean).join(" · ") }] : []
  },
  summarize(slots) {
    const first = mixed(slots)
    return { first: tally("first", "satellite-uplink", "Satellite Communicators Club", first, [first.length ? "first contact made: ready to apply" : "make your first satellite contact"], undefined, 1) }
  },
}

const southAfrica: AwardDefinition = {
  id: "sa",
  goal: 25,
  label: "AMSAT South Africa",
  refLabel: "station for the South Africa award",
  icon: "account-multiple",
  color: "#6a1b9a",
  sponsor: "AMSAT",
  description: "South Africa AMSAT Satellite Communication Achievement: 25 different stations on low earth orbit satellites (not AO-10, AO-13 or AO-40). They may all be in one state.",
  defaultOn: true,
  version: 1,
  lines(qso, sat) {
    if (!isLeo(sat)) return []
    const call = str(obj(qso.their).call)
    return call ? [{ ref: baseCall(call) }] : []
  },
  summarize(slots) {
    const stations = mixed(slots)
    const confirmed = confirmedCount(stations)
    return { stations: tally("stations", "account-multiple", "South Africa", stations, [confirmed >= 25 ? "25 confirmed: ready to apply" : `${n(25 - confirmed)} more confirmed for the award`], undefined, 25) }
  },
}

const barbee: AwardDefinition = {
  id: "w4ami",
  goal: 1000,
  label: "W4AMI Barbee",
  refLabel: "W4AMI contact",
  icon: "counter",
  color: "#ef6c00",
  sponsor: "AMSAT",
  description:
    "Robert W. Barbee Jr., W4AMI Satellite Operator Achievement: 1,000 satellite contacts, an endorsement for each 1,000 more, and a special certificate at 5,000. Each contact is a line, so the app notes every one as new.",
  defaultOn: false,
  version: 1,
  lines(qso, sat) {
    const call = str(obj(qso.their).call)?.toUpperCase()
    if (!call || typeof qso.uuid !== "string") return []
    return [{ ref: qso.uuid, label: [call, sat.name, dateOf(qso)].filter(Boolean).join(" · ") }]
  },
  summarize(slots) {
    const contacts = mixed(slots)
    const count = contacts.length
    const next = count < 1000 ? 1000 : (Math.floor(count / 1000) + 1) * 1000
    return {
      contacts: tally("contacts", "counter", "W4AMI", contacts, [
        count >= 5000 ? "5,000: special certificate" : count >= 1000 ? `award reached · ${n(next - count)} more for ${n(next)}` : `${n(1000 - count)} more for the award`,
      ], undefined, next),
    }
  },
}

/// From 2018 on, as the Rover award says.
const ROVER_SINCE = Date.UTC(2018, 0, 1)
const ROVER_POINTS: Record<string, number> = { FM: 1, LINEAR: 2, DIGITAL: 3 }
const KIND_NAMES: Record<string, string> = { FM: "FM", LINEAR: "linear", DIGITAL: "digital" }

const rover: AwardDefinition = {
  id: "rover",
  goal: 25,
  map: "ourGrids",
  label: "AMSAT Rover",
  refLabel: "Rover grid",
  icon: "car-estate",
  color: "#2e7d32",
  sponsor: "AMSAT",
  description:
    "Rover: 25 points from grids activated away from your home grid since 2018. 1 point per grid on FM, 2 on a linear transponder, 3 on digital. Bonus points (other states or entities, posts, photos, /MM, articles) and grid-line multipliers are yours to add.",
  defaultOn: true,
  version: 1,
  lines(qso, sat) {
    const at = startOf(qso)
    if (at == null || at < ROVER_SINCE) return []
    const kind = transponderKindOf(qso, sat)
    const grids = ourGrids(obj(qso.our))
    return grids.flatMap((grid) => [{ ref: grid }, ...(kind ? [{ ref: grid, mode: kind }] : [])])
  },
  summarize(slots, options) {
    const home = homeGridOf(options)
    const away = slots.filter((slot) => slot.ref !== home)
    const scored = away.filter((slot) => slot.mode !== null && ROVER_POINTS[slot.mode] != null)
    const points = scored.reduce((sum, slot) => sum + ROVER_POINTS[slot.mode!]!, 0)
    const confirmedPoints = scored.filter((slot) => slot.level !== "worked").reduce((sum, slot) => sum + ROVER_POINTS[slot.mode!]!, 0)
    const grids = mixed(away)
    const detail = [...new Set(scored.map((slot) => slot.ref))]
      .sort()
      .map((grid) => `${grid} ${scored.filter((slot) => slot.ref === grid).map((slot) => KIND_NAMES[slot.mode!]).join("+")}`)
      .join(", ")
    return {
      points: {
        key: "points",
        icon: "car-estate",
        label: `Rover: ${n(points)} base points, ${n(grids.length)} grids`,
        summary: [`${n(confirmedPoints)} points confirmed`, confirmedPoints >= 25 ? "25 reached: ready to apply" : `${n(25 - confirmedPoints)} more confirmed points for the award`, ...(home ? [] : ["set your home grid in Settings"])].join(" · "),
        ...(detail ? { longSummary: detail } : {}),
        total: points,
        confirmed: confirmedPoints,
        goal: 25,
      },
    }
  },
}

const vuccReverse: AwardDefinition = {
  id: "vuccr",
  goal: 100,
  map: "ourGrids",
  label: "AMSAT VUCC/r",
  refLabel: "grid activated",
  icon: "map-marker-radius",
  color: "#00838f",
  sponsor: "AMSAT",
  description: "Reverse VUCC (VUCC/r): contacts made from 100 different grids away from your home grid, confirmed; endorsements in steps of 25.",
  defaultOn: true,
  version: 1,
  lines(qso) {
    return ourGrids(obj(qso.our)).map((grid) => ({ ref: grid }))
  },
  summarize(slots, options) {
    const home = homeGridOf(options)
    const grids = mixed(slots).filter((slot) => slot.ref !== home)
    const confirmed = confirmedCount(grids)
    return {
      grids: tally("grids", "map-marker-radius", "VUCC/r", grids, [`by confirmed: ${endorsementLadder(confirmed, 100, 25, "VUCC/r")}`, ...(home ? [] : ["set your home grid in Settings"])], undefined, nextGoal(confirmed, 100, 25)),
    }
  },
}

// ─── ARRL satellite endorsements ───────────────────────────────────────────

const vucc: AwardDefinition = {
  id: "vucc",
  goal: 100,
  map: "theirGrids",
  label: "VUCC Satellite",
  refLabel: "VUCC satellite grid",
  icon: "grid-large",
  color: "#4e342e",
  sponsor: "ARRL",
  description: "ARRL VUCC Satellite: 100 grids confirmed via satellite, endorsements every 25, from within 200 km of one place.",
  defaultOn: true,
  version: 1,
  lines(qso) {
    const { grids, guess } = theirGrids(obj(qso.their))
    return grids.map((grid) => ({ ref: grid, ...(guess ? { guess } : {}) }))
  },
  summarize(slots) {
    const grids = mixed(slots)
    return { grids: tally("grids", "grid-large", "VUCC Satellite", grids, [`by confirmed: ${endorsementLadder(confirmedCount(grids), 100, 25, "VUCC")}`], undefined, nextGoal(confirmedCount(grids), 100, 25)) }
  },
}

/// ARRL counts DC for Maryland.
const WAS_STATES = Object.keys(STATE_NAMES).filter((state) => state !== "DC")

const was: AwardDefinition = {
  id: "was",
  goal: 50,
  map: "states",
  label: "WAS Satellite",
  refLabel: "satellite state",
  icon: "map",
  color: "#1f5fa8",
  sponsor: "ARRL",
  description: "ARRL Worked All States, Satellite endorsement: all 50 states via satellite, confirmed, from within 50 miles of one place.",
  defaultOn: true,
  version: 1,
  lines(qso) {
    const their = obj(qso.their)
    const found = theirState(their, theirEntity(their))
    if (!found) return []
    const state = found.state === "DC" ? "MD" : found.state
    return [{ ref: state, label: STATE_NAMES[state], ...(found.guess ? { guess: true } : {}) }]
  },
  summarize(slots) {
    const states = mixed(slots)
    const have = new Set(states.map((slot) => slot.ref))
    const confirmedSet = new Set(states.filter((slot) => slot.level !== "worked").map((slot) => slot.ref))
    const unconfirmed = [...have].filter((state) => !confirmedSet.has(state)).sort()
    const long = [stillNeeded(WAS_STATES, have, (state) => state), unconfirmed.length ? `Awaiting a QSL: ${unconfirmed.join(", ")}` : undefined].filter(Boolean).join("\n")
    return { states: tally("states", "map", "WAS Satellite", states, [have.size >= 50 ? "all 50 worked" : `${n(50 - have.size)} to go`], long || undefined, 50) }
  },
}

const dxcc: AwardDefinition = {
  id: "dxcc",
  goal: 100,
  label: "DXCC Satellite",
  refLabel: "satellite DXCC entity",
  icon: "earth",
  color: "#2e7d32",
  sponsor: "ARRL",
  description: "ARRL DXCC Satellite: 100 DXCC entities confirmed via satellite.",
  defaultOn: true,
  version: 1,
  creditsKey: "dxcc",
  lines(qso) {
    const entity = theirEntity(obj(qso.their))
    if (entity.code == null) return []
    const name = entityName(entity.code)
    return [{ ref: String(entity.code), ...(name ? { label: name } : {}), ...(entity.guess ? { guess: true } : {}) }]
  },
  summarize(slots) {
    const entities = mixed(slots)
    const confirmed = confirmedCount(entities)
    return { entities: tally("entities", "earth", "DXCC Satellite", entities, [confirmed >= 100 ? "100 confirmed: ready to apply" : `${n(100 - confirmed)} more confirmed for the award`], undefined, 100) }
  },
}

const wac: AwardDefinition = {
  id: "wac",
  goal: 6,
  map: "continents",
  label: "WAC Satellite",
  refLabel: "satellite continent",
  icon: "earth-arrow-right",
  color: "#5d4037",
  sponsor: "ARRL",
  description: "IARU Worked All Continents, Satellite endorsement (issued by ARRL): all six continents via satellite, confirmed.",
  defaultOn: true,
  version: 1,
  lines(qso) {
    const their = obj(qso.their)
    const continent = theirContinent(their, theirEntity(their))
    return continent ? [{ ref: continent, label: CONTINENT_NAMES[continent] }] : []
  },
  summarize(slots) {
    const continents = mixed(slots)
    const have = new Set(continents.map((slot) => slot.ref))
    return { continents: tally("continents", "earth-arrow-right", "WAC Satellite", continents, [], stillNeeded(Object.keys(CONTINENT_NAMES), have, (code) => CONTINENT_NAMES[code]!), 6) }
  },
}

export const AWARDS: AwardDefinition[] = [club, achievement, sexagesimal, century, southAfrica, rover, gridmaster, vuccReverse, barbee, vucc, was, dxcc, wac]

// ─── Chasing programs ──────────────────────────────────────────────────────

export function claimsForQso(award: AwardDefinition, qso: Qso): QsoClaim[] {
  if (!isContact(qso)) return []
  const sat = satelliteOf(qso)
  if (!sat) return []
  const holder = holderOf(obj(qso.our))
  if (!holder) return []
  const level = levelOf(qso, award.creditsKey)
  return award.lines(qso, sat).map((line) => ({ band: null, mode: null, ...line, holder, ...level }))
}

export function programFor(award: AwardDefinition, readOptions: () => Promise<SummaryOptions>): ChasingHook {
  return {
    program: {
      label: award.id === "achievement" ? "AMSAT Achievement" : award.label,
      refLabel: award.refLabel,
      icon: award.icon,
      color: award.color,
      version: award.version,
      editions: "lifetime",
    },
    claimsForQsos: ({ qsos }) =>
      Object.fromEntries(
        qsos.filter((qso) => typeof qso.uuid === "string" && qso.uuid).map((qso) => [qso.uuid as string, claimsForQso(award, qso as Record<string, JSONValue>)]),
      ),
    holdersFor: ({ station }) => {
      const holder = holderOf(station)
      return holder ? [holder] : []
    },
    summarizeClaims: async ({ slots }) => award.summarize(slots, await readOptions()),
  }
}
