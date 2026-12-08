// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Georgia State Parks on the Air, the one event the QSO Party Hub carries that
// is not a QSO party. Its page (`gapota`) is a party page in every way but the
// place: the hub's `county` field holds a POTA park number, and the table's
// fourth column is PARK.
//
// The event is `ham2k-gaspota`'s. What this source needs of it — the ref an
// operation carries, the weekend, the 52 parks — is copied here rather than
// imported, because a bundle carries no other extension's code;
// `gapota.test.ts` holds the copy to that extension's own.

import type { SpotRef } from "@ham2k/extension-sdk"

import parks from "./gapota-parks.json" with { type: "json" }

export interface HubParkEvent {
  /// What the spots are labelled with, `GAPOTA: US-2165`.
  short: string
  /// The hub's page for the event, as a party's: `-table.php` lists its spots,
  /// `-spots.php` takes a new one.
  hubTablePage: string
  hubSpotPage: string
  /// The event's weekend, UTC millis.
  periods: { startMillis: number; endMillis: number }[]
}

/// §2 of the 2027 rules: 1200 UTC, April 17, to 2359 UTC, April 18. Moves each
/// year with `ham2k-gaspota`'s `src/event.ts`.
export const GAPOTA: HubParkEvent = {
  short: 'GAPOTA',
  hubTablePage: 'gapota',
  hubSpotPage: 'gapota',
  periods: [{ startMillis: Date.UTC(2027, 3, 17, 12, 0), endMillis: Date.UTC(2027, 3, 18, 23, 59) }],
}

/// The 52 parks the event lists, as POTA references — the hub's own choices
/// for the field.
export const GAPOTA_PARKS: ReadonlySet<string> = new Set(parks)

/// The ref types `ham2k-gaspota` answers for: its own, and the one the app's
/// combined State Parks extension wrote, `{type: 'stateparks', ref: 'GASP'}`.
const TYPE = 'gaspota'
const LEGACY_TYPE = 'stateparks'
const LEGACY_KEY = 'GASP'

const POTA_ACTIVATION = 'potaActivation'
const POTA_HUNTING = 'pota'

function refsOf(operation: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(operation.refs) ? (operation.refs as Record<string, unknown>[]).filter((r) => r && typeof r === 'object') : []
}

/// Whether [operation] is set up for Georgia State Parks on the Air.
export function isGapotaOperation(operation: Record<string, unknown>): boolean {
  return refsOf(operation).some(
    (ref) => ref.type === TYPE || (ref.type === LEGACY_TYPE && String(ref.ref ?? '').toUpperCase() === LEGACY_KEY),
  )
}

/// Every POTA park [operation] is activating, in its own order.
export function activatedParksOf(operation: Record<string, unknown>): string[] {
  const parks = refsOf(operation)
    .filter((ref) => ref.type === POTA_ACTIVATION)
    .map((ref) => String(ref.ref ?? '').trim().toUpperCase())
    .filter((park) => park)
  return [...new Set(parks)]
}

/// The listed Georgia parks [operation] is activating, in its own order. A
/// park it activates alongside that the event does not list (a trail crossing
/// a state park) is not the event's, and is left to POTA's own spot.
export function gapotaParksOf(operation: Record<string, unknown>): string[] {
  return activatedParksOf(operation).filter((park) => GAPOTA_PARKS.has(park))
}

/// A POTA reference as the hub's PARK column holds it, `US-2165`.
const POTA_REFERENCE = /\b[A-Z0-9]{1,4}-\d{4,5}\b/g

/// The refs a hunted park's spot carries: POTA's own hunting ref, which is what
/// logging the spot puts on the contact, and what GA SPOTA scores it from. A
/// field typed by hand may name two parks (`US-2165/US-2170`), and each is
/// one; any other text is kept on the spot's label and makes none.
export function parkRefs(place: string): SpotRef[] {
  const codes = place.toUpperCase().match(POTA_REFERENCE) ?? []
  return [...new Set(codes)].map((ref) => ({ type: POTA_HUNTING, ref }))
}
