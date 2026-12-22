// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Now Logging through the panel and the assistant together, in a file of its own: the assistant, once called, takes the
// tagging over from the panel for the rest of the process.

import assert from "node:assert/strict"
import { test } from "node:test"

import { buildCatalog, ELEMENTS_URL, LIST_URL, parseElements, parseList, statusUrl } from "./data.ts"
import { datasetCalls } from "./datasetTesting.ts"
import { ELEMENTS, LIST, SUMMARY } from "./fixtures.ts"
import { findPlace } from "./location.ts"
import { forgetAll } from "./memory.ts"
import { nextPasses } from "./passes.ts"
import { loadExtension } from "./sdkGapTesting.ts"

const ctx = { online: true }
const t0 = Date.parse("2026-10-07T00:00:00Z")

interface Scene {
  controls: { id: string; label?: string; event?: string }[]
  strings: Record<string, string>
  values: Record<string, number>
}

test("Log this pass tags each new contact once with the satellite, its uplink and mode, shows the indicator, and Stop ends it", async () => {
  forgetAll()
  const drafts: { patch: Record<string, unknown>; operationUuid?: string }[] = []
  const posted: { key: string; text: string }[] = []
  const cleared: string[] = []
  const saved: Record<string, unknown>[] = []
  const ext = await loadExtension(() => import("./index.ts"), {
    hostCalls: {
      ...datasetCalls().hostCalls,
      getLocation: () => null,
      kvGet: () => null,
      kvSet: () => undefined,
      updateDraft: (params) => (drafts.push(params as never), { accepted: true }),
      fyiPost: (params) => void posted.push(params as never),
      fyiClear: (params) => void cleared.push(String((params as { key: string }).key)),
      setSettings: (params) => void saved.push((params as { values: Record<string, unknown> }).values),
      fetch: (params) => {
        const url = String(params.url)
        return url === LIST_URL
          ? { status: 200, body: JSON.stringify(LIST) }
          : url === ELEMENTS_URL
            ? { status: 200, body: JSON.stringify(ELEMENTS) }
            : url === statusUrl(24)
              ? { status: 200, body: JSON.stringify(SUMMARY) }
              : { status: 404, body: "" }
      },
    },
  })
  assert.ok(ext.categories().includes("assistant"))
  const place = (await findPlace({ grid: "EL95vs" }, undefined, t0))!
  const pass = nextPasses(buildCatalog(parseList(LIST), parseElements(ELEMENTS), {}), place, t0 + 3_600_000, 10)[0]
  let at = pass.aos + 60_000
  const config = { grid: "EL95vs", utc: true, minElevation: 0 }
  const draft = { their: { call: "K1ABC" }, refs: [{ type: "pota", ref: "US-1234" }], freq: 14_250, mode: "SSB" }
  let typing: Record<string, unknown> | undefined = draft
  const args = (extra: Record<string, unknown> = {}) => ({
    panelKey: "passes",
    instanceId: "log",
    operation: { uuid: "op-1" },
    ...(typing ? { qso: typing } : {}),
    qsoCount: 0,
    reason: "",
    config,
    clock: { nowMillis: at, realNowMillis: at },
    ...extra,
  })
  const render = async () => (await ext.runHook("panel", "render", args(), { ctx })) as { scene: Scene; triggers?: string[] }
  const event = (controlId: string, action: string, extra: Record<string, unknown> = {}) =>
    ext.runHook("panel", "onEvent", { ...args(), event: { controlId, action, phase: "activate", sequence: 1, ...extra } }, { ctx })
  const observe = (qsoCount: number, qso: Record<string, unknown> = { their: {}, refs: [] }, uuid = "op-1") =>
    ext.runHook("assistant", "observe", { assistantKey: "now-logging", operation: { uuid }, qso, qsoCount, config: {}, reasons: ["qsoLogged"], clock: { nowMillis: at, realNowMillis: at } }, { ctx })

  // The pass that is up, opened: its Sky page offers Log this pass.
  const list = await render()
  const open = list.scene.controls.find((c) => c.id.startsWith(`open:${pass.satellite.name}`))!
  await event(open.id, "open")
  const before = (await render()).scene
  assert.ok(before.controls.some((c) => c.id === "logPass" && c.label === "Log this pass"))

  // Logging it tags the contact being typed at once: the satellite beside its own refs, the uplink and the mode.
  await event("logPass", "logPass")
  assert.equal(drafts.length, 1)
  const first = drafts[0]
  assert.equal(first.operationUuid, "op-1")
  const refs = first.patch.refs as { type: string; ref: string }[]
  assert.deepEqual(refs[0], { type: "pota", ref: "US-1234" })
  assert.equal(refs[1].type, "satellite")
  assert.ok(refs[1].ref.startsWith(`${pass.satellite.name}/`))
  assert.equal(typeof first.patch.freq, "number")
  assert.ok((first.patch.freq as number) > 140_000, "the uplink, in kHz")
  assert.ok(posted.some((p) => p.key === "now-logging" && p.text.startsWith(`Now Logging: ${pass.satellite.name}`)), JSON.stringify(posted))
  assert.ok(saved.some((s) => (s.nowLogging as { name?: string } | undefined)?.name === pass.satellite.name), "kept for a restart")

  // The Sky page now says so, with Stop; the list's line leads with it.
  const on = (await render()).scene
  assert.ok(on.controls.some((c) => c.id === "stopLog"))
  assert.match(on.controls.find((c) => c.id === "logSky")!.label!, new RegExp(`^Now Logging: ${pass.satellite.name}`))

  // The assistant tags each new contact once, in that operation only; what the operator changes after stays changed.
  await observe(1)
  assert.equal(drafts.length, 2)
  assert.equal(drafts[1].operationUuid, "op-1")
  await observe(1, { their: { call: "W1AW" }, refs: [] })
  assert.equal(drafts.length, 2, "the same contact is not tagged again")
  await observe(2, { their: {}, refs: [] }, "op-2")
  assert.equal(drafts.length, 2, "another operation is left alone")
  await observe(2)
  assert.equal(drafts.length, 3)

  // Stop: the indicator comes down, the choice is forgotten, and new contacts are left alone.
  await event("stopLog", "stopLog")
  assert.ok(cleared.includes("now-logging"))
  assert.ok(saved.some((s) => "nowLogging" in s && s.nowLogging === null))
  await observe(3)
  assert.equal(drafts.length, 3)
  const off = (await render()).scene
  assert.ok(off.controls.some((c) => c.id === "logPass"))
  assert.ok((await render()).triggers!.includes("lookup"), "a pass's page asks for the contact being typed")

  // Where the app does not hand the panel the contact, Log this pass tags it all the same, and the page says it did.
  typing = undefined
  await event("logPass", "logPass")
  assert.equal(drafts.length, 4)
  assert.deepEqual((drafts[3].patch.refs as { type: string }[]).map((r) => r.type), ["satellite"])
  const shown = (await render()).scene
  assert.match(shown.controls.find((c) => c.id === "logSky")!.label!, / · tagged \d\d:\d\d:\d\dZ$/)

  // Hours after set it is still on: the pass's page stays open with Stop, and new contacts are still tagged.
  at = pass.los + 2 * 3_600_000
  const late = (await render()).scene
  assert.ok(late.controls.some((c) => c.id === "stopLog"), "the pass stays open while it is logged")
  await observe(5)
  assert.equal(drafts.length, 5)

  // Back to the list stops it: the indicator comes down and the next contact is left alone.
  const clearedBefore = cleared.length
  await event("back", "back")
  assert.ok(cleared.length > clearedBefore && cleared.at(-1) === "now-logging")
  await observe(6)
  assert.equal(drafts.length, 5, "nothing is tagged once the operator has left the pass")
  assert.ok(!(await render()).scene.strings.hint?.startsWith("Now Logging"))
})

