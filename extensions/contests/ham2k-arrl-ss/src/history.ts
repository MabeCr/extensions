// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Super Check History's call history files for Sweepstakes: what each station
// sent in earlier runnings, from the logs sent to Super Check Partial
// (supercheckhistory.com). One file per weekend, in N1MM Logger+'s format,
// each at the same address from one year to the next.
//
// What it holds is offered as a suggestion the operator overwrites, never as
// the exchange itself: log what you copy.
//
// Separate from index.ts so it can be unit-tested: index.ts calls
// `defineExtension` at import time.

import type { HookContext, JSONValue, LookupResult } from "@ham2k/extension-sdk"
import { parseCallsign } from "@ham2k/lib-callsigns"
import { priorSent } from "@ham2k/lib-contest-exchange"

import { normalizeCheck, normalizePrecedence } from "./entry.ts"
import type { SSMode } from "./schedule.ts"
import { TYPE } from "./type.ts"
import { lookupSection, normalizeSection, prefixSection, stateForSection } from "./exchange.ts"

/// What a station sent, by call: `[section, check, precedence]`, any of them
/// '' when the file has none that is valid. A tuple rather than an object: the
/// host caches this as JSON and replays it at every start, and there are some
/// ten thousand of them. An older cached index has two, with no precedence.
export type HistoryIndex = Record<string, [string, string, string?]>

/// The two files, by the weekend each was kept from: where each is published,
/// and the stem of its data file's key.
export const HISTORY_FILES: Record<SSMode, { url: string; stem: string }> = {
  CW: { url: 'https://supercheckhistory.com/downloads/N1MM/ARRL-SS-CW.txt', stem: 'SSCW' },
  SSB: { url: 'https://supercheckhistory.com/downloads/N1MM/ARRL-SS-SSB.txt', stem: 'SSSSB' },
}

/// A check as the file writes it — a number, `8` for 08 — as the exchange
/// sends it, or '' for none. `-1` is the file's "unknown", and so is `0`
/// nearly always: it is several times as common as any real year, which is
/// what N1MM writes for an empty number. A station first licensed in 2000
/// loses the suggestion, not the contact.
function historyCheck(value: string): string {
  const digits = value.trim()
  if (!/^\d{1,2}$/.test(digits) || Number(digits) === 0) return ''
  return digits.padStart(2, '0')
}

/// Parses a call history file in N1MM's format into a [HistoryIndex].
///
/// The `!!Order!!` line names the columns — `!!Order!!,Call,Exch1,CK,Sect,UserText`
/// in today's files, `Exch1` the precedence — and is read rather than
/// assumed, case aside, as N1MM reads it. Without one the columns are N1MM's
/// default order. Lines starting `#` are comments, other `!!` lines are N1MM
/// import directives, and either separator, comma or semicolon, is accepted.
export function parseHistory(body: string): HistoryIndex {
  let columns = ['call', 'name', 'loc1', 'loc2', 'sect', 'state', 'ck']
  const index: HistoryIndex = {}
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const fields = line.split(/[,;]/).map((field) => field.trim())
    if (/^!!order!!$/i.test(fields[0])) {
      columns = fields.slice(1).map((name) => name.toLowerCase())
      continue
    }
    if (line.startsWith('!!')) continue

    const column = (name: string) => {
      const at = columns.indexOf(name)
      return at >= 0 ? fields[at] ?? '' : ''
    }
    const call = column('call').toUpperCase()
    const section = normalizeSection(column('sect'))
    const check = historyCheck(column('ck'))
    const precedence = normalizePrecedence(column('exch1') || column('prec'))
    if (call && (section || check || precedence)) index[call] = [section, check, precedence]
  }
  return index
}

/// Each file's index once loaded, by the weekend it was kept from.
const indexes: Partial<Record<SSMode, HistoryIndex>> = {}

export function loadHistory(mode: SSMode, data: unknown): void {
  indexes[mode] = (data as HistoryIndex | null) ?? {}
}

export function removeHistory(mode: SSMode): void {
  delete indexes[mode]
}

/// What [call] sent in an earlier running, by the file of this weekend's
/// [mode] and else the other's: the same stations work both, and either is
/// better than nothing when only one has downloaded.
///
/// A portable call the file does not list (`K2LE/1`) still finds its check
/// under the plain call — the year licensed goes wherever the operator goes —
/// but not its section or precedence: where the station is today, and the
/// entry it makes from there.
export function historyFor(call: string, mode: JSONValue | undefined): { section: string; check: string; precedence: string } | undefined {
  const upper = call.trim().toUpperCase()
  if (!upper) return undefined
  const order: SSMode[] = mode === 'SSB' ? ['SSB', 'CW'] : ['CW', 'SSB']
  const files = order.map((m) => indexes[m]).filter((index): index is HistoryIndex => !!index)

  // Each part from the first file that has it: a row may carry only some.
  const entries = files.map((index) => index[upper]).filter((entry) => !!entry)
  if (entries.length) {
    const first = (at: 0 | 1 | 2) => entries.find((entry) => entry[at])?.[at] ?? ''
    return { section: first(0), check: first(1), precedence: first(2) }
  }
  const base = String(parseCallsign(upper).baseCall ?? '').toUpperCase()
  if (!base || base === upper) return undefined
  for (const index of files) {
    const entry = index[base]
    if (entry?.[1]) return { section: '', check: entry[1], precedence: '' }
  }
  return undefined
}

