import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { bar, panelHook } from "./panel.ts"

const sat = (n: number, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> => ({
  uuid: `u${n}`,
  band: "70cm",
  mode: "FM",
  startAtMillis: Date.UTC(2027, 1, n),
  refs: [{ type: "satellite", ref: "SO-50/145.85/fm" }],
  our: { call: "KM4BE", grid: "EM73" },
  their: { call: `W${n}AA`, grid: "EM12", state: "TX" },
  ...extra,
})

const log: Record<string, Record<string, JSONValue>[]> = {
  op1: [sat(1, { qsl: { lotw: { received: true } } }), sat(2, { their: { call: "VE3XX", grid: "FN03" } })],
  op2: [sat(3, { their: { call: "N0X", grid: "DN70", state: "CO" }, our: { call: "KM4BE/P", grid: "EM74" } }), { uuid: "hf", band: "20m", mode: "CW", our: { call: "KM4BE" }, their: { call: "DL1A" } }],
  other: [sat(4, { our: { call: "W1AW", grid: "FN31" }, their: { call: "K1A", grid: "FN42", state: "MA" } })],
}

const ctx = {
  listOperations: async () => Object.keys(log).map((uuid) => ({ uuid })),
  getQsos: async (uuid: string) => log[uuid] ?? null,
} as never

test("the bar shows confirmed, worked and to go", () => {
  assert.equal(bar(5, 10, 20), "■■■■■▣▣▣▣▣□□□□□□□□□□")
  assert.equal(bar(0, 0, 488), "□".repeat(20))
  assert.equal(bar(30, 30, 25), "■".repeat(20))
})

test("the panel reads every operation, for the station's own call", async () => {
  const hook = panelHook(async () => ({ homeGrid: "EM73" }))
  const [descriptor] = await hook.getPanels({}, ctx)
  assert.equal(descriptor?.title, "AMSAT Awards")
  const out = await hook.render({ panelKey: "progress", operation: { uuid: "op1", stationCall: "KM4BE" }, qsoCount: 2, config: { wholeLog: true }, reason: "shown" }, ctx)
  assert.equal(out.kind, "markdown")
  const md = (out as { content: string }).content
  assert.match(md, /3 satellite contacts as KM4BE across 3 operations/)
  assert.match(md, /\*\*GridMaster: 3 of 488 worked\*\*/)
  assert.match(md, /1 confirmed · 2 need a QSL · 485 to go/)
  assert.match(md, /\*\*WAS Satellite: 2 of 50 worked\*\*/)
  assert.match(md, /Rover: 1 base points, 1 grids/)
  assert.doesNotMatch(md, /W4AMI/) // off by default
})

test("a placement can show one award, and an old app shows the operation on screen", async () => {
  const hook = panelHook(async () => ({}))
  const oldCtx = { getQsos: async (uuid: string) => log[uuid] ?? null } as never
  const out = (await hook.render({ panelKey: "progress", operation: { uuid: "op1", stationCall: "KM4BE" }, qsoCount: 2, config: { award: "gridmaster", wholeLog: true }, reason: "shown" }, oldCtx)) as {
    content: string
    title?: string
  }
  assert.equal(out.title, "GridMaster")
  assert.match(out.content, /in this operation only/)
  assert.match(out.content, /GridMaster: 2 of 488 worked/)
  assert.doesNotMatch(out.content, /WAS Satellite/)
})

test("a placement shows the awards it picked, and a map when it picked one", async () => {
  const hook = panelHook(async () => ({}))
  const render = async (config: Record<string, JSONValue>) =>
    ((await hook.render({ panelKey: "progress", operation: { uuid: "op1", stationCall: "KM4BE" }, qsoCount: 2, config, reason: "shown" }, ctx)) as { content: string }).content
  const two = await render({ awards: ["was", "club"] })
  assert.match(two, /### AMSAT Satellite Communicators Club[\s\S]*### ARRL WAS Satellite/)
  assert.doesNotMatch(two, /GridMaster|data:image/)
  const one = await render({ awards: ["was"] })
  assert.match(one, /!\[Map\]\(data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+#\d+x\d+\)/)
  assert.doesNotMatch(await render({ awards: ["was"], hideMap: true }), /data:image/)
})

test("by default the panel counts only the operation that is open", async () => {
  const hook = panelHook(async () => ({}))
  let listed = 0
  const counting = { ...(ctx as object), listOperations: async () => (listed++, Object.keys(log).map((uuid) => ({ uuid }))) } as never
  const out = (await hook.render({ panelKey: "progress", operation: { uuid: "op1", stationCall: "KM4BE" }, qsoCount: 2, config: { awards: ["gridmaster"] }, reason: "shown" }, counting)) as { content: string }
  assert.equal(listed, 0)
  assert.match(out.content, /2 satellite contacts in this operation\. Switch on "Count every operation"/)
  assert.match(out.content, /GridMaster: 2 of 488 worked/)
})

test("quick progress lists every award, switched on or not, and checks the ones earned", async () => {
  const hook = panelHook(async () => ({ award_was: false }))
  const render = async (config: Record<string, JSONValue>) =>
    (await hook.render({ panelKey: "progress", operation: { uuid: "op1", stationCall: "KM4BE" }, qsoCount: 2, config, reason: "shown" }, ctx)) as { content: string; title?: string }
  const quick = await render({ view: "quick", awards: ["gridmaster"] })
  assert.equal(quick.title, "Award Progress")
  assert.match(quick.content, /\*\*Quick progress\*\* · 1 of 13 awards earned/)
  assert.match(quick.content, /✅ `■■■■■■■■■■` \*\*Satellite Communicators Club\*\* 1\/1/)
  assert.match(quick.content, /\*\*WAS Satellite\*\* 1\/50  /) // switched off in Settings, still listed
  assert.match(quick.content, /▫️ `□□□□□□□□□□` \*\*W4AMI Barbee\*\*|◻️ `.{10}` \*\*W4AMI Barbee\*\*/)
  assert.doesNotMatch(quick.content, /### /)
  const both = await render({ view: "both", awards: ["gridmaster"] })
  assert.match(both.content, /Quick progress[\s\S]*### AMSAT GridMaster/)
})

test("a grid from a callsign lookup counts, with a note, unless the placement turns it off", async () => {
  const hook = panelHook(async () => ({}))
  const lookupLog = {
    getQsos: async () => [
      sat(31, { their: { call: "WE2DX", guess: { grid: "EN85gg", state: "MI" } } }),
      sat(32, { their: { call: "K4MDI", grid: "EM93", guess: { grid: "EM94" } } }),
    ],
  } as never
  const render = async (config: Record<string, JSONValue>) =>
    ((await hook.render({ panelKey: "progress", operation: { uuid: "op9", stationCall: "KM4BE" }, qsoCount: 2, config, reason: "shown" }, lookupLog)) as { content: string }).content
  const on = await render({ awards: ["gridmaster", "was"] })
  assert.match(on, /GridMaster: 2 of 488 worked/)
  assert.match(on, /One grid here comes from callsign lookups[^_]*EN85\./)
  assert.match(on, /WAS Satellite: 1 of 50 worked/)
  const off = await render({ awards: ["gridmaster"], lookupGrids: false })
  assert.match(off, /GridMaster: 1 of 488 worked/)
  assert.doesNotMatch(off, /callsign lookups/)
})
