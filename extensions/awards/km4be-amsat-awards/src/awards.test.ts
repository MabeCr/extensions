import { test } from "node:test"
import assert from "node:assert/strict"

import type { ClaimSlot, JSONValue, QsoClaim } from "@ham2k/extension-sdk"

import { AWARDS, claimsForQso, programFor } from "./awards.ts"
import { GRIDMASTER_GRIDS } from "./grids.ts"

const award = (id: string) => AWARDS.find((a) => a.id === id)!

let counter = 0
function qso(overrides: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  counter += 1
  return {
    uuid: `q${counter}`,
    band: "2m",
    mode: "FM",
    startAtMillis: Date.UTC(2027, 0, 15, 18, 0),
    refs: [{ type: "satellite", ref: "SO-50/145.85/fm" }],
    our: { call: "KM4BE", grid: "EM73" },
    their: { call: "W5XYZ", grid: "EM12", state: "TX" },
    ...overrides,
  }
}

function slotsFrom(claims: QsoClaim[]): ClaimSlot[] {
  // The app keeps the best claim per line; enough here to keep the first.
  const best = new Map<string, ClaimSlot>()
  const rank = { worked: 0, confirmed: 1, verified: 2 }
  for (const c of claims) {
    const key = `${c.ref}|${c.band}|${c.mode}`
    const had = best.get(key)
    if (!had || rank[c.level] > rank[had.level]) best.set(key, { ref: c.ref, band: c.band, mode: c.mode, level: c.level, ...(c.label ? { label: c.label } : {}) })
  }
  return [...best.values()]
}

test("the GridMaster list has 488 grids", () => {
  assert.equal(GRIDMASTER_GRIDS.size, 488)
  assert.ok(GRIDMASTER_GRIDS.has("EL84") && GRIDMASTER_GRIDS.has("DL88") && !GRIDMASTER_GRIDS.has("EN68"))
})

test("a contact not through a satellite claims nothing", () => {
  for (const a of AWARDS) assert.deepEqual(claimsForQso(a, qso({ refs: [] })), [])
})

test("GridMaster claims US grids only, every grid of a grid line, as worked or confirmed", () => {
  const gm = award("gridmaster")
  assert.deepEqual(
    claimsForQso(gm, qso({ their: { call: "N1X", grid: "EM12/EM13" }, qsl: { lotw: { received: true } } })).map((c) => [c.ref, c.level, c.by]),
    [["EM12", "confirmed", "lotw"], ["EM13", "confirmed", "lotw"]],
  )
  assert.deepEqual(claimsForQso(gm, qso({ their: { call: "XE1A", grid: "EK09" } })), [])
  // A lookup's grid is a guess.
  assert.equal(claimsForQso(gm, qso({ their: { call: "N1X", guess: { grid: "FN31" } } }))[0]?.guess, true)
  // eQSL does not confirm.
  assert.equal(claimsForQso(gm, qso({ qsl: { eqsl: { received: true } } }))[0]?.level, "worked")
})

test("GridMaster's summary counts to 488 and lists what is still needed", () => {
  const gm = award("gridmaster")
  const slots = slotsFrom([
    ...claimsForQso(gm, qso({ their: { call: "A", grid: "EM12" }, qsl: { qsl: { received: true } } })),
    ...claimsForQso(gm, qso({ their: { call: "B", grid: "FN31" } })),
  ])
  const t = gm.summarize(slots, {})
  assert.equal(t.grids?.label, "GridMaster: 2 of 488 worked")
  assert.match(t.grids?.summary as string, /1 confirmed · 1 need a QSL · 486 to go/)
  assert.match(t.grids?.longSummary as string, /^Still needed \(486\): CM79, CM86/)
  assert.equal(t.toConfirm?.summary, "FN31")
})

