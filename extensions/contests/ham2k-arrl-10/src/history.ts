// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Super Check History's call history file for the ARRL 10-Meter Contest: the
// state, province or Mexican state each station sent in earlier runnings, from
// the logs sent to Super Check Partial (supercheckhistory.com), in N1MM
// Logger+'s format and at the same address from one update to the next.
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
import { CANADIAN_PROVINCES, US_STATES, adifState, lookupLocation, normalizeLocation, prefixLocation } from "./exchange.ts"

/// What a station sent, by call: its location. A plain string per call: the
/// host caches this as JSON and replays it at every start, and there are some
/// fourteen thousand of them.
export type HistoryIndex = Record<string, string>

/// Where the file is published.
export const HISTORY_URL = 'https://supercheckhistory.com/downloads/N1MM/ARRL-10M.txt'

/// Parses a call history file in N1MM's format into a [HistoryIndex].
///
/// The `!!Order!!` line names the columns — `!!Order!!,Call,Exch1,UserText`
/// in today's file, `Exch1` the location, which N1MM's own files call
/// `State` — and is read rather than assumed, case aside, as N1MM reads it.
/// Without one the columns are N1MM's default order. Lines starting `#` are
/// comments, other `!!` lines are N1MM import directives, and either
/// separator, comma or semicolon, is accepted. A row whose location is not
/// one of the 97 is skipped.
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
    const location = normalizeLocation(column('state')) || normalizeLocation(column('exch1'))
    if (call && location) index[call] = location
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

/// The location [call] sent in an earlier running, or ''. A portable call the
/// file does not list (`K2LE/1`) finds nothing under the plain call: the
/// location is wherever the station is today.
export function historyFor(call: string): string {
  const upper = call.trim().toUpperCase()
  if (!upper || !index) return ''
  return index[upper] ?? ''
}

/// The location a station is likely in, until its location is copied: the one
/// it sent in an earlier running ([historyFor]), the lookup's state, or,
/// where the lookup knows no state at all, the one its call names
/// ([prefixLocation]: KL7, KH6, VE7…). '' for none.
export function likelyLocation(their: Record<string, JSONValue>): string {
  const guess = (their.guess as Record<string, JSONValue> | undefined) ?? {}
  const call = typeof their.call === 'string' ? their.call : ''
  const knowsState = [their.state, guess.state].some((state) => typeof state === 'string' && state.trim() !== '')
  return historyFor(call) || lookupLocation(their) || (knowsState ? '' : prefixLocation(call))
}

/// What the lookup's answer is labelled with, beside each field it fills. Not
/// translated: the app compares a contact's stored sources with a fresh
/// lookup's by this label.
export const HISTORY_SOURCE = 'Call History File'

/// A call lookup's answer for an [operation] running the contest: the state
/// or province [call] sent in an earlier running. Nothing in any other
/// operation, and nothing for a Mexican state, which is no ADIF STATE.
///
/// Registered below every other source, so the state lands only where none of
/// them placed the station.
export function historyLookup(call: string, operation: Record<string, JSONValue> | undefined): LookupResult {
  const refs = Array.isArray(operation?.refs) ? (operation.refs as Record<string, JSONValue>[]) : []
  if (!refs.some((r) => r?.type === TYPE)) return []
  const location = historyFor(call)
  if (!(location in US_STATES) && !(location in CANADIAN_PROVINCES)) return []
  return [{ call: call.trim().toUpperCase(), source: HISTORY_SOURCE, scope: 'general', state: adifState(location), locationScope: 'qth' }]
}

/// The location to offer [qso]'s station in [operation], from the first
/// source that has one:
///
///   * what it sent earlier in THIS operation — copied minutes ago;
///   * Super Check History's file ([historyFor]);
///   * what it sent in an earlier running — only where the lookup's state
///     agrees: the station can have moved, and the lookup is the fresher word
///     on where it is.
///
/// The lookup itself only RANKS the picker.
export async function suggestedLocation(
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
    read: { location: (ref) => normalizeLocation(ref.theirLocation) },
  })
  const looked = lookupLocation(their)
  return here.location || historyFor(call) || (looked && looked !== before.location ? '' : before.location)
}

/// The station [call] is, for the dupe rule: W1AW and W1AW/7 are the same
/// station (COND.2.1).
export function stationOf(call: string): string {
  const upper = call.trim().toUpperCase()
  return String(parseCallsign(upper).baseCall ?? upper) || upper
}
