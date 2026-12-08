// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Georgia State Parks on the Air as this source knows it: a copy of what
// `ham2k-gaspota` states, held to that extension's own here so that a new
// season's dates moved there and not here fail a test instead of a weekend.

import { test } from "node:test"
import assert from "node:assert/strict"

import { END_MILLIS, PARKS, START_MILLIS } from "../../../contests/ham2k-gaspota/src/event.ts"

import { GAPOTA, GAPOTA_PARKS, gapotaParksOf, isGapotaOperation, parkRefs } from "./gapota.ts"

test("the weekend and the parks are GA SPOTA's own", () => {
  assert.deepEqual(GAPOTA.periods, [{ startMillis: START_MILLIS, endMillis: END_MILLIS }])
  assert.deepEqual([...GAPOTA_PARKS].sort(), [...PARKS].sort())
})

test("an operation is in the event by its own ref or the State Parks one", () => {
  assert.equal(isGapotaOperation({ refs: [{ type: 'gaspota' }] }), true)
  assert.equal(isGapotaOperation({ refs: [{ type: 'stateparks', ref: 'gasp' }] }), true)
  // Another state's event under the combined extension is not Georgia's.
  assert.equal(isGapotaOperation({ refs: [{ type: 'stateparks', ref: 'TXSP' }] }), false)
  assert.equal(isGapotaOperation({ refs: [{ type: 'potaActivation', ref: 'US-2165' }] }), false)
  assert.equal(isGapotaOperation({}), false)
})

test("the parks spotted are the listed Georgia parks being activated, in order", () => {
  const operation = {
    refs: [
      { type: 'gaspota' },
      { type: 'potaActivation', ref: 'US-4567' },
      { type: 'potaActivation', ref: 'us-2170' },
      { type: 'pota', ref: 'US-2165' },
      { type: 'potaActivation', ref: 'US-2165' },
      { type: 'potaActivation', ref: 'US-2170' },
    ],
  }
  assert.deepEqual(gapotaParksOf(operation), ['US-2170', 'US-2165'])
  assert.deepEqual(gapotaParksOf({ refs: [{ type: 'gaspota' }] }), [])
})

test("a hunted park is a POTA ref, each of two typed in one field is one, and other text is none", () => {
  assert.deepEqual(parkRefs(' us-2165 '), [{ type: 'pota', ref: 'US-2165' }])
  assert.deepEqual(parkRefs('US-2165/US-2170'), [{ type: 'pota', ref: 'US-2165' }, { type: 'pota', ref: 'US-2170' }])
  assert.deepEqual(parkRefs(''), [])
  assert.deepEqual(parkRefs('Vogel'), [])
})
