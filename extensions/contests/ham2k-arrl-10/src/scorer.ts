// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// ARRL 10-Meter Contest scoring, per the rules (v2.0):
//   * Anyone may work anyone, once on phone and once on CW (2.1, 2.2), only
//     on 10m (2.3). W1AW and W1AW/7 are the same station (COND.2.1).
//   * Two points a phone contact, four a CW contact (5.1).
//   * Multipliers, once on phone and once on CW (5.2.1): the US states and
//     DC, Canada's provinces and territories plus Labrador, Mexico's states
//     (5.2.2), DXCC entities (5.2.3) and ITU regions (5.2.4). Alaska and Hawaii
//     are states (5.2.2.1). Each is what the other station sent or is: a
//     state from a W/VE or Mexican station, its entity from a DX one, its
//     region from a maritime mobile. Final score = QSO points × multipliers.
//   * A CW-only or Phone-only entry scores only its own mode (3.2), and CW
//     counts only below 28.300 MHz (6.2).
//   * A location counts only from a station that may send it: a US state
//     from the US, a province from Canada, a Mexican state from Mexico.
//   * At most 36 of the 48 hours count (1.1), and an off-time is 30 minutes
//     or more with no contact (1.2): operating time begins with the first
//     contact, and contacts past hour 36 stay in the log and score nothing.

import { fmtInteger } from "@ham2k/lib-format-tools"
import type { ContestScorer, JSONValue, QsoScoreVerdict } from "@ham2k/extension-sdk"
import { contestArithmetic, contestScorer, contestSummary } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { declaredMode } from "./entry.ts"
import { entityOf, kindOf, locationFor, normalizeRegion, normalizeSerial, sendsLocation } from "./exchange.ts"
import { likelyLocation, stationOf } from "./history.ts"
import { TYPE } from "./type.ts"

export const BAND = '10m'

/// The top of the CW segment, in kHz, as the app keeps a contact's frequency.
export const CW_LIMIT_KHZ = 28300

/// The two modes a multiplier and a station count once in.
export type ModeGroup = 'CW' | 'PH'
export const MODE_GROUPS: ModeGroup[] = ['CW', 'PH']

const POINTS: Record<ModeGroup, number> = { CW: 4, PH: 2 }

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

/// The most operating time that scores.
export const OPERATING_LIMIT = 36 * HOUR

/// The shortest gap that is an off-time rather than operating time.
export const MIN_OFF_TIME = 30 * MINUTE

export type ModeTally = { qsos: number; points: number; mults: Record<string, number> }

