// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { actionFor } from "./contacts.ts"

const qso = { their: { call: "W1AW" }, startAtMillis: 1000 }

test("a logged contact is captured under N1MM's own id, which its edit and delete name it by", () => {
  assert.deepEqual(actionFor({ type: "contactinfo", fields: { id: "5d1c0c0e8a1f4bb6" }, qso }), {
    kind: "add",
    qso,
    dedupeKey: "n1mm:5d1c0c0e8a1f4bb6",
  })
  assert.deepEqual(actionFor({ type: "contactreplace", fields: { id: "5d1c0c0e8a1f4bb6" }, qso }), {
    kind: "replace",
    dedupeKey: "n1mm:5d1c0c0e8a1f4bb6",
    qso,
  })
  assert.deepEqual(actionFor({ type: "contactdelete", fields: { id: "5d1c0c0e8a1f4bb6" } }), { kind: "delete", dedupeKey: "n1mm:5d1c0c0e8a1f4bb6" })
})

test("without an id, a contact is still captured, but an edit or delete cannot say which contact it means", () => {
  assert.deepEqual(actionFor({ type: "contactinfo", fields: {}, qso }), { kind: "add", qso, dedupeKey: undefined })
  assert.equal(actionFor({ type: "contactreplace", fields: {}, qso }), null)
  assert.equal(actionFor({ type: "contactdelete", fields: { id: " " } }), null)
})

test("a call being typed is not a contact yet, and the radio is none at all", () => {
  assert.equal(actionFor({ type: "lookupinfo", fields: { id: "x" }, qso }), null)
  assert.equal(actionFor({ type: "RadioInfo", radioNr: 1 } as never), null)
})