test("Achievement counts states, DC, Canadian call areas and other entities once each", () => {
  const ach = award("achievement")
  const refs = (their: Record<string, JSONValue>) => claimsForQso(ach, qso({ their })).map((c) => c.ref)
  assert.deepEqual(refs({ call: "W5XYZ", state: "TX" }), ["US-TX"])
  assert.deepEqual(refs({ call: "W3ABC", state: "DC" }), ["US-DC"])
  assert.deepEqual(refs({ call: "KL7AA" }), ["US-AK"])
  assert.deepEqual(refs({ call: "KH6AA" }), ["US-HI"])
  assert.deepEqual(refs({ call: "VE3ABC" }), ["CA-VE3"])
  assert.deepEqual(refs({ call: "VA7XYZ/VE8" }), ["CA-VE8"])
  assert.deepEqual(refs({ call: "VE3ABC", state: "BC" }), ["CA-VE7"])
  assert.deepEqual(refs({ call: "VO2AB", state: "NL" }), ["CA-VO2"])
  assert.deepEqual(refs({ call: "XE1ABC" }), ["DX-50"])
  // A US station with no state is not yet an area.
  assert.deepEqual(refs({ call: "W5XYZ" }), [])
})

test("Communications Achievement, Sexagesimal and Century count the same areas to 20, 60 and 100", () => {
  const slots: ClaimSlot[] = Array.from({ length: 25 }, (_, i) => ({ ref: `DX-${i}`, band: null, mode: null, level: i < 22 ? "confirmed" : "worked" }))
  const t = award("achievement").summarize(slots, {})
  assert.equal(t.areas?.label, "Communications Achievement: 25 of 20 worked")
  assert.match(t.areas?.summary as string, /22 confirmed · 3 need a QSL · 20 confirmed: ready to apply/)
  assert.equal(award("sexagesimal").summarize(slots, {}).areas?.label, "Sexagesimal: 25 of 60 worked")
  assert.match(award("century").summarize(slots, {}).areas?.summary as string, /78 more confirmed for the award/)
  // Only Communications Achievement keeps a checklist; the other two read it.
  assert.deepEqual(AWARDS.filter((a) => a.chasing === false).map((a) => a.id), ["sexagesimal", "century"])
})

test("the Satellite Communicators Club is the first satellite contact", () => {
  const c = award("club")
  const claims = [qso(), qso()].flatMap((q) => claimsForQso(c, q))
  assert.deepEqual([...new Set(claims.map((x) => x.ref))], ["first"])
  assert.match(c.summarize(slotsFrom(claims), {}).first?.summary as string, /ready to apply/)
  assert.match(c.summarize([], {}).first?.summary as string, /make your first/)
})

test("South Africa counts distinct stations on LEO satellites only", () => {
  const sa = award("sa")
  assert.deepEqual(claimsForQso(sa, qso({ their: { call: "W5XYZ/P" } })).map((c) => c.ref), ["W5XYZ"])
  assert.deepEqual(claimsForQso(sa, qso({ refs: [{ type: "satellite", ref: "QO-100" }] })), [])
  assert.deepEqual(claimsForQso(sa, qso({ refs: [{ type: "satellite", ref: "AO-40" }] })), [])
})

test("Rover scores grids away from home by transponder, since 2018", () => {
  const rv = award("rover")
  const claims = [
    ...claimsForQso(rv, qso({ our: { call: "KM4BE", grid: "EM73" } })),
    ...claimsForQso(rv, qso({ our: { call: "KM4BE", grid: "EM74" }, qsl: { lotw: { received: true } } })),
    ...claimsForQso(rv, qso({ our: { call: "KM4BE", grid: "EM74" }, refs: [{ type: "satellite", ref: "RS-44/145.965/linear" }], mode: "SSB" })),
    ...claimsForQso(rv, qso({ our: { call: "KM4BE", grid: "EM75" }, refs: [{ type: "satellite", ref: "ISS" }], mode: "PKT" })),
  ]
  assert.deepEqual(claimsForQso(rv, qso({ startAtMillis: Date.UTC(2017, 5, 1) })), [])
  const t = rv.summarize(slotsFrom(claims), { homeGrid: "em73ab" })
  // EM74: FM 1 + linear 2; EM75: digital 3.
  assert.equal(t.points?.label, "Rover: 6 base points, 2 grids")
  assert.match(t.points?.summary as string, /^1 points confirmed · 24 more confirmed points/)
  assert.equal(t.points?.longSummary, "EM74 FM+linear, EM75 digital")
  assert.match(rv.summarize(slotsFrom(claims), {}).points?.summary as string, /set your home grid/)
})