export type ARRL10Scoresheet = {
  /// `station|mode` already worked — once per mode.
  worked: Record<string, true>
  modes: Record<ModeGroup, ModeTally>
  /// When the last contact was, to measure the gap to the next one.
  lastAt?: number
  /// Operating time so far, the gaps between contacts that were not off-times.
  operatedMillis: number
  /// The moment the 36 hours ran out, once they have.
  limitAt?: number
  /// Each off-time, as [last contact before it, first contact after it].
  offTimes: [number, number][]
  /// Contacts logged past the 36 hours, which score nothing.
  overtime: number
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/// The mode group a contact's mode is in, or undefined for one the contest
/// does not run. Phone is any voice mode a radio may report.
export function modeGroupOf(mode: string): ModeGroup | undefined {
  if (mode === 'CW') return 'CW'
  if (['SSB', 'USB', 'LSB', 'AM', 'FM'].includes(mode)) return 'PH'
  return undefined
}

/// What the other station's multiplier is in a mode, before the mode is
/// added: `MA`, `DX:DL`, `R:2`, or '' while the exchange that names it is not
/// copied.
function multiplierOf(call: string, contestRef: Record<string, JSONValue> | undefined): string {
  const kind = kindOf(call)
  if (kind === 'dx') return `DX:${entityOf(call)}`
  if (kind === 'mm') {
    const region = normalizeRegion(contestRef?.theirRegion)
    return region ? `R:${region}` : ''
  }
  return locationFor(call, contestRef?.theirLocation)
}

/// The field a station of [call]'s kind fills, by its key on the contest ref.
export function theirField(call: string): 'theirLocation' | 'theirSerial' | 'theirRegion' {
  const kind = kindOf(call)
  return sendsLocation(kind) ? 'theirLocation' : kind === 'mm' ? 'theirRegion' : 'theirSerial'
}

function valid(call: string, field: string, value: JSONValue | undefined): boolean {
  if (field === 'theirLocation') return !!locationFor(call, value)
  if (field === 'theirRegion') return !!normalizeRegion(value)
  return !!normalizeSerial(value)
}

export const ARRL10Scorer: ContestScorer<ARRL10Scoresheet> = {
  startScoresheet(): ARRL10Scoresheet {
    return {
      worked: {},
      modes: { CW: { qsos: 0, points: 0, mults: {} }, PH: { qsos: 0, points: 0, mults: {} } },
      operatedMillis: 0,
      offTimes: [],
      overtime: 0,
    }
  },

  // Mutates and returns the given scoresheet — see ContestScorer.scoreQso.
  scoreQso({ scoresheet, qso, ref }) {
    const sheet = scoresheet
    const their = (qso.their as Record<string, JSONValue>) ?? {}
    const call = str(their.call).toUpperCase()
    if (!call) return { scoresheet: sheet, score: { value: 0 } }

    const group = modeGroupOf(str(qso.mode))
    const entered = declaredMode(ref)
    if (!group || (entered === 'CW' && group !== 'CW') || (entered === 'SSB' && group !== 'PH')) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidMode'] } }
    }
    if (str(qso.band) !== BAND) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidBand'] } }
    }
    // "CW contacts must take place below 28.3 MHz" (6.2): CW in the phone
    // segment is no contact, which the app says as the mode being wrong.
    if (group === 'CW' && typeof qso.freq === 'number' && qso.freq >= CW_LIMIT_KHZ) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidMode'] } }
    }

    // The clock runs on every contact in the contest's modes, scoring or not:
    // a dupe made at hour 35 is still operating.
    const at = typeof qso.startAtMillis === 'number' ? qso.startAtMillis : undefined
    if (at !== undefined) {
      if (sheet.lastAt !== undefined) {
        const gap = at - sheet.lastAt
        if (gap >= MIN_OFF_TIME) {
          sheet.offTimes.push([sheet.lastAt, at])
        } else if (gap > 0) {
          sheet.operatedMillis += gap
          if (sheet.limitAt === undefined && sheet.operatedMillis > OPERATING_LIMIT) {
            sheet.limitAt = at - (sheet.operatedMillis - OPERATING_LIMIT)
          }
        }
      }
      sheet.lastAt = at
    }

    const worked = `${stationOf(call)}|${group}`
    if (sheet.worked[worked]) {
      return { scoresheet: sheet, score: { value: 0, dupe: true, alerts: ['duplicate'] } }
    }
    // From here on the dupe test has run and passed, which the verdict says
    // with `dupe: false`: core's own call+band+mode rule would split USB from
    // LSB and miss W1AW/7.
    if (sheet.limitAt !== undefined && (at === undefined || at > sheet.limitAt)) {
      sheet.overtime += 1
      return { scoresheet: sheet, score: { value: 0, dupe: false, alerts: ['overTime'] } }
    }

    const tally = sheet.modes[group]
    const points = POINTS[group]
    sheet.worked[worked] = true
    tally.qsos += 1
    tally.points += points
    const score: QsoScoreVerdict = { value: points, band: BAND, dupe: false }

    const contestRef = ((qso.refs as Record<string, JSONValue>[] | undefined) ?? []).find((r) => r?.type === TYPE)
    const mult = multiplierOf(call, contestRef)
    if (mult) {
      if (tally.mults[mult] === undefined) score.notices = ['newMult']
      tally.mults[mult] = (tally.mults[mult] ?? 0) + 1
    } else if (sendsLocation(kindOf(call))) {
      // No location copied yet: the one the station is likely in says whether
      // working it is a new one until theirs is in, while what is typed could
      // still be it. As a notice only: `inferred` marks it for [scoringHook]
      // to drop from the logged contacts' verdicts.
      const typed = String(contestRef?.theirLocation ?? '').trim().toUpperCase()
      const likely = likelyLocation(their)
      if (likely && likely.startsWith(typed) && tally.mults[likely] === undefined) {
        score.notices = ['newMult']
        score.inferred = true
      }
    }

    // A part not yet copied holds the contact back, named by its field, while
    // the station is still there to ask. One that is not what the station's
    // kind sends still scores, but is a multiplier going unclaimed or a
    // contact the log checker will remove.
    const field = theirField(call)
    const typed = String(contestRef?.[field] ?? '').trim()
    if (!typed) score.incomplete = [`${TYPE}/${field}`]
    else if (!valid(call, field, typed)) score.alerts = ['invalidExchange']
    return { scoresheet: sheet, score }
  },

  /// The contest's tally for the whole operation.
  summarizeScore({ scoresheet, ref, scope }, ctx) {
    const t = tFor(ctx)
    const points = MODE_GROUPS.reduce((sum, group) => sum + scoresheet.modes[group].points, 0)
    const qsos = MODE_GROUPS.reduce((sum, group) => sum + scoresheet.modes[group].qsos, 0)
    const mults = MODE_GROUPS.reduce((sum, group) => sum + Object.keys(scoresheet.modes[group].mults).length, 0)
    const total = points * mults
    const modeLines = MODE_GROUPS.filter((group) => scoresheet.modes[group].qsos > 0).map((group) => {
      const tally = scoresheet.modes[group]
      return t('modeLine', {
        mode: t(`modeGroup_${group}`),
        qsos: fmtInteger(tally.qsos),
        points: fmtInteger(tally.points),
        mults: fmtInteger(Object.keys(tally.mults).length),
      })
    })
    const tallies = contestSummary(
      {
        key: TYPE,
        scope,
        icon: 'numeric-10-box',
        title: contestTitle(ref),
        total,
        arithmetic: contestArithmetic({ qsos, points, mults }, ctx),
        // The clock first: past 36 hours nothing scores, and an operator
        // planning off-times reads this more than anything below it.
        detail: [operatingTime(scoresheet, t), ...(modeLines.length ? [modeLines.join('\n')] : [])].join('\n\n'),
        extra: { points, mults, qsos },
      },
      ctx,
    )
    // The short summary carries the multipliers beside the score: `×45: 1,234`.
    if (tallies[TYPE]) tallies[TYPE].summary = `×${fmtInteger(mults)}: ${fmtInteger(total)}`
    return tallies
  },
}

