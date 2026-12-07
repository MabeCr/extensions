// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The 12 Days of Christmas special event as a chasing program (the app's
// docs/design/claims.md): a contact with one of the event's stations, made
// while the event is on, claims that station for the year's checklist.

import { parseCallsign } from "@ham2k/lib-callsigns"
import { fmtInteger } from "@ham2k/lib-format-tools"
import { ADIF_MODES_AND_SUBMODES, BANDS, MAIN_MODES } from "@ham2k/lib-operation-data"
import type { ChasingHook, ClaimSlot, ClaimsTally, HookContext, JSONValue, QsoClaim } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"

/// The credits key is the program's key, which is the extension's.
export const PROGRAM_KEY = "ki2d-12-days"

export interface Station {
  /// What the checklist calls the station: the gift, or the bonus
  /// station's country.
  label: string
  /// What a spot of the station and its call info are marked with.
  emoji: string
}

export interface Edition {
  /// When the event's contacts count, epoch millis, end exclusive.
  from: number
  until: number
  /// The event's last date, 00:00 UTC, which the days left count to.
  lastDay: number
  /// The twelve stations, in the song's order, by call.
  days: Record<string, Station>
  bonus: Record<string, Station>
}

/// Each year's event, keyed by the UTC year its editions are named by. The
/// calls are special-event 1x2s, reissued to someone else the rest of the
/// year, so a year without an entry claims nothing.
///
/// The rules give the dates (Dec 14–25) and no times. The window opens at
/// 00:00 UTC on the 14th and stays open through 23:59:59 UTC on the 26th, a
/// day past the last date, so a contact on Christmas evening anywhere in the
/// Americas still counts.
export const EDITIONS: Record<string, Edition> = {
  "2026": {
    from: Date.UTC(2026, 11, 14),
    until: Date.UTC(2026, 11, 27),
    lastDay: Date.UTC(2026, 11, 25),
    days: {
      W2P: { label: "Partridge in a Pear Tree", emoji: "🍐" },
      W2T: { label: "2 Turtle Doves", emoji: "🕊️" },
      W2F: { label: "3 French Hens", emoji: "🐔" },
      W2C: { label: "4 Calling Birds", emoji: "🐦" },
      W2R: { label: "5 Golden Rings", emoji: "💍" },
      W2G: { label: "6 Geese A-Laying", emoji: "🪿" },
      W2S: { label: "7 Swans A-Swimming", emoji: "🦢" },
      W2M: { label: "8 Maids A-Milking", emoji: "🥛" },
      W2L: { label: "9 Ladies Dancing", emoji: "💃" },
      K2L: { label: "10 Lords A-Leaping", emoji: "🤸" },
      K2P: { label: "11 Pipers Piping", emoji: "🪈" },
      W2D: { label: "12 Drummers Drumming", emoji: "🥁" },
    },
    bonus: {
      VA2XMS: { label: "Bonus: Canada", emoji: "🎁" },
      GB12XMAS: { label: "Bonus: England", emoji: "🎁" },
    },
  },
}

function obj(value: JSONValue | undefined): Record<string, JSONValue> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {}
}

export function baseCallOf(side: Record<string, JSONValue>): string | undefined {
  const call = typeof side.call === "string" ? side.call.trim().toUpperCase() : ""
  if (!call) return undefined
  return parseCallsign(call).baseCall || call
}

/// The event station a base call is at a moment, epoch millis, and the
/// edition it belongs to; none outside the event's window, when the call is
/// someone else's.
export function eventStationAt(call: string, at: number): { edition: string; station: Station; bonus: boolean } | undefined {
  if (!Number.isFinite(at)) return undefined
  const edition = String(new Date(at).getUTCFullYear())
  const event = EDITIONS[edition]
  if (!event || at < event.from || at >= event.until) return undefined
  const day = event.days[call]
  if (day) return { edition, station: day, bonus: false }
  const bonus = event.bonus[call]
  return bonus ? { edition, station: bonus, bonus: true } : undefined
}

