// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// ARRL 160-Meter Contest scoring, per the rules (v1.2b):
//   * W/VE stations may work W/VE and DX; DX stations only W/VE (2.1, 2.2).
//     Alaska, Hawaii and the US possessions are W/VE here (2.1.1).
//   * Only 160m, only CW (2.3, 2.4), and each station once — there is one
//     band and one mode, and W1AW and W1AW/7 are the same station (COND.2.1).
//   * Two points for a contact between W/VE stations, five for any contact
//     with a DX station (5.1) — which is every contact a DX station makes.
//   * Multipliers, once for the whole contest: the ARRL/RAC sections, and for
//     a W/VE station the DXCC entities as well (5.2). Final score = QSO points
//     × multipliers (5.3).
//   * A maritime or aeronautical mobile is DX, sends its ITU region (4.3) and
//     counts as a contact and no multiplier (OPRG.5.1).

import { fmtInteger } from "@ham2k/lib-format-tools"
import type { ContestScorer, JSONValue, QsoScoreVerdict } from "@ham2k/extension-sdk"
import { contestArithmetic, contestScorer, contestSummary } from "@ham2k/extension-sdk"
import { sectionsChecklist } from "@ham2k/lib-contest-summary"

import { tFor } from "./i18n.ts"
import { entityOf, isMobileAtSeaOrAir, isWVE, normalizeRegion, normalizeSection } from "./exchange.ts"
import { likelySection, stationOf } from "./history.ts"
import { TYPE } from "./type.ts"

export const BAND = '160m'

