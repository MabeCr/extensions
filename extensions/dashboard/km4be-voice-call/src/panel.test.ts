// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const patches: { patch: unknown; options: unknown }[] = []
let accept = true
const ext = await loadExtension(() => import("./index.ts"), {
  hostCalls: {
    updateDraft: (params) => {
      patches.push({ patch: params.patch, options: params.options })
      return { accepted: accept }
    },
  },
})

const operation = fixtureOperation({ uuid: "op-1" })
const args = (instanceId: string) => ({ panelKey: "voice-call", operation, qsoCount: 0, config: {}, reason: "initial", instanceId, environment: { width: 320, height: 96 } })
type Answer = { values: Record<string, number>; strings: Record<string, string> }
const send = async (instanceId: string, event: Record<string, unknown>) =>
  (await ext.runHook("panel", "onEvent", { ...args(instanceId), event: { sequence: 1, ...event } })) as Answer

test("the panel is listed, and draws a text field, a Fill button and a status line", async () => {
  const panels = (await ext.runHook("panel", "getPanels", {})) as { key: string }[]
  assert.deepEqual(panels.map((p) => p.key), ["voice-call"])
  const content = (await ext.runHook("panel", "render", args("a"))) as { kind: string; scene: { controls: { id: string; kind: string }[] } }
  assert.equal(content.kind, "scene")
  assert.deepEqual(content.scene.controls.map((c) => c.kind), ["nativeTextField", "nativeButton", "nativeText"])
})

test("typing shows what was heard and fills nothing", async () => {
  patches.length = 0
  const answer = await send("b", { controlId: "spoken", action: "spoken", phase: "change", text: "kilo mike four" })
  assert.match(answer.strings.status, /Heard KM4/)
  assert.equal(patches.length, 0)
})

test("Enter fills the call into the contact and clears the field", async () => {
  patches.length = 0
  const answer = await send("c", { controlId: "spoken", action: "spoken", phase: "commit", text: "kilo mike four bravo echo" })
  assert.equal(patches.length, 1)
  assert.equal(answer.strings.spoken, "")
  assert.equal(answer.strings.status, "Filled in KM4BE")
  // Fill tapped right after (the field's commit on leaving it came first): nothing more is sent, and the status stays.
  const again = await send("c", { controlId: "fill", action: "fill", phase: "activate" })
  assert.equal(patches.length, 1)
  assert.equal(again.strings.status, "Filled in KM4BE")
})

test("Fill sends what was typed", async () => {
  patches.length = 0
  await send("d", { controlId: "spoken", action: "spoken", phase: "change", text: "whiskey one alfa whiskey" })
  const answer = await send("d", { controlId: "fill", action: "fill", phase: "activate" })
  assert.equal(patches.length, 1)
  assert.equal(answer.strings.status, "Filled in W1AW")
})

test("an unknown word fills nothing and keeps the text to fix", async () => {
  patches.length = 0
  const answer = await send("e", { controlId: "spoken", action: "spoken", phase: "commit", text: "kilo & four" })
  assert.equal(patches.length, 0)
  assert.equal(answer.strings.spoken, "kilo & four")
  assert.match(answer.strings.status, /&/)
})

test("a refused fill says so and keeps the text", async () => {
  patches.length = 0
  accept = false
  const answer = await send("f", { controlId: "spoken", action: "spoken", phase: "commit", text: "KM4BE" })
  accept = true
  assert.equal(patches.length, 1)
  assert.equal(answer.strings.spoken, "KM4BE")
  assert.match(answer.strings.status, /not filled in/)
})
