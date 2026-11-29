// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { groupOf } from "./config.ts"

// The app takes a listener with no group as one that hears this device
// alone, and refuses it a port another program shares: a multicast group or
// a broadcast address is what lets N1MM reach every program on the port, so
// those are passed on, and only those.
test("a multicast or broadcast address is passed on; one that reaches only this device is not", () => {
  assert.equal(groupOf("239.239.0.2"), "239.239.0.2")
  assert.equal(groupOf(" 224.0.0.73 "), "224.0.0.73")
  assert.equal(groupOf("192.168.1.255"), "192.168.1.255")
  assert.equal(groupOf("255.255.255.255"), "255.255.255.255")
  for (const none of [undefined, "", "127.0.0.1", "192.168.1.20", "not an address"]) {
    assert.equal(groupOf(none), undefined, String(none))
  }
})
