// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Now Logging (extension API 22, `host.updateDraft`): while it is on for a pass, each new contact the operator starts is
// tagged with the satellite as Ham2K's Satellites activity tags it (the ref `SO-50/145.85/fm`, which exports as SAT_NAME,
// PROP_MODE and BAND_RX), and given the satellite's uplink frequency and mode, the fields the activity's `SAT SO-50`
// command sets. Each contact is tagged once, when it is new, so whatever the operator then changes on it stays changed.
// It runs from when the operator switches it on until they stop it, or leave the pass for the list: never on a clock, since
// contacts are often logged well after the satellite has set. It is separate from Doppler tracking, which keeps the radio on the satellite.

import type { Satellite } from "./data.ts"
import { linksOf } from "./tracking.ts"

/// The ref type Ham2K's Satellites activity reads.
export const SATELLITE_REF = "satellite"

export interface Ref {
  type: string
  ref: string
  [key: string]: unknown
}

/// The activity's code for a transponder, `AO-7/145.85/linear`: the satellite, its uplink's bottom and its mode. The
/// uplink is the one tracking uses, the first the list has plausibly, else the first at all; the bare name with none.
export function satelliteRef(satellite: Satellite): Ref | null {
  const up = linksOf(satellite).up ?? satellite.uplinks[0]
  return up ? { type: SATELLITE_REF, ref: `${satellite.name}/${up.lowerMHz}/${up.mode}` } : { type: SATELLITE_REF, ref: satellite.name }
}

/// The refs a contact should have: its own, with any other satellite's taken off and this one's on; null when it has this one already.
export function refsWith(current: unknown, ref: Ref): Ref[] | null {
  const refs = Array.isArray(current) ? (current as Ref[]).filter((r) => r && typeof r.type === "string") : []
  if (refs.some((r) => r.type === SATELLITE_REF && r.ref === ref.ref)) return null
  return [...refs.filter((r) => r.type !== SATELLITE_REF), ref]
}

/// What Now Logging puts on each new contact of one pass. Plain data, so it can be kept across a restart.
export interface LoggingTag {
  name: string
  aos: number
  los: number
  ref: Ref
  /// The uplink, in kHz as a contact's `freq` is: the transponder's bottom edge, as the Satellites activity tunes to.
  uplinkKHz?: number
  /// FM for an FM satellite, USB for a linear one.
  mode?: string
  /// The operation that was in front when it was switched on: contacts in another operation are left alone.
  operationUuid?: string
}

export function tagFor(satellite: Satellite, aos: number, los: number, operationUuid?: string): LoggingTag | null {
  const ref = satelliteRef(satellite)
  if (!ref) return null
  const up = linksOf(satellite).up ?? satellite.uplinks[0]
  const kind = (up?.mode || satellite.modulation || "").toLowerCase()
  const mode = kind === "fm" ? "FM" : kind === "linear" || kind === "ssb" || kind === "usb" ? "USB" : undefined
  return {
    name: satellite.name,
    aos,
    los,
    ref,
    ...(up && up.lowerMHz > 0 ? { uplinkKHz: Math.round(up.lowerMHz * 1_000_000) / 1000 } : {}),
    ...(mode ? { mode } : {}),
    ...(operationUuid ? { operationUuid } : {}),
  }
}

/// A tag read back from storage, or null when it is not one.
export function tagOf(value: unknown): LoggingTag | null {
  const v = value as Partial<LoggingTag> | null
  if (!v || typeof v !== "object" || typeof v.name !== "string" || typeof v.aos !== "number" || typeof v.los !== "number") return null
  if (!v.ref || typeof v.ref.ref !== "string" || v.ref.type !== SATELLITE_REF) return null
  return {
    name: v.name,
    aos: v.aos,
    los: v.los,
    ref: { type: SATELLITE_REF, ref: v.ref.ref },
    ...(typeof v.uplinkKHz === "number" ? { uplinkKHz: v.uplinkKHz } : {}),
    ...(typeof v.mode === "string" ? { mode: v.mode } : {}),
    ...(typeof v.operationUuid === "string" ? { operationUuid: v.operationUuid } : {}),
  }
}

