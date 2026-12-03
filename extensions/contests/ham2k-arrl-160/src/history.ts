// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// N1MM Logger+'s call history file for the ARRL 160-Meter Contest: the section
// each station sent in earlier runnings, as one contributor keeps it (VE2FK at
// the time of writing). Published as `ARRL160-2026-001-2.txt` and renamed with
// every update, so the host finds the newest from its stem
// (`n1mm-history:ARRL160`).
//
// What it holds is offered as a suggestion the operator overwrites, never as
// the exchange itself: log what you copy.
//
// Separate from index.ts so it can be unit-tested: index.ts calls
// `defineExtension` at import time.

import type { HookContext, JSONValue, LookupResult } from "@ham2k/extension-sdk"
import { parseCallsign } from "@ham2k/lib-callsigns"
import { priorSent } from "@ham2k/lib-contest-exchange"

import { TYPE } from "./type.ts"
import { lookupSection, normalizeSection, prefixSection, stateForSection } from "./exchange.ts"

/// What a station sent, by call: its section. A plain string per call: the
/// host caches this as JSON and replays it at every start, and there are some
/// eleven thousand of them.
export type HistoryIndex = Record<string, string>

/// The stem every update of the file is named from.
export const HISTORY_STEM = 'ARRL160'

/// Parses an N1MM call history file into a [HistoryIndex].
///
/// The `!!Order!!` line names the columns — `!!Order!!,Call,Exch1,` in
/// today's file, `Exch1` being the section — and is read rather than assumed,
/// case aside, as N1MM reads it; a `Sect` column is read as the section too.
/// Without one the columns are N1MM's default order. Lines starting `#` are
/// comments, other `!!` lines are N1MM import directives, and either
/// separator, comma or semicolon, is accepted. A row whose section is not one
/// of the 85 is skipped.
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
    const section = normalizeSection(column('exch1')) || normalizeSection(column('sect'))
    if (call && section) index[call] = section
  }
  return index
}

let index: HistoryIndex | undefined

export function loadHistory(data: unknown): void {
  index = (data as HistoryIndex | null) ?? {}
}

export function removeHistory(): void {
  index = undefined
}

/// The section [call] sent in an earlier running, or ''. A portable call the
/// file does not list (`K2LE/1`) finds nothing under the plain call: the
/// section is wherever the station is today.
export function historyFor(call: string): string {
  const upper = call.trim().toUpperCase()
  if (!upper || !index) return ''
  return index[upper] ?? ''
}

/// The section a station is likely in, until its section is copied: the
/// section its call info names, the one it sent in an earlier running
/// ([historyFor]), the lookup's guess of one, its state where that is a
/// section on its own, or, where the lookup knows no state at all, the
/// section its call names ([prefixSection]: KL7 and AL7, KH6, KP4, VE7…). ''
/// for none.
///
/// A state the lookup knows wins over the call: a KH6 call living in
/// California is in one of its sections, not in PAC.
export function likelySection(their: Record<string, JSONValue>): string {
  const guess = (their.guess as Record<string, JSONValue> | undefined) ?? {}
  const call = typeof their.call === 'string' ? their.call : ''
  const knowsState = [their.state, guess.state].some((state) => typeof state === 'string' && state.trim() !== '')
  return (
    normalizeSection(their.arrlSection) ||
    historyFor(call) ||
    normalizeSection(guess.arrlSection) ||
    lookupSection(their) ||
    (knowsState ? '' : prefixSection(call))
  )
}

/// What the lookup's answer is labelled with, beside each field it fills. Not
/// translated: the app compares a contact's stored sources with a fresh
/// lookup's by this label.
export const HISTORY_SOURCE = 'Call History File'

/// A call lookup's answer for an [operation] running the contest: the section
/// [call] sent in an earlier running, as `arrlSection`, and the state that
/// section puts it in where it names one. Nothing in any other operation.
///
/// Registered below every other source, so the state lands only where none of
/// them placed the station.
export function historyLookup(call: string, operation: Record<string, JSONValue> | undefined): LookupResult {
  const refs = Array.isArray(operation?.refs) ? (operation.refs as Record<string, JSONValue>[]) : []
  if (!refs.some((r) => r?.type === TYPE)) return []
  const section = historyFor(call)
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

/// The section to offer [qso]'s station in [operation], from the first source
/// that has one:
///
///   * what it sent earlier in THIS operation — copied minutes ago;
///   * N1MM's call history ([historyFor]);
///   * what it sent in an earlier running — only where the lookup's state,
///     when it is a section on its own, agrees: the station can have moved,
///     and the lookup is the fresher word on where it is.
///
/// The lookup itself only RANKS sections (`preferredSections`).
export async function suggestedSection(
  ctx: HookContext,
  operation: Record<string, JSONValue>,
  qso: Record<string, JSONValue> | undefined,
): Promise<string> {
  const their = (qso?.their as Record<string, JSONValue>) ?? {}
  const call = typeof their.call === 'string' ? their.call : ''
  const { here, before } = await priorSent(ctx, {
    call,
    operation,
    qso,
    refTypes: [TYPE],
    read: { section: (ref) => normalizeSection(ref.theirSection) },
  })
  const looked = lookupSection(their)
  return here.section || historyFor(call) || (looked && looked !== before.section ? '' : before.section)
}

/// The station [call] is, for the dupe rule: W1AW and W1AW/7 are the same
/// station (COND.2.1).
export function stationOf(call: string): string {
  const upper = call.trim().toUpperCase()
  return String(parseCallsign(upper).baseCall ?? upper) || upper
}