/// LoTW or a paper QSL confirms a contact. The certificates go by the
/// event's own logs, so there is no sponsor credit to verify one.
function levelOf(qso: Record<string, JSONValue>): Pick<QsoClaim, "level" | "by"> {
  const qsl = obj(qso.qsl)
  if (obj(qsl.lotw).received === true) return { level: "confirmed", by: "lotw" }
  if (obj(qsl.qsl).received === true) return { level: "confirmed", by: "qsl" }
  return { level: "worked" }
}

const KNOWN_MODES = new Set(ADIF_MODES_AND_SUBMODES.map((mode) => mode.toUpperCase()))
const SIDEBANDS = new Set(["USB", "LSB"])

/// The mode as the summary names it: as logged, with either sideband SSB.
function modeOf(mode: JSONValue | undefined): string | undefined {
  const upper = typeof mode === "string" ? mode.trim().toUpperCase() : ""
  if (!KNOWN_MODES.has(upper)) return undefined
  return SIDEBANDS.has(upper) ? "SSB" : upper
}

/// The certificates count stations, never bands or modes: a contact claims
/// the station for Mixed, which is all the certificates read. It also claims
/// its band in its mode, one slot naming both, which the summary lists under
/// each gift and which marks a station on a band or mode not yet worked.
/// An operator signing `/4` from outside the 2 call area is the same
/// station; the rules say to log it without the suffix.
export function claimsForQso(qso: Record<string, JSONValue>): QsoClaim[] {
  if (qso.band === "event" || qso.deleted === true) return []
  const holder = baseCallOf(obj(qso.our))
  const theirs = baseCallOf(obj(qso.their))
  if (!holder || !theirs || typeof qso.startAtMillis !== "number") return []
  const found = eventStationAt(theirs, qso.startAtMillis)
  if (!found) return []
  const base = { holder, ref: theirs, label: found.station.label, edition: found.edition, ...levelOf(qso) }
  const band = typeof qso.band === "string" && qso.band.trim() ? qso.band.trim() : undefined
  const mode = modeOf(qso.mode)
  return [{ ...base, band: null, mode: null }, ...(band && mode ? [{ ...base, band, mode }] : [])]
}

/// The certificate a checklist has earned: any one station, all twelve, all
/// twelve and one bonus station, all twelve and every bonus station.
export function awardOf(days: number, bonus: number, event: Edition): string | undefined {
  const allDays = Object.keys(event.days).length
  const allBonus = Object.keys(event.bonus).length
  if (days < allDays) return days + bonus > 0 ? "certificate" : undefined
  if (bonus >= allBonus) return "superSweep"
  return bonus > 0 ? "cleanSweepPlus" : "cleanSweep"
}

const DAY = 24 * 60 * 60 * 1000

/// Where the event stands at [now]: how many days until it starts, how many
/// of its dates are left (today's included), or that it is over. The window
/// stays open past the last date, which still reads as the last day.
export function whenOf(event: Edition, now: number): { key: string; count?: number } {
  if (now < event.from) {
    const count = Math.ceil((event.from - now) / DAY)
    return { key: count === 1 ? "startsInOne" : "startsInMany", count }
  }
  if (now >= event.until) return { key: "over" }
  const left = Math.round((event.lastDay - Math.floor(now / DAY) * DAY) / DAY) + 1
  return left > 1 ? { key: "daysLeft", count: left } : { key: "lastDay" }
}

function byOrder(order: readonly string[]) {
  const rank = (value: string) => (order.indexOf(value) + 1 || order.length + 1)
  return (a: string, b: string) => rank(a) - rank(b) || a.localeCompare(b)
}
const byBand = byOrder(BANDS)
const byMode = byOrder(MAIN_MODES)

/// The bands each mode was worked on, each in frequency order: "CW 40m, 20m; SSB 15m".
export function bandsAndModes(slots: ClaimSlot[]): string {
  const bands: Record<string, Set<string>> = {}
  for (const slot of slots) if (slot.band && slot.mode) (bands[slot.mode] ??= new Set()).add(slot.band)
  return Object.keys(bands)
    .sort(byMode)
    .map((mode) => `${mode} ${[...bands[mode]].sort(byBand).join(", ")}`)
    .join("; ")
}