export type ARRL160Scoresheet = {
  /// Stations already worked — once per contest.
  worked: Record<string, true>
  /// Contacts per section, every one of them a multiplier.
  sections: Record<string, number>
  /// Contacts per DXCC entity, every one of them a multiplier — only ever
  /// filled on a W/VE station's log.
  entities: Record<string, number>
  qsos: number
  points: number
  /// Whether WE are a W/VE station. Decides who we may work, what a contact
  /// is worth and whether DXCC entities multiply.
  weAreWve: boolean
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/// Which side we're on: whatever setup said, else inferred from our own
/// callsign — right for almost everyone, and it keeps a half-configured
/// operation scoring sensibly.
export function weAreWve(operation: Record<string, JSONValue>, ref?: Record<string, JSONValue>): boolean {
  const configured = str(ref?.stationType)
  if (configured === 'wve') return true
  if (configured === 'dx') return false
  return isWVE(str(operation.stationCall))
}

export const ARRL160Scorer: ContestScorer<ARRL160Scoresheet> = {
  startScoresheet({ operation, ref }): ARRL160Scoresheet {
    return { worked: {}, sections: {}, entities: {}, qsos: 0, points: 0, weAreWve: weAreWve(operation, ref) }
  },

  // Mutates and returns the given scoresheet — see ContestScorer.scoreQso.
  scoreQso({ scoresheet, qso }) {
    const sheet = scoresheet
    const their = (qso.their as Record<string, JSONValue>) ?? {}
    const call = str(their.call).toUpperCase()
    if (!call) return { scoresheet: sheet, score: { value: 0 } }

    if (str(qso.mode) !== 'CW') {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidMode'] } }
    }
    if (str(qso.band) !== BAND) {
      return { scoresheet: sheet, score: { value: 0, alerts: ['invalidBand'] } }
    }

    const station = stationOf(call)
    if (sheet.worked[station]) {
      return { scoresheet: sheet, score: { value: 0, dupe: true, alerts: ['duplicate'] } }
    }
    // From here on the dupe test has run and passed, which the verdict says
    // with `dupe: false`: core's own call+band+mode rule would miss W1AW/7.
    const theyAreWve = isWVE(call)
    if (!theyAreWve && !sheet.weAreWve) {
      // "DX-to-DX QSOs do not count for contest credit."
      return { scoresheet: sheet, score: { value: 0, dupe: false, alerts: ['invalidCategory'] } }
    }

    const points = theyAreWve && sheet.weAreWve ? 2 : 5
    sheet.worked[station] = true
    sheet.qsos += 1
    sheet.points += points
    const score: QsoScoreVerdict = { value: points, band: BAND, dupe: false }

    const contestRef = ((qso.refs as Record<string, JSONValue>[] | undefined) ?? []).find((r) => r?.type === TYPE)
    if (isMobileAtSeaOrAir(call)) {
      // A contact and no multiplier, but its region is still part of the
      // exchange the log checker holds us to (4.3, LGCK.3).
      const region = String(contestRef?.theirRegion ?? '').trim()
      if (!region) score.incomplete = [`${TYPE}/theirRegion`]
      else if (!normalizeRegion(region)) score.alerts = ['invalidExchange']
      return { scoresheet: sheet, score }
    }
    if (!theyAreWve) {
      // A DX station sends no section: its multiplier, for a W/VE station, is
      // where it is. Known from the call alone, so never incomplete.
      const entity = entityOf(call)
      if (entity) {
        if (sheet.entities[entity] === undefined) score.notices = ['newMult']
        sheet.entities[entity] = (sheet.entities[entity] ?? 0) + 1
      }
      return { scoresheet: sheet, score }
    }

    const typed = String(contestRef?.theirSection ?? '').trim().toUpperCase()
    const section = normalizeSection(typed)
    if (section) {
      if (sheet.sections[section] === undefined) score.notices = ['newMult']
      sheet.sections[section] = (sheet.sections[section] ?? 0) + 1
      score.section = section
    } else {
      // No section copied yet: a spot, a call being copied, or a section
      // still being typed. The section the station is likely in says whether
      // working it is a new one until theirs is in, while what is typed could
      // still be it. As a notice only: it adds no multiplier, and `inferred`
      // marks it for [scoringHook] to drop from the logged contacts' verdicts.
      const likely = likelySection(their)
      if (likely && likely.startsWith(typed) && sheet.sections[likely] === undefined) {
        score.notices = ['newMult']
        score.inferred = true
      }
      // Not copied yet holds the contact back, named by its field, while the
      // station is still there to ask; one that is no section still scores,
      // but is a multiplier going unclaimed — and a typo the operator can
      // still fix, if told.
      if (typed) score.alerts = ['invalidExchange']
      else score.incomplete = [`${TYPE}/theirSection`]
    }
    return { scoresheet: sheet, score }
  },

  /// The contest's tally for the whole operation.
  summarizeScore({ scoresheet, ref, scope }, ctx) {
    const t = tFor(ctx)
    const sections = Object.keys(scoresheet.sections).length
    const entities = Object.keys(scoresheet.entities).length
    const mults = sections + entities
    const total = scoresheet.points * mults
    const detail = [sectionsChecklist(Object.keys(scoresheet.sections), ctx)]
    if (scoresheet.weAreWve) detail.push(entitiesList(scoresheet, t))
    const tallies = contestSummary(
      {
        key: TYPE,
        scope,
        icon: 'antenna',
        title: contestTitle(ref),
        total,
        arithmetic: contestArithmetic({ qsos: scoresheet.qsos, points: scoresheet.points, mults }, ctx),
        detail: detail.join('\n\n'),
        grid: true,
        extra: { points: scoresheet.points, mults, sections, entities, qsos: scoresheet.qsos },
      },
      ctx,
    )
    // The short summary carries the multipliers beside the score: `×45: 1,234`.
    if (tallies[TYPE]) tallies[TYPE].summary = `×${fmtInteger(mults)}: ${fmtInteger(total)}`
    return tallies
  },
}

/// The DXCC entities worked, in alphabetical order.
function entitiesList(sheet: ARRL160Scoresheet, t: (key: string, args?: Record<string, string>) => string): string {
  const worked = Object.keys(sheet.entities).sort()
  const heading = t('entitiesHeading', { count: fmtInteger(worked.length) })
  return worked.length ? `### ${heading}\n\n${worked.join(' ')}` : `### ${heading}`
}

/// The scorer as the app runs it, except that a logged contact's verdict
/// never carries a new section inferred for it: that notice is for a station
/// still to work, and a contact logged with no section has no section to be
/// new.
export function scoringHook() {
  const scoring = contestScorer(ARRL160Scorer, { scope: { refTypes: [TYPE] } })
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

/// "ARRL 160" — the name the operation's title gives the contest, which its
/// summary repeats.
export function contestTitle(_ref?: Record<string, JSONValue>): string {
  return 'ARRL 160'
}
