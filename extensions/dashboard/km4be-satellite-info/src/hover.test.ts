// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// The features turned on by the app's API level: the map's readout of a moment picked on the track, by a tap or (API 28) a
// pointer resting there, and the AMSAT status line's button to the satellite's page (opened at once from API 31).

import assert from "node:assert/strict"
import { test } from "node:test"

import { appApi, DWELL_API, OPEN_URL_API, supports } from "./api.ts"
import { buildCatalog, parseElements, parseList } from "./data.ts"
import { buildDetail } from "./detail.ts"
import { ELEMENTS, LIST } from "./fixtures.ts"
import { DWELL_MS, MAP_EVENT, passMap, pickedText, pickOnTrack } from "./map.ts"
import { findPasses, lookAt, satrecFromOmm, subPoint } from "./orbit.ts"
import { AMSAT_STATUS_URL, statusPageFor } from "./radio.ts"
import { buildDetailScene, STATUS_PAGE } from "./scene.ts"
import { DEFAULT_SKY_COLORS } from "./sky.ts"

const catalog = buildCatalog(parseList(LIST), parseElements(ELEMENTS), {})
const ao7 = catalog.find((s) => s.name === "AO-7")!
const satrec = satrecFromOmm(ao7.omm!)
const miami = { lat: 25.76, lon: -80.19 }
const pass = findPasses(satrec, miami, Date.parse("2026-10-07T00:00:00Z"), 24, 10).reduce((a, b) => (b.maxElevation > a.maxElevation ? b : a))
const mid = Math.round((pass.aos + pass.los) / 2)

test("the app's API level: what it says, never below the manifest's, and the manifest's where it says nothing", () => {
  assert.equal(appApi(undefined, 25), 25)
  assert.equal(appApi({}, 25), 25)
  assert.equal(appApi({ apiVersion: 33 }, 25), 33)
  assert.equal(appApi({ apiVersion: 12 }, 25), 25)
  assert.equal(supports({ apiVersion: 33 }, OPEN_URL_API, 25), true)
  assert.equal(supports({}, DWELL_API, 25), false)
})

test("a place on the track picks the moment the satellite is over it, with where to look then", () => {
  const under = subPoint(satrec, mid)!
  const p = pickOnTrack(satrec, miami, pass, { lat: under.lat + 0.5, lon: under.lon })!
  assert.ok(Math.abs(p.at - mid) <= 10_000, String(p.at - mid))
  const look = lookAt(satrec, miami, p.at)!
  assert.ok(Math.abs(p.elevation - look.elevation) < 0.01)
  assert.match(pickedText(p, "02:31:15Z"), /^02:31:15Z {2}El \d+° {2}Az \d+° [NESW]+$/)
})

test("a place far from the track picks nothing", () => {
  assert.equal(pickOnTrack(satrec, miami, pass, { lat: -60, lon: 100 }), null)
})

test("the map hears taps always, and a resting pointer only where the app has it", () => {
  const plain = passMap(satrec, miami, pass, mid, DEFAULT_SKY_COLORS, "#fff") as unknown as Record<string, unknown>
  assert.equal(plain.event, MAP_EVENT)
  assert.equal(plain.dwell, undefined)
  const dwell = passMap(satrec, miami, pass, mid, DEFAULT_SKY_COLORS, "#fff", { dwell: true }) as unknown as Record<string, unknown>
  assert.equal(dwell.dwell, DWELL_MS)
})

test("the Map tab marks the moment picked and says it under the map", () => {
  const under = subPoint(satrec, mid)!
  const d = buildDetail(ao7, miami, pass, pass.aos - 60_000, true, "map", undefined, ["", ""], { mapAt: { lat: under.lat, lon: under.lon } })
  const markers = (d.map as unknown as { markers: { id: string }[] }).markers
  assert.ok(markers.some((m) => m.id === "picked"))
  assert.match(d.mapPick!, /El \d+°/)
  const scene = buildDetailScene(d)
  assert.equal(scene.strings?.mapPick, d.mapPick)
  assert.ok(scene.controls?.some((c) => c.id === "mapPick"))

  const none = buildDetail(ao7, miami, pass, pass.aos - 60_000, true, "map")
  assert.ok(!(none.map as unknown as { markers: { id: string }[] }).markers.some((m) => m.id === "picked"))
  assert.match(none.mapPick!, /^Tap the track/)
})

test("the AMSAT status line has a button to the satellite's page: its own where known, AMSAT's otherwise", () => {
  const d = buildDetail(ao7, miami, pass, pass.aos - 60_000, true, "radio", undefined, ["AMSAT, last 24 h: heard", "Latest report: heard, 02:30Z"])
  const scene = buildDetailScene(d)
  const button = scene.controls?.find((c) => c.id === STATUS_PAGE) as unknown as { event: string; variant: string }
  assert.equal(button.event, STATUS_PAGE)
  assert.equal(button.variant, "icon")
  assert.equal(statusPageFor({ ...ao7, info: {} }).url, AMSAT_STATUS_URL)
  assert.equal(statusPageFor({ ...ao7, info: { links: [{ label: "Home", url: "https://example.org/ao-7" }] } }).url, "https://example.org/ao-7")
})
