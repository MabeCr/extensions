// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { gridLatitude, gridLongitude, homeCamera, homePlace, latitudeAt, mercatorY, REGIONS, regionCamera, WORLD } from "./geo.ts"

const phone = { width: 374, height: 520 }
const sideways = { width: 784, height: 200 }

/// The box a camera shows on a map of a size, in Web Mercator: where its edges are, in degrees.
function shown(map: { width: number; height: number }, c: { lat: number; lon: number; zoom: number }) {
  const world = Math.min(map.width, map.height) * 2 ** c.zoom
  const halfLon = (map.width / world) * 180
  const y = mercatorY(c.lat)
  const halfY = (map.height / world) * Math.PI
  return { west: c.lon - halfLon, east: c.lon + halfLon, north: latitudeAt(y + halfY), south: latitudeAt(y - halfY) }
}

test("Web Mercator's height and its latitude are each other's inverse", () => {
  for (const lat of [-80, -45, 0, 12.5, 60, 85]) assert.ok(Math.abs(latitudeAt(mercatorY(lat)) - lat) < 1e-9, String(lat))
  assert.ok(Math.abs(mercatorY(85.0511) - Math.PI) < 0.001, "the square world's top")
})

test("a region fills the map with its own box: all of it in view, and as far in as that allows", () => {
  for (const map of [phone, sideways, { width: 1200, height: 800 }]) {
    for (const r of REGIONS.filter((o) => o.value !== "world")) {
      const c = regionCamera(map, r.value)!
      const box = shown(map, c)
      const label = `${r.value} on ${map.width}×${map.height}`
      assert.ok(box.west <= r.west + 0.01 && box.east >= r.east - 0.01 && box.north >= r.north - 0.01 && box.south <= r.south + 0.01, `${label}: ${JSON.stringify(box)}`)
      // One step closer would cut some of it off, unless it is held at the whole world.
      if (c.zoom > 0) {
        const closer = shown(map, { ...c, zoom: c.zoom + 0.5 })
        assert.ok(closer.west > r.west || closer.east < r.east || closer.north < r.north || closer.south > r.south, `${label}: not as far in as it could be`)
      }
    }
  }
  assert.deepEqual(regionCamera(phone, "world"), WORLD)
  assert.equal(regionCamera(phone, "atlantis"), undefined)
})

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
