// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Marks an event station wherever the app looks it up: its gift's emoji on a
// spot's row, a note naming the gift in its call info, and the gift as the
// station's name.

import type { AnnotatedCallInfo, CallInfoLookup, HookContext, JSONValue, LookupResult } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { baseCallOf, eventStationAt } from "./program.ts"

type CallInfoLookupWithNote = CallInfoLookup & { note?: string; emoji?: string }
type LookupArgs = { callInfo: AnnotatedCallInfo; qso: Record<string, JSONValue>; operation: Record<string, JSONValue> }

/// Above QRZ (99), so the gift outranks the name of the trustee the call is
/// licensed to; the guess keeps the first answer for each field, in priority
/// order.
export const NAME_PRIORITY = 101

/// The station a lookup is about, at the moment its contact was made. The
/// spots board asks with no contact at all, about a station on the air now:
/// the app clock, which the sandbox's `Date` follows.
function stationFor({ callInfo, qso }: LookupArgs) {
  const call = callInfo.baseCall?.toUpperCase() || baseCallOf({ call: callInfo.call ?? "" })
  const at = typeof qso?.startAtMillis === "number" ? qso.startAtMillis : Date.now()
  const found = call ? eventStationAt(call, at) : undefined
  return found && { ...found, call: (callInfo.call || call)!.toUpperCase() }
}

/// The note and the emoji, at the default priority: an operator's own call
/// note (100) comes first.
export async function lookupCall(args: LookupArgs, ctx: Pick<HookContext, "locale">): Promise<LookupResult> {
  const found = stationFor(args)
  if (!found) return []
  const { emoji, label } = found.station
  const note = tFor(ctx)(found.bonus ? "noteBonus" : "noteDay", { emoji, label })
  const result: CallInfoLookupWithNote = { call: found.call, source: "12-days", scope: "general", note, emoji, notes: [note] }
  return [result]
}

/// The gift as the station's name, which the logged contact keeps with its
/// guess and the log, call info and an ADIF export's NAME read. A bonus
/// station has no gift and keeps its operator's name.
export async function lookupName(args: LookupArgs): Promise<LookupResult> {
  const found = stationFor(args)
  if (!found || found.bonus) return []
  return [{ call: found.call, source: "12-days", scope: "general", name: found.station.label }]
}
