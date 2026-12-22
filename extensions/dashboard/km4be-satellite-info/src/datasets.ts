// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// The files the catalog is made of, as the app's own offline datasets (`dataFile`): the app downloads each one, keeps it in its
// database, and refreshes it when it is older than `maxAgeInDays`, on its own schedule and whether or not this panel is open. That is
// what lets the orbits outlast a restart (an extension's own `kv` is memory and holds at most 4096 characters an entry) and keeps
// CelesTrak, which blocks addresses that ask too often, to one request every few days. The panel only reads the rows.

import type { DataFileDefinition, HookContext } from "@ham2k/extension-sdk"

import manifest from "../manifest.json" with { type: "json" }
import { addedSatellites, ELEMENTS_URL, LIST_CATEGORY, LIST_URL, ORBITS_CATEGORY, SATNOGS_CATEGORY, satnogsUrl } from "./data.ts"
import type { Omm } from "./orbit.ts"

const str = (v: unknown): string => (typeof v === "string" ? v : "")

/// The satellites the Ham2K list names, a row each: its frequencies are in the row's data, as the list gives them.
export const listFile: DataFileDefinition = {
  key: `${manifest.key}-list`,
  name: (_args: Record<string, never>, _ctx: HookContext) => "Amateur satellites",
  description: (_args: Record<string, never>, _ctx: HookContext) => "The amateur satellites, with their frequencies and modes",
  url: LIST_URL,
  maxAgeInDays: 7,
  fetchType: "json",
  category: LIST_CATEGORY,
  jsonToLookupEntry: (entry: Record<string, any>) => {
    const name = str(entry?.name).trim()
    // The list is kept by hand: an entry with no name is dropped, and the rest are kept.
    if (!name) return null
    return { key: name, name, data: { number: entry.number, modulation: entry.modulation, uplinks: entry.uplinks, downlinks: entry.downlinks } }
  },
}

/// CelesTrak's amateur group, a row each by NORAD number: the whole element set, which is what places the satellite. The file is kept for
/// three days: an orbit drifts by a kilometer or two a day, which moves a pass by well under a minute.
export const orbitsFile: DataFileDefinition = {
  key: `${manifest.key}-orbits`,
  name: (_args: Record<string, never>, _ctx: HookContext) => "Satellite orbits",
  description: (_args: Record<string, never>, _ctx: HookContext) => "Orbital elements of the amateur satellites, for working out passes",
  url: ELEMENTS_URL,
  maxAgeInDays: 3,
  fetchType: "json",
  category: ORBITS_CATEGORY,
  jsonToLookupEntry: (entry: Record<string, any>) => {
    const id = entry?.NORAD_CAT_ID
    if (typeof id !== "number" || !Number.isFinite(id) || typeof entry?.EPOCH !== "string") return null
    return { key: String(id), name: str(entry.OBJECT_NAME), data: entry }
  },
}

/// A TLE field written with an assumed decimal point and a power of ten, like ` 69413-3` for 0.69413e-3.
const assumed = (field: string): number => {
  const m = /^\s*([+-]?)(\d+)([+-]\d)\s*$/.exec(field)
  return m ? Number(`${m[1]}0.${m[2]}e${m[3]}`) : 0
}

/// A two-line element set as the OMM object CelesTrak would give for it, so that one kind of element set places every satellite.
/// `norad` is given, since a TLE writes one past 99999 in letters (Alpha-5). Null when the lines are not a TLE.
export function tleToOmm(name: string, line1: string, line2: string, norad: number): Omm | null {
  if (!/^1 /.test(line1) || !/^2 /.test(line2) || line1.length < 64 || line2.length < 63) return null
  const yy = Number(line1.slice(18, 20))
  const day = Number(line1.slice(20, 32))
  if (!Number.isFinite(yy) || !Number.isFinite(day)) return null
  const epoch = new Date(Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (day - 1) * 86_400_000)
  const omm = {
    OBJECT_NAME: name,
    OBJECT_ID: "",
    EPOCH: epoch.toISOString().replace("Z", ""),
    MEAN_MOTION: Number(line2.slice(52, 63)),
    ECCENTRICITY: Number(`0.${line2.slice(26, 33).trim()}`),
    INCLINATION: Number(line2.slice(8, 16)),
    RA_OF_ASC_NODE: Number(line2.slice(17, 25)),
    ARG_OF_PERICENTER: Number(line2.slice(34, 42)),
    MEAN_ANOMALY: Number(line2.slice(43, 51)),
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: line1.charAt(7) || "U",
    NORAD_CAT_ID: norad,
    ELEMENT_SET_NO: Number(line1.slice(64, 68)) || 999,
    REV_AT_EPOCH: Number(line2.slice(63, 68)) || 0,
    BSTAR: assumed(line1.slice(53, 61)),
    MEAN_MOTION_DOT: Number(line1.slice(33, 43)),
    MEAN_MOTION_DDOT: assumed(line1.slice(44, 52)),
  }
  const numbers = [omm.MEAN_MOTION, omm.ECCENTRICITY, omm.INCLINATION, omm.RA_OF_ASC_NODE, omm.ARG_OF_PERICENTER, omm.MEAN_ANOMALY, omm.BSTAR, omm.MEAN_MOTION_DOT]
  return numbers.every(Number.isFinite) && omm.MEAN_MOTION > 0 ? (omm as unknown as Omm) : null
}

/// SatNOGS's element set for a satellite we add ourselves (see `CuratedInfo.add`), one file each: its API answers for one NORAD number
/// at a time, as a list of `{ tle0, tle1, tle2, norad_cat_id }`. Kept as long as CelesTrak's.
export const satnogsFile = (norad: number): DataFileDefinition => ({
  key: `${manifest.key}-satnogs-${norad}`,
  name: (_args: Record<string, never>, _ctx: HookContext) => `Satellite orbit ${norad} (SatNOGS)`,
  description: (_args: Record<string, never>, _ctx: HookContext) => "The orbit of a new amateur satellite that CelesTrak's list may not have yet, from SatNOGS",
  url: satnogsUrl(norad),
  maxAgeInDays: 3,
  fetchType: "json",
  category: SATNOGS_CATEGORY,
  jsonToLookupEntry: (entry: Record<string, any>) => {
    const id = entry?.norad_cat_id
    if (id !== norad) return null
    const omm = tleToOmm(str(entry.tle0).replace(/^0 /, "").trim(), str(entry.tle1), str(entry.tle2), id)
    return omm ? { key: String(id), name: omm.OBJECT_NAME, data: omm as unknown as Record<string, unknown> } : null
  },
})

/// One SatNOGS file for each satellite we add.
export const satnogsFiles = (): DataFileDefinition[] => [...new Set(addedSatellites().flatMap((s) => s.norad ?? []))].map(satnogsFile)
