// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What the lookup marks a station with. Outside the event a call is someone
// else's, and a gift on their spot or call info would misname them.

import { test, mock } from "node:test"
import assert from "node:assert/strict"

import type { AnnotatedCallInfo, JSONValue } from "@ham2k/extension-sdk"

import { lookupCall, lookupName } from "./lookup.ts"

const ctx = { locale: "en" }
const DEC_20 = Date.UTC(2026, 11, 20, 18, 30)

function ask(call: string, qso: Record<string, JSONValue> = { startAtMillis: DEC_20 }) {
  return lookupCall({ callInfo: { call } as AnnotatedCallInfo, qso, operation: {} }, ctx) as unknown as Promise<Record<string, JSONValue>[]>
}

test("an event station is marked with its gift during the event", async () => {
  const [result] = await ask("W2P")
  assert.equal(result.emoji, "🍐")
  assert.equal(result.note, "🎄🍐 Partridge in a Pear Tree (12 Days of Christmas)")
  assert.deepEqual(result.notes, [result.note], "listed in call info beside any other source's notes")
  const [bonus] = await ask("GB12XMAS")
  assert.equal(bonus.emoji, "🎁")
  assert.equal(bonus.note, "🎄🎁 Bonus for 12 Days of Christmas")
  assert.equal((await ask("W2D/4"))[0].emoji, "🥁", "a portable suffix is the same station")
})

test("outside the event, and for other calls, the lookup says nothing", async () => {
  assert.deepEqual(await ask("W2P", { startAtMillis: Date.UTC(2026, 6, 4) }), [])
  assert.deepEqual(await ask("W2X"), [])
})

// The spots board asks with no contact: the station is on the air now.
test("with no contact, the lookup goes by the app clock", async () => {
  const now = mock.method(Date, "now", () => DEC_20)
  try {
    assert.equal((await ask("K2L", {}))[0].emoji, "🤸")
    now.mock.mockImplementation(() => Date.UTC(2027, 0, 5))
    assert.deepEqual(await ask("K2L", {}), [])
  } finally {
    now.mock.restore()
  }
})

// The gift goes where the name goes; a stray emoji there would reach the
// ADIF NAME field, and a bonus station's operator would lose their name.
test("the name lookup answers the gift alone, and nothing for a bonus station", async () => {
  const name = (call: string, qso: Record<string, JSONValue> = { startAtMillis: DEC_20 }) =>
    lookupName({ callInfo: { call } as AnnotatedCallInfo, qso, operation: {} }) as unknown as Promise<Record<string, JSONValue>[]>
  const [result] = await name("W2R")
  assert.equal(result.name, "5 Golden Rings")
  assert.deepEqual(Object.keys(result).sort(), ["call", "name", "scope", "source"], "no note or emoji above the operator's own call notes")
  assert.deepEqual(await name("VA2XMS"), [])
  assert.deepEqual(await name("W2R", { startAtMillis: Date.UTC(2026, 6, 4) }), [])
})