/// The section a station is likely in, until its section is
/// copied: the section its call info names, the one it sent in an earlier
/// running ([historyFor], this weekend's [mode] first), the lookup's guess of
/// one, its state where that is a section on its own, or, where the lookup
/// knows no state at all, the section its call names ([prefixSection]: KL7
/// and AL7, KH6, KP4, VE7…). '' for none.
///
/// A state the lookup knows wins over the call: a KH6 call living in
/// California is in one of its sections, not in PAC. The lookup has already
/// set aside the registered state of a portable call or one away from its
/// call area.
export function likelySection(their: Record<string, JSONValue>, mode: JSONValue | undefined): string {
  const guess = (their.guess as Record<string, JSONValue> | undefined) ?? {}
  const call = typeof their.call === 'string' ? their.call : ''
  const knowsState = [their.state, guess.state].some((state) => typeof state === 'string' && state.trim() !== '')
  return (
    normalizeSection(their.arrlSection) ||
    historyFor(call, mode)?.section ||
    normalizeSection(guess.arrlSection) ||
    lookupSection(their) ||
    (knowsState ? '' : prefixSection(call))
  )
}

/// What the lookup's answer is labelled with, beside each field it fills. Not
/// translated: the app compares a contact's stored sources with a fresh
/// lookup's by this label.
export const HISTORY_SOURCE = 'Call History File'

/// A call lookup's answer for an [operation] running Sweepstakes: the section
/// [call] sent in an earlier running, as `arrlSection`, and the state that
/// section puts it in where it names one. Nothing in any other operation.
///
/// Registered below every other source, so the state lands only where none of
/// them placed the station: the lookup merge never puts a lone state under
/// another source's town or pin. The section is given whatever they said.
export function historyLookup(call: string, operation: Record<string, JSONValue> | undefined): LookupResult {
  const refs = Array.isArray(operation?.refs) ? (operation.refs as Record<string, JSONValue>[]) : []
  const ref = refs.find((r) => r?.type === TYPE)
  if (!ref) return []
  const section = historyFor(call, ref.mode)?.section
  if (!section) return []
  const upper = call.trim().toUpperCase()
  const state = stateForSection(section, upper, '')
  // `arrlSection` is a field of the app's call info that the published SDK's
  // `CallInfo` type does not list yet.
  const answer: LookupResult[number] & { arrlSection: string } = {
    call: upper,
    source: HISTORY_SOURCE,
    scope: 'general',
    arrlSection: section,
    ...(state ? { state, locationScope: 'qth' as const } : {}),
  }
  return [answer]
}

/// The precedence, check and section to offer [qso]'s station in
/// [operation], from the first source that has one:
///
///   * what it sent earlier in THIS operation — copied minutes ago;
///   * Super Check History's file ([historyFor]);
///   * what it sent in an earlier Sweepstakes — its section only where the
///     lookup's state, when it is a section on its own, agrees: the station
///     can have moved, and the lookup is the fresher word on where it is.
///
/// Nothing else fills any of them: the lookup only RANKS sections
/// (`preferredSections`), and nothing but the station knows its check or the
/// entry it makes this year. A precedence offered is last year's, there to be
/// typed over.
export async function suggestedExchange(
  ctx: HookContext,
  operation: Record<string, JSONValue>,
  qso: Record<string, JSONValue> | undefined,
  mode: JSONValue | undefined,
): Promise<{ precedence: string; check: string; section: string }> {
  const their = (qso?.their as Record<string, JSONValue>) ?? {}
  const call = typeof their.call === 'string' ? their.call : ''
  const { here, before } = await priorSent(ctx, {
    call,
    operation,
    qso,
    refTypes: [TYPE],
    read: {
      precedence: (ref) => normalizePrecedence(ref.theirPrecedence),
      check: (ref) => normalizeCheck(ref.theirCheck),
      section: (ref) => normalizeSection(ref.theirSection),
    },
  })
  const file = historyFor(call, mode)
  const looked = lookupSection(their)
  return {
    precedence: here.precedence || file?.precedence || before.precedence,
    check: here.check || file?.check || before.check,
    section: here.section || file?.section || (looked && looked !== before.section ? '' : before.section),
  }
}
