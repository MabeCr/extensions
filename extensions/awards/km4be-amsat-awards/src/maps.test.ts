import { test } from "node:test"
import assert from "node:assert/strict"

import type { ClaimSlot } from "@ham2k/extension-sdk"

import { base64, gridCorner, mapSvg } from "./maps.ts"

const slot = (ref: string, level: ClaimSlot["level"] = "confirmed"): ClaimSlot => ({ ref, band: null, mode: null, level })

test("base64 matches Node's", () => {
  for (const text of ["", "a", "ab", "abc", "<svg>■ é</svg>"]) assert.equal(base64(text), Buffer.from(text, "utf8").toString("base64"))
})

test("grid corners", () => {
  assert.deepEqual(gridCorner("EM73"), { lon: -86, lat: 33 })
  assert.deepEqual(gridCorner("FN31"), { lon: -74, lat: 41 })
})

test("GridMaster draws all 488 grids, coloured by level", () => {
  const doc = mapSvg("gridmaster", [slot("EM73"), slot("FN31", "worked"), slot("IO91")])
  assert.equal((doc.match(/<rect /g) ?? []).length, 488)
  assert.equal((doc.match(/fill="#2e9d4f"/g) ?? []).length, 1)
  assert.equal((doc.match(/fill="#e0a028"/g) ?? []).length, 1)
})

test("a VUCC map grows to take in a DX grid", () => {
  const doc = mapSvg("theirGrids", [slot("EM73"), slot("IO91")])
  assert.equal((doc.match(/<rect /g) ?? []).length, 2)
  assert.match(doc, />IO</)
})

test("tile maps: WAS leaves DC out, the achievement areas add Canada and a DX count", () => {
  assert.doesNotMatch(mapSvg("states", [slot("TX")]), />DC</)
  const doc = mapSvg("areas", [slot("US-TX"), slot("CA-VE3"), slot("DX-50"), slot("DX-29", "worked")])
  assert.match(doc, />VE3</)
  assert.match(doc, /2 other DXCC entities worked, 1 confirmed/)
})

test("Rover and VUCC/r leave the home grid off the map", () => {
  assert.equal((mapSvg("ourGrids", [slot("EM73"), slot("EM74")], { homeGrid: "EM73xx" }).match(/<rect /g) ?? []).length, 1)
})