/// The edition a pane shows at [now]: this year's, or, in a year with no
/// list yet, the latest there is.
export function editionAt(now: number): { edition: string; event: Edition } {
  const year = String(new Date(now).getUTCFullYear())
  const edition = EDITIONS[year] ? year : Object.keys(EDITIONS).sort().at(-1)!
  return { edition, event: EDITIONS[edition] }
}

/// "7 of 12 gifts + 1 bonus · 6 days left".
export function headlineOf(event: Edition, days: number, bonus: number, now: number, t: ReturnType<typeof tFor>): string {
  const when = whenOf(event, now)
  const gifts = [
    t("gifts", { formatted: fmtInteger(days), total: fmtInteger(Object.keys(event.days).length) }),
    ...(bonus > 0 ? [t("bonus", { formatted: fmtInteger(bonus) })] : []),
  ].join(" ")
  return `${gifts} · ${t(when.key, when.count == null ? {} : { formatted: fmtInteger(when.count) })}`
}

/// The headline counts the gifts and the days left; `summary` names the
/// certificate earned, which is all an app that draws no `longSummary`
/// shows. `longSummary` is a line per station, in the song's order and the
/// bonus stations after: its call, a check once worked, its gift, and under
/// it the bands and modes it was worked on.
function summarizeClaims(
  { edition, slots }: { edition?: string; slots: ClaimSlot[] },
  ctx: Pick<HookContext, "locale">,
): Record<string, ClaimsTally> {
  const t = tFor(ctx)
  const event = (edition && EDITIONS[edition]) || EDITIONS[Object.keys(EDITIONS).sort().at(-1)!]
  const byRef: Record<string, ClaimSlot[]> = {}
  for (const slot of slots) (byRef[slot.ref] ??= []).push(slot)
  const worked = (call: string) => byRef[call]?.some((slot) => slot.band === null && slot.mode === null) ?? false
  const days = Object.keys(event.days).filter(worked).length
  const bonus = Object.keys(event.bonus).filter(worked).length
  const award = awardOf(days, bonus, event)

  const label = headlineOf(event, days, bonus, Date.now(), t)
  const stations = [...Object.entries(event.days), ...Object.entries(event.bonus)]
  // Every call as wide as the longest, in non-breaking spaces markdown keeps,
  // so the checks and gifts after them line up in a column.
  const width = Math.max(...stations.map(([call]) => call.length))
  const lines = stations.flatMap(([call, station]) => {
    const done = worked(call)
    const head = `\`${call.padEnd(width, "\u00a0")}\` ${done ? CHECKED : UNCHECKED} ${station.emoji} ${station.label}`
    const detail = done ? bandsAndModes(byRef[call]) : ""
    return detail ? [head, `${INDENT}${detail}`] : [head]
  })
  return {
    stations: {
      key: "stations",
      icon: "gift",
      label,
      ...(award ? { summary: t(award) } : {}),
      longSummary: lines.join("\n"),
      total: days + bonus,
    },
  }
}

const CHECKED = "✅"
const UNCHECKED = "⬜"
/// Markdown drops leading spaces from a line, so the indent is entities.
const INDENT = "&emsp;&emsp;"

export const twelveDaysProgram: ChasingHook = {
  program: {
    label: "12 Days",
    refLabel: "12 Days Station",
    icon: "gift",
    color: "#c62828",
    version: 1,
    editions: "annual",
    translations: { es: { notices: { newRef: "Nueva estación de 12 Days" } } },
  },
  // A contact without a uuid has no key to answer under, and is left out.
  claimsForQsos: ({ qsos }) =>
    Object.fromEntries(qsos.filter((qso) => typeof qso.uuid === "string" && qso.uuid).map((qso) => [qso.uuid as string, claimsForQso(qso)])),
  holdersFor: ({ station }) => {
    const holder = baseCallOf(station)
    return holder ? [holder] : []
  },
  summarizeClaims,
}