test("while the logging radio works split, Now Logging tags the satellite and leaves the frequency and mode to the radio", async () => {
  forgetAll()
  const drafts: { patch: Record<string, unknown> }[] = []
  const ext = await loadExtension(() => import("./index.ts"), {
    hostCalls: {
      ...datasetCalls().hostCalls,
      getLocation: () => null,
      kvGet: () => null,
      kvSet: () => undefined,
      readRadio: () => ({ id: "705", name: "IC-705", status: "connected", stale: false, problem: null, frequencyHz: 436_888_000, mode: "FM", opStyle: "split", modes: ["FM"], powerWatts: 5, transmitting: false, meters: {}, canTune: true }),
      updateDraft: (params) => (drafts.push(params as never), { accepted: true }),
      fyiPost: () => undefined,
      fyiClear: () => undefined,
      setSettings: () => undefined,
      fetch: (params) => {
        const url = String(params.url)
        return url === LIST_URL
          ? { status: 200, body: JSON.stringify(LIST) }
          : url === ELEMENTS_URL
            ? { status: 200, body: JSON.stringify(ELEMENTS) }
            : url === statusUrl(24)
              ? { status: 200, body: JSON.stringify(SUMMARY) }
              : { status: 404, body: "" }
      },
    },
  })
  const place = (await findPlace({ grid: "EL95vs" }, undefined, t0))!
  const pass = nextPasses(buildCatalog(parseList(LIST), parseElements(ELEMENTS), {}), place, t0 + 3_600_000, 10)[0]
  const at = pass.aos + 60_000
  const args = (extra: Record<string, unknown> = {}) => ({
    panelKey: "passes",
    instanceId: "log",
    operation: { uuid: "op-1" },
    qso: { their: { call: "K1ABC" }, refs: [] },
    qsoCount: 0,
    reason: "",
    config: { grid: "EL95vs", utc: true, minElevation: 0 },
    clock: { nowMillis: at, realNowMillis: at },
    ...extra,
  })
  const render = async () => (await ext.runHook("panel", "render", args(), { ctx })) as { scene: Scene }
  const event = (controlId: string, action: string) => ext.runHook("panel", "onEvent", { ...args(), event: { controlId, action, phase: "activate", sequence: 1 } }, { ctx })
  const list = await render()
  await event(list.scene.controls.find((c) => c.id.startsWith(`open:${pass.satellite.name}`))!.id, "open")
  await event("logPass", "logPass")
  assert.equal(drafts.length, 1)
  assert.ok((drafts[0].patch.refs as { type: string }[]).some((r) => r.type === "satellite"))
  assert.equal(drafts[0].patch.freq, undefined)
  assert.equal(drafts[0].patch.mode, undefined)
})
