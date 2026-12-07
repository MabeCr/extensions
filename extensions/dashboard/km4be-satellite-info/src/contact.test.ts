// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { buildCatalog, parseElements, parseList } from "./data.ts"
import { ContactFiller, draftKey, patchFor, refsWith, satelliteRef, tagDetail, tagFor, tagOf } from "./contact.ts"
import { ELEMENTS, LIST } from "./fixtures.ts"

const catalog = buildCatalog(parseList(LIST), parseElements(ELEMENTS), {})
const ao7 = catalog.find((s) => s.name === "AO-7")!

test("the satellite's ref is the Satellites activity's code for its transponder", () => {
  assert.deepEqual(satelliteRef(ao7), { type: "satellite", ref: "AO-7/145.85/linear" })
  assert.deepEqual(satelliteRef({ ...ao7, uplinks: [] }), { type: "satellite", ref: "AO-7" })
})

test("a contact keeps its other refs, loses another satellite's, and is left alone when it has this one", () => {
  const ref = satelliteRef(ao7)!
  const pota = { type: "pota", ref: "US-1234" }
  assert.deepEqual(refsWith([pota, { type: "satellite", ref: "SO-50/145.85/fm" }], ref), [pota, ref])
  assert.deepEqual(refsWith(undefined, ref), [ref])
  assert.equal(refsWith([pota, ref], ref), null)
})

test("filling is for one pass, from when it is switched on until it is stopped, however long after set", () => {
  const filler = new ContactFiller()
  const los = Date.parse("2026-10-07T12:00:00Z")
  const aos = los - 12 * 60_000
  assert.equal(filler.refAt(los), null)
  filler.start(ao7, aos, los)
  assert.ok(filler.isFilling("AO-7", los + 60_000))
  assert.equal(filler.isFilling("FO-29", los), false)
  assert.equal(filler.refAt(aos - 3_600_000)?.ref, "AO-7/145.85/linear", "an hour before rise too, as the operator asked")
  assert.equal(filler.refAt(los + 6 * 3_600_000)?.ref, "AO-7/145.85/linear", "hours after set, still on")
  filler.stop()
  assert.equal(filler.refAt(los), null)
  assert.equal(filler.isFilling("AO-7", los), false, "and is off from then on")
})

test("the tag carries the uplink in kHz and the mode, as SAT does", () => {
  const tag = tagFor(ao7, 0, 1, "op-1")!
  assert.equal(tag.uplinkKHz, 145_850)
  assert.equal(tag.mode, "USB")
  assert.equal(tag.operationUuid, "op-1")
  assert.equal(tagDetail(tag), "145.850 MHz USB")
  const fm = tagFor({ ...ao7, name: "SO-50", modulation: "fm", uplinks: [{ mode: "fm", lowerMHz: 145.85, upperMHz: 145.85 }] }, 0, 1)!
  assert.equal(fm.mode, "FM")
  assert.equal(fm.ref.ref, "SO-50/145.85/fm")
  assert.deepEqual(tagOf(JSON.parse(JSON.stringify(fm))), fm, "it survives being kept")
  assert.equal(tagOf({ name: "x" }), null)
})

test("a contact is tagged once: its other refs stay, a sideband or CW mode on a linear bird stays, and what the operator changes after stays", () => {
  const filler = new ContactFiller()
  const now = Date.parse("2026-10-07T12:00:00Z")
  filler.start(ao7, now - 60_000, now + 600_000, "op-1")
  const pota = { type: "pota", ref: "US-1234" }
  const draft = { refs: [pota], freq: 436_795, mode: "CW" }
  const patch = filler.patchAt(now, draft, "1|", "op-1", true)!
  assert.deepEqual(patch, { refs: [pota, { type: "satellite", ref: "AO-7/145.85/linear" }], freq: 145_850 })
  filler.tagged("1|")
  assert.equal(filler.patchAt(now, { refs: [pota] }, "1|", "op-1", true), null, "the operator took the satellite off: it stays off")
  assert.equal(filler.patchAt(now, { refs: [] }, "2|", "op-2", true), null, "another operation is left alone")
  assert.deepEqual(filler.patchAt(now, undefined, "3|", "op-1", true), { refs: [{ type: "satellite", ref: "AO-7/145.85/linear" }], freq: 145_850, mode: "USB" }, "a contact the app did not hand over is tagged all the same")
  assert.deepEqual(filler.patchAt(now, { refs: [], mode: "FM" }, "2|", "op-1", false), { refs: [{ type: "satellite", ref: "AO-7/145.85/linear" }] }, "the radio is left to Doppler tracking")
  assert.deepEqual(patchFor(tagFor(ao7, 0, 1)!, { freq: 145_850, mode: "FM" }, true), { refs: [{ type: "satellite", ref: "AO-7/145.85/linear" }], mode: "USB" })
  assert.equal(draftKey({ uuid: "abc" }, 3), "3|abc")
})
