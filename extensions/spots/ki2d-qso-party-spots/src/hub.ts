// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The QSO Party Hub (qsopartyhub.com): one HTML page of spots per party, and
// one form per party that takes a new one. No API — the table is scraped
// off the page and the spot is the same form the site's own button submits.
//
// Plain http, because the Hub serves nothing else. The app fetches it over
// https through its own proxy from extension API 4 on — which is why the
// manifest declares 4: an older app refuses any http URL.

import { bandForFrequency, modeForFrequency } from "@ham2k/lib-operation-data"
import { fmtFreq, parseFreq } from "@ham2k/lib-format-tools"
import type { QsoPartyIdentity } from "@ham2k/qso-parties/identity"
import type { Spot, SpotRef } from "@ham2k/extension-sdk"

import { parkRefs, type HubParkEvent } from "./gapota.ts"

export const HUB_BASE = 'http://qsopartyhub.com'

/// What every spot from either feed is stamped with — app-polo's `qp`
/// extension's key, which is what it stamps its own. The feed a spot came
/// from is in `sourceInfo.source`.
export const SPOT_SOURCE = 'qp'

/// A party's page or the park event's: both are named the same way.
type HubPage = Pick<QsoPartyIdentity, 'hubTablePage' | 'hubSpotPage'>

export function hubTableUrl(party: HubPage): string {
  return `${HUB_BASE}/${party.hubTablePage}-table.php`
}

export function hubSpotUrl(party: HubPage): string {
  return `${HUB_BASE}/${party.hubSpotPage}-spots.php`
}

/// Which of the parties sharing a hub page a county code belongs to. A row
/// on the page says the county and not the party, and the May page carries
/// four: a state-prefixed code (`MAWOR`, `ORDES`, `INADA`) names its state,
/// and Delaware's three (`NDE`, `KDE`, `SDE`) end in theirs. A code that
/// names none of them is filed under the first party — the page was read on
/// its behalf, and a spot with a party is worth more than one dropped.
export function partyForCounty(code: string, parties: QsoPartyIdentity[]): QsoPartyIdentity {
  const upper = code.toUpperCase()
  if (upper.length >= 5) {
    const byPrefix = parties.find((party) => party.states.includes(upper.slice(0, 2)))
    if (byPrefix) return byPrefix
  }
  const bySuffix = parties.find((party) => party.states.includes(upper.slice(-2)))
  return bySuffix ?? parties[0]
}

/// One row of a hub page: TIME (UTC), SPOT (the call), FREQ, the place — QTH
/// (a county code) on a party's page, PARK on Georgia State Parks on the
/// Air's — COMMENT and POSTER.
export interface HubRow {
  timeInMillis: number
  call: string
  freq: number
  place: string
  comment: string
  poster: string
}

/// The page carries `<table id=spots>` with a header row and then one row per
/// spot. Cells may hold markup; only their text is read.
///
/// One row per station, the NEWEST: the hub keeps every spot ever posted for
/// the weekend, and a mobile that has moved five times is five rows there
/// and one station here.
export function readHubRows(html: string): HubRow[] {
  const table = html.match(/<table id=spots>(.*?)<\/table>/ms)?.[1] ?? ''
  const rows = table.match(/<tr[^>]*>.*?<\/tr>/gs) ?? []
  rows.shift()

  const newest = new Map<string, HubRow>()
  for (const row of rows) {
    const cells = (row.match(/<td[^>]*>(.*?)<\/td>/gs) ?? []).map((cell) => cell.replace(/<[^>]*>/g, '').trim())
    const [time, call, freqText, place, comment, poster] = cells
    if (!call) continue
    const freq = parseFreq(freqText ?? '')
    if (!freq) continue
    // The time is UTC with no marker ('2026-05-02 14:03:11'); parsed as local
    // time every spot would move by the operator's offset. An unreadable
    // time is 0, never NaN, so the newest-wins comparison below stays total.
    const parsedTime = Date.parse(`${(time ?? '').replace(' ', 'T')}Z`)
    const timeInMillis = Number.isNaN(parsedTime) ? 0 : parsedTime

    const read: HubRow = {
      timeInMillis,
      call: call.toUpperCase(),
      freq,
      place: place ?? '',
      comment: comment ?? '',
      poster: poster ?? '',
    }
    const held = newest.get(read.call)
    if (!held || timeInMillis >= held.timeInMillis) newest.set(read.call, read)
  }
  return [...newest.values()]
}

/// A row as a spot, labelled `NEQP: MAWOR • comment`, carrying [refs].
function hubSpot(row: HubRow, short: string, refs: SpotRef[]): Spot {
  return {
    their: { call: row.call },
    freq: row.freq,
    band: bandForFrequency(row.freq),
    mode: modeForFrequency(row.freq, { ituRegion: 2 }) || undefined,
    refs,
    spot: {
      timeInMillis: row.timeInMillis,
      source: SPOT_SOURCE,
      label: `${short}: ${[row.place, row.comment].filter((x) => x).join(' • ')}`,
      sourceInfo: {
        source: 'QP Hub',
        ...(row.comment ? { comments: row.comment } : {}),
        ...(row.poster ? { spotter: row.poster.toUpperCase() } : {}),
      },
    },
  }
}

/// A party's page. [parties] are the ones whose page this is — one, or the
/// several that share it.
export function parseHubTable(html: string, parties: QsoPartyIdentity[]): Spot[] {
  return readHubRows(html).map((row) => {
    const party = row.place ? partyForCounty(row.place, parties) : parties[0]
    return hubSpot(row, party.short, row.place ? [partyRef(party, row.place)] : [])
  })
}

/// Georgia State Parks on the Air's page, whose place is a POTA park: each
/// spot carries the park as POTA's own hunting ref.
export function parseParkHubTable(html: string, event: HubParkEvent): Spot[] {
  return readHubRows(html).map((row) => hubSpot(row, event.short, parkRefs(row.place)))
}

/// The ref a spot carries for the party, with the county in `location` —
/// which is what the party's exchange field reads once the spot becomes a
/// QSO — and in `ref`, which is what the spots panel tells two stations apart
/// by. The engine reads no `ref` on its own type, so the copy costs nothing.
export function partyRef(party: QsoPartyIdentity, county: string): { type: string; ref: string; location: string } {
  const code = county.toUpperCase()
  return { type: party.refType, ref: code, location: code }
}

export interface HubSpotFields {
  call: string
  freq: number
  /// Every county the operation is in, or every listed park; the first is
  /// the form's `county` field and the rest go into the comment, which is
  /// where the hub's own county-line posts put them.
  places: string[]
  comment?: string
  poster?: string
}

/// The form the hub's own page submits, urlencoded. `[via Ham2K]` is what
/// app-polo appends, so a spot from either app reads the same on the hub.
export function hubSpotBody({ call, freq, places, comment, poster }: HubSpotFields): string {
  const fields: Record<string, string> = {
    station: call,
    frequency: fmtFreq(freq) || '00',
    county: places[0] ?? '',
    comment: [places.length > 1 ? places.join('/') : '', comment ?? '', '[via Ham2K]'].filter((x) => x).join(' '),
    poster: poster ?? '',
  }
  return Object.entries(fields)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
}
