// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import manifest from "../manifest.json" with { type: "json" }
import { addedSatellites, buildCatalog, loadCatalog, newest, parseElements, parseList, SATNOGS_CATEGORY, satnogsUrl } from "./data.ts"
import { datasetCalls, downloaded } from "./datasetTesting.ts"
import { satnogsFile, satnogsFiles, tleToOmm } from "./datasets.ts"
import { AO7, ELEMENTS, LIST } from "./fixtures.ts"
import { forgetAll } from "./memory.ts"
import { findPasses, satrecFromOmm, subPoint } from "./orbit.ts"
import { loadExtension } from "./sdkGapTesting.ts"

// SatNOGS's answer for SO-131 (UNNE-1B), 2026-12-11, an Alpha-5 TLE.
export const SO131_SATNOGS = {
  tle0: "0 UNNE-1B",
  tle1: "1 A1101U 26227CP  26344.71891474  .00014809  00000-0  69413-3 0  9990",
  tle2: "2 A1101  97.4348  53.1206 0001368  35.1393 324.9932 15.19786077 10621",
  tle_source: "Space-Track.org",
  sat_id: "AZNB-1972-1511-6151-8557",
  norad_cat_id: 101101,
  updated: "2026-12-11T10:47:40.765894Z",
}

test("a TLE becomes the OMM object CelesTrak would give", () => {
  const omm = tleToOmm("UNNE-1B", SO131_SATNOGS.tle1, SO131_SATNOGS.tle2, 101101)!
  assert.equal(omm.NORAD_CAT_ID, 101101)
  assert.equal(omm.OBJECT_NAME, "UNNE-1B")
  assert.ok(Math.abs(Date.parse(`${omm.EPOCH}Z`) - Date.parse("2026-12-10T17:15:14Z")) < 1000)
  assert.equal(omm.INCLINATION, 97.4348)
  assert.equal(omm.RA_OF_ASC_NODE, 53.1206)
  assert.equal(omm.ECCENTRICITY, 0.0001368)
  assert.equal(omm.ARG_OF_PERICENTER, 35.1393)
  assert.equal(omm.MEAN_ANOMALY, 324.9932)
  assert.equal(omm.MEAN_MOTION, 15.19786077)
  assert.equal(omm.REV_AT_EPOCH, 1062)
  assert.equal(omm.MEAN_MOTION_DOT, 0.00014809)
  assert.equal(omm.MEAN_MOTION_DDOT, 0)
  assert.ok(Math.abs(Number(omm.BSTAR) - 0.69413e-3) < 1e-12)
})

test("the TLE's satellite flies: about 500 km up, and it passes over a place in Ohio", () => {
  const satrec = satrecFromOmm(tleToOmm("UNNE-1B", SO131_SATNOGS.tle1, SO131_SATNOGS.tle2, 101101)!)
  const at = Date.parse("2026-12-12T00:00:00Z")
  const p = subPoint(satrec, at)!
  assert.ok(p.altKm > 400 && p.altKm < 650, `altitude ${p.altKm}`)
  const passes = findPasses(satrec, { lat: 39.45, lon: -83.95, heightKm: 0.3 } as never, at, 24, 0)
  assert.ok(passes.length >= 3, `${passes.length} passes`)
})

test("lines that are not a TLE give nothing", () => {
  assert.equal(tleToOmm("x", "garbage", "garbage", 1), null)
  assert.equal(tleToOmm("x", SO131_SATNOGS.tle2, SO131_SATNOGS.tle1, 1), null)
})

test("SO-131 is added, FM, with its repeater, while the Ham2K list does not have it", () => {
  const added = addedSatellites()
  const so131 = added.find((s) => s.name === "SO-131")!
  assert.equal(so131.norad, 101101)
  assert.equal(so131.modulation, "fm")
  assert.deepEqual(so131.uplinks, [{ mode: "fm", lowerMHz: 145.925, upperMHz: 145.925 }])
  assert.deepEqual(so131.downlinks, [{ mode: "fm", lowerMHz: 436.888, upperMHz: 436.888 }])
  const catalog = buildCatalog(parseList(LIST), parseElements(ELEMENTS))
  assert.ok(catalog.some((s) => s.name === "SO-131"))
})

test("once the list has it, under its name or only its number, the list's entry is the one used", () => {
  const byName = buildCatalog(parseList([...LIST, { name: "SO-131", number: 101101, modulation: "fm", uplinks: [], downlinks: [] }]), new Map())
  assert.equal(byName.filter((s) => s.name === "SO-131").length, 1)
  const byNumber = buildCatalog(parseList([...LIST, { name: "UNNE-1B", number: 101101, modulation: "fm", uplinks: [], downlinks: [] }]), new Map())
  assert.deepEqual(byNumber.filter((s) => s.norad === 101101).map((s) => s.name), ["UNNE-1B"])
})

test("the newer element set wins, SatNOGS's or CelesTrak's", () => {
  const old = { ...AO7, EPOCH: "2026-10-01T00:00:00" }
  const recent = { ...AO7, EPOCH: "2026-10-06T00:00:00" }
  assert.equal(newest(parseElements([old]), parseElements([recent])).get(7530)!.EPOCH, recent.EPOCH)
  assert.equal(newest(parseElements([recent]), parseElements([old])).get(7530)!.EPOCH, recent.EPOCH)
})

test("a SatNOGS dataset for each added satellite: registered, on a declared host, its rows OMM", async () => {
  const file = satnogsFile(101101)
  assert.equal(file.url, satnogsUrl(101101))
  assert.equal(file.category, SATNOGS_CATEGORY)
  assert.ok((manifest.domains as string[]).includes(new URL(file.url).hostname))
  const row = file.jsonToLookupEntry!(SO131_SATNOGS)!
  assert.equal(row.key, "101101")
  assert.equal((row.data as { MEAN_MOTION: number }).MEAN_MOTION, 15.19786077)
  assert.equal(file.jsonToLookupEntry!({ ...SO131_SATNOGS, norad_cat_id: 5 }), null)
  const ext = await loadExtension(() => import("./index.ts"), {})
  const keys = ext.hooks.filter((h) => h.category === "dataFile").map((h) => (h.hook as { key: string }).key)
  for (const f of satnogsFiles()) assert.ok(keys.includes(f.key))
})

test("the panel places SO-131 from the SatNOGS dataset", async () => {
  forgetAll()
  const datasets = datasetCalls(downloaded())
  const satnogs = satnogsFile(101101).jsonToLookupEntry!(SO131_SATNOGS)!
  const one = datasets.hostCalls.dbLookupSelectOne
  await loadExtension(() => import("./index.ts"), {
    hostCalls: {
      ...datasets.hostCalls,
      dbLookupSelectOne: (params: Record<string, unknown>) =>
        params.category === SATNOGS_CATEGORY && params.key === "101101" ? { category: SATNOGS_CATEGORY, ...satnogs } : one(params),
    },
  })
  const catalog = await loadCatalog({ online: true } as never, Date.parse("2026-12-12T00:00:00Z"))
  const so131 = catalog.satellites.find((s) => s.name === "SO-131")!
  assert.equal(so131.omm?.NORAD_CAT_ID, 101101)
})