test("VUCC/r counts the grids we operated from, home left out", () => {
  const vr = award("vuccr")
  const claims = ["EM73", "EM74", "EM75"].flatMap((grid) => claimsForQso(vr, qso({ our: { call: "KM4BE", grid } })))
  assert.equal(vr.summarize(slotsFrom(claims), { homeGrid: "EM73" }).grids?.label, "VUCC/r: 2 of 100 worked")
})

test("W4AMI counts every contact", () => {
  const b = award("w4ami")
  const claims = [qso(), qso(), qso()].flatMap((q) => claimsForQso(b, q))
  assert.equal(claims.length, 3)
  assert.equal(claims[0]?.label, "W5XYZ · SO-50 · 2027-01-15")
  assert.match(b.summarize(slotsFrom(claims), {}).contacts?.summary as string, /997 more for the award/)
})

test("VUCC Satellite counts any grid, with endorsements every 25", () => {
  const v = award("vucc")
  assert.deepEqual(claimsForQso(v, qso({ their: { call: "G0ABC", grid: "IO91wm" } })).map((c) => c.ref), ["IO91"])
  const slots: ClaimSlot[] = Array.from({ length: 130 }, (_, i) => ({ ref: `G${i}`, band: null, mode: null, level: "confirmed" }))
  assert.match(v.summarize(slots, {}).grids?.summary as string, /VUCC reached · 20 more for the 150 endorsement/)
})

test("WAS Satellite folds DC into Maryland and lists the states still needed", () => {
  const w = award("was")
  assert.deepEqual(claimsForQso(w, qso({ their: { call: "W3A", state: "DC" } })).map((c) => c.ref), ["MD"])
  const slots = slotsFrom(claimsForQso(w, qso()))
  const t = w.summarize(slots, {})
  assert.equal(t.states?.label, "WAS Satellite: 1 of 50 worked")
  assert.match(t.states?.longSummary as string, /Still needed \(49\): AL, AK/)
  assert.match(t.states?.longSummary as string, /Awaiting a QSL: TX/)
})

test("DXCC and WAC Satellite read the entity and its continent", () => {
  assert.deepEqual(claimsForQso(award("dxcc"), qso({ their: { call: "EA8ABC" } })).map((c) => [c.ref, c.label]), [["29", "Canary Is."]])
  assert.deepEqual(claimsForQso(award("wac"), qso({ their: { call: "EA8ABC" } })).map((c) => c.ref), ["AF"])
  assert.equal(claimsForQso(award("dxcc"), qso({ credits: { dxcc: { level: "verified" } } }))[0]?.level, "verified")
})

test("a program answers by uuid and its holder is the base call", async () => {
  const hook = programFor(award("gridmaster"), async () => ({}))
  const q = qso({ our: { call: "KM4BE/P", grid: "EM73" } })
  const answer = await hook.claimsForQsos({ qsos: [q, { ...q, uuid: undefined as unknown as JSONValue }] }, {} as never)
  assert.deepEqual(Object.keys(answer), [q.uuid])
  assert.equal(answer[q.uuid as string]?.[0]?.holder, "KM4BE")
  assert.deepEqual(await hook.holdersFor({ station: { call: "KM4BE/M" } }, {} as never), ["KM4BE"])
  assert.equal(hook.program.editions, "lifetime")
})