const SIDEBAND = ["USB", "LSB", "SSB", "CW"]

/// The fields to lay over a contact to tag it: the satellite's ref, and with `radio`, the uplink and the mode. A linear
/// satellite's contact already in sideband or CW keeps its mode, which is the operator's choice. Null when there is nothing to change.
export function patchFor(tag: LoggingTag, draft: Record<string, unknown>, radio: boolean): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {}
  const refs = refsWith(draft.refs, tag.ref)
  if (refs) patch.refs = refs
  if (radio && tag.uplinkKHz) {
    const freq = Number(draft.freq)
    if (!Number.isFinite(freq) || Math.abs(freq - tag.uplinkKHz) >= 0.5) patch.freq = tag.uplinkKHz
  }
  if (radio && tag.mode) {
    const mode = String(draft.mode ?? "").toUpperCase()
    if (tag.mode === "FM" ? mode !== "FM" : !SIDEBAND.includes(mode)) patch.mode = tag.mode
  }
  return Object.keys(patch).length ? patch : null
}

/// Which contact a draft is: a new one comes with each contact logged, and with each wiped.
export function draftKey(draft: Record<string, unknown> | undefined, qsoCount: number | undefined): string {
  const uuid = typeof draft?.uuid === "string" ? draft.uuid : typeof draft?.key === "string" ? draft.key : ""
  return `${qsoCount ?? ""}|${uuid}`
}

/// `145.85 FM`, for the indicator.
export function tagDetail(tag: LoggingTag): string {
  return [tag.uplinkKHz ? `${(tag.uplinkKHz / 1000).toFixed(3)} MHz` : "", tag.mode ?? ""].filter(Boolean).join(" ")
}

/// Which pass is being logged, if any, and which contact was last tagged.
export class ContactFiller {
  private tag: LoggingTag | null = null
  private done: string | null = null

  start(satellite: Satellite, aos: number, los: number, operationUuid?: string): LoggingTag | null {
    this.tag = tagFor(satellite, aos, los, operationUuid)
    this.done = null
    return this.tag
  }

  /// Takes up a tag kept from before a restart.
  restore(tag: LoggingTag | null, now: number): void {
    if (this.tag || !tag) return
    this.tag = tag
  }

  stop(): void {
    this.tag = null
    this.done = null
  }

  isFilling(name: string, los: number): boolean {
    return this.tag !== null && this.tag.name === name && Math.abs(this.tag.los - los) < 120_000
  }

  /// The tag, while it is on, before rise and after set too.
  current(now: number): LoggingTag | null {
    return this.tag
  }

  /// The tag to put on contacts at `now`: from when the operator switches it on until they stop it.
  tagAt(now: number): LoggingTag | null {
    return this.current(now)
  }

  /// The ref to put on the contact at `now`, or null when it is off.
  refAt(now: number): Ref | null {
    return this.tagAt(now)?.ref ?? null
  }

  /// What to lay over the draft `key` of `operationUuid` at `now`, once per contact: null when it is off, the contact is
  /// in another operation, or it has been tagged already. Call `tagged` once the app has taken it.
  patchAt(now: number, draft: Record<string, unknown> | undefined, key: string, operationUuid: string | undefined, radio: boolean): Record<string, unknown> | null {
    const tag = this.tagAt(now)
    if (!tag || key === this.done) return null
    if (tag.operationUuid && operationUuid && tag.operationUuid !== operationUuid) return null
    // Where the app did not hand over the contact, it is tagged all the same: a new contact has no refs of its own to keep.
    const patch = patchFor(tag, draft ?? {}, radio)
    if (!patch) this.done = key
    return patch
  }

  /// Whether `patchAt` would look at this contact at all, so that the radio is asked about only for a contact still to tag.
  wouldTag(now: number, key: string, operationUuid: string | undefined): boolean {
    const tag = this.tagAt(now)
    return !!tag && key !== this.done && !(tag.operationUuid && operationUuid && tag.operationUuid !== operationUuid)
  }

  tagged(key: string): void {
    this.done = key
  }

  get name(): string | undefined {
    return this.tag?.name
  }
}