/// The scorer as the app runs it, except that a logged contact's verdict
/// never carries a new multiplier inferred for it: that notice is for a
/// station still to work, and a contact logged with no location has no
/// location to be new.
export function scoringHook() {
  const scoring = contestScorer(ARRL10Scorer, { scope: { refTypes: [TYPE] } })
  return {
    ...scoring,
    async scoreQsos(...args: Parameters<typeof scoring.scoreQsos>) {
      const result = await scoring.scoreQsos(...args)
      for (const verdict of Object.values(result.qsoScores)) {
        if (!verdict.inferred) continue
        delete verdict.inferred
        const notices = verdict.notices?.filter((notice) => notice !== 'newMult') ?? []
        if (notices.length) verdict.notices = notices
        else delete verdict.notices
      }
      return result
    },
  }
}

/// "ARRL 10" — the name the operation's title gives the contest, which its
/// summary repeats.
export function contestTitle(_ref?: Record<string, JSONValue>): string {
  return 'ARRL 10'
}

/// `18h 05m`.
export function fmtDuration(millis: number): string {
  const minutes = Math.floor(millis / MINUTE)
  return `${Math.floor(minutes / 60)}h ${`${minutes % 60}`.padStart(2, '0')}m`
}

/// `2215Z`.
function fmtUtcTime(millis: number): string {
  const at = new Date(millis)
  return `${`${at.getUTCHours()}`.padStart(2, '0')}${`${at.getUTCMinutes()}`.padStart(2, '0')}Z`
}

/// Operating time used and left, and every off-time taken so far.
function operatingTime(sheet: ARRL10Scoresheet, t: (key: string, args?: Record<string, string>) => string): string {
  const used = Math.min(sheet.operatedMillis, OPERATING_LIMIT)
  const lines = [
    sheet.limitAt !== undefined
      ? t('operatingDone', { limit: fmtDuration(OPERATING_LIMIT) })
      : t('operatingUsed', { used: fmtDuration(used), left: fmtDuration(OPERATING_LIMIT - used) }),
  ]
  if (sheet.overtime > 0) lines.push(t(sheet.overtime === 1 ? 'overtimeOne' : 'overtimeMany', { count: fmtInteger(sheet.overtime) }))
  lines.push(
    sheet.offTimes.length === 0
      ? t('offTimesNone')
      : t('offTimes', {
          list: sheet.offTimes.map(([from, to]) => `${fmtUtcTime(from)}–${fmtUtcTime(to)} (${fmtDuration(to - from)})`).join(', '),
        }),
  )
  return lines.join('\n')
}
