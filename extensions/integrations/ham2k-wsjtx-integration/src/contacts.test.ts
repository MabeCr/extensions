// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { captureFor } from "./contacts.ts"
import { groupOf, portOf } from "./config.ts"

const qso = { their: { call: "W1AW" }, band: "20m", mode: "FT8", startAtMillis: 1000 }

test("a logged contact is keyed as the app's own WSJT-X listener keys it, so a copy from either is one capture", () => {
  // The app's key, wsjtxDedupeKey in halo_core: WSJT-X's id, then the
  // contact's call, band, mode and start.
  assert.deepEqual(captureFor({ type: "qsoLogged", id: "WSJT-X", qso }), { qso, dedupeKey: "WSJT-X|W1AW|20m|FT8|1000" })
})

test("a heartbeat, a status or a decode is no contact", () => {
  assert.equal(captureFor({ type: "status", id: "WSJT-X" }), null)
  assert.equal(captureFor({ type: "qsoLogged", id: "WSJT-X" }), null)
})

test("a group left empty listens on the port alone, and one never set takes WSJT-X's usual group", () => {
  assert.equal(groupOf(""), undefined)
  assert.equal(groupOf(undefined), "239.239.0.2")
  assert.equal(portOf("abc"), 2237)
  assert.equal(portOf(2238), 2238)
})
