// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Through the hook: the spots board's lookups (`purpose: 'spots'`) must not
// read the log, or every spotted call costs a database read the board has no
// use for, and a board of a few hundred calls runs the bundle out of host
// calls. Every other lookup still reads it.

import { test } from "node:test"
import assert from "node:assert/strict"

import { loadExtension } from "./sdkGapTesting.ts"

const asked: string[] = []
const getHistoryForCall = async (call: string) => {
  asked.push(call)
  return [{ uuid: "past", startAtMillis: 0, their: { call, name: "Pat" } }]
}

const callHistory = await loadExtension(() => import("./index.ts"), { ctx: { getHistoryForCall } as never })

const lookup = (args: Record<string, unknown>) =>
  callHistory.runHook("lookup", "lookupCall", { callInfo: { call: "K1ABC" }, qso: {}, operation: {}, ...args }) as Promise<unknown[]>

test("the spots board's lookup reads no history", async () => {
  asked.length = 0
  assert.deepEqual(await lookup({ purpose: "spots" }), [])
  assert.deepEqual(asked, [])
})

test("any other lookup reads the call's history, a purpose it does not know included", async () => {
  asked.length = 0
  assert.ok((await lookup({})).length > 0)
  assert.ok((await lookup({ purpose: "something-later" })).length > 0)
  assert.deepEqual(asked, ["K1ABC", "K1ABC"])
})
