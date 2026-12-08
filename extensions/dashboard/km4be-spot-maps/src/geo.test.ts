// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { gridLatitude, gridLongitude, homeCamera, homePlace, WORLD } from "./geo.ts"

test("a grid square is a longitude and a latitude, to the middle of the smallest square it names", () => {
  assert.ok(Math.abs(gridLongitude("FN31")! - -73) < 0.001, "four characters: the square's middle")
  assert.ok(Math.abs(gridLatitude("FN31")! - 41.5) < 0.001)
  assert.ok(Math.abs(gridLongitude("EM79vo")! - -84.2083) < 0.01, "six: the subsquare’s")
  assert.ok(Math.abs(gridLatitude("EM79vo")! - 39.6042) < 0.01)
  assert.ok(Math.abs(gridLongitude("jo22")! - 5) < 0.001, "in any case")
  assert.ok(Math.abs(gridLatitude("jo22")! - 52.5) < 0.001)
  assert.ok(Math.abs(gridLongitude("  RR99xx ")! - 179.96) < 0.1)
  for (const bad of ["", "ZZ99", "FN", "F3N1", "EM7", 12, null, undefined, {}]) {
    assert.equal(gridLongitude(bad), undefined, String(bad))
    assert.equal(gridLatitude(bad), undefined, String(bad))
  }
})

test("the map opens on the operator's place, zoomed in on it, or on the whole of the world where there is no grid", () => {
  assert.deepEqual(homeCamera(undefined), WORLD)
  assert.deepEqual(homeCamera("nonsense"), WORLD)
  assert.deepEqual(homeCamera("EM79vo"), { lat: 39.604, lon: -84.208, zoom: 4 })
  assert.deepEqual(homePlace("EM79vo"), { lat: 39.604, lon: -84.208 })
  assert.equal(homePlace(""), undefined)
})
