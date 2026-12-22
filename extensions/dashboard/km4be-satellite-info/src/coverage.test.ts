// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { COVERAGE_STEPS, coverageCircles, coverageMode, passCoverageCircles } from "./coverage.ts"
import { AO7 } from "./fixtures.ts"
import { passMap } from "./map.ts"
import { findPasses, footprintKm, satrecFromOmm, subPoint } from "./orbit.ts"
import { DEFAULT_SKY_COLORS } from "./sky.ts"

const home = { lat: 39.45, lon: -83.95, heightKm: 0.3 }
const satrec = satrecFromOmm(AO7 as never)
const t0 = Date.parse("2026-10-07T00:00:00Z")
const pass = findPasses(satrec, home as never, t0, 24, 0).find((p) => p.maxElevation > 30)!

test("the circles are evenly spaced moments of the pass, each as wide as the satellite can be heard then", () => {
  const circles = coverageCircles(satrec, pass, "fine")
  assert.equal(circles.length, COVERAGE_STEPS.fine.circles)
  assert.equal(new Set(circles.map((c) => c.id)).size, circles.length)
  const middle = circles[Math.floor(circles.length / 2)]
  const p = subPoint(satrec, pass.aos + (pass.los - pass.aos) * ((Math.floor(circles.length / 2) + 0.5) / circles.length))!
  assert.ok(Math.abs(middle.at.lat - p.lat) < 0.01 && Math.abs(middle.at.lon - p.lon) < 0.01)
  assert.equal(middle.km, Math.round(footprintKm(p.altKm)))
  assert.ok(circles.every((c) => c.km > 1000 && c.km < 4500 && c.width === 0 && /^#[0-9A-F]{8}$/.test(c.fill) && c.fill.endsWith("5EE0C8")))
})

test("they add up to about 40% in the middle, however many there are, and fewer is a coarser picture", () => {
  for (const [mode, { circles, alpha }] of Object.entries(COVERAGE_STEPS)) {
    const full = 1 - (1 - alpha / 255) ** circles
    assert.ok(full > 0.3 && full < 0.45, `${mode}: ${full}`)
  }
  assert.ok(COVERAGE_STEPS.coarse.circles < COVERAGE_STEPS.fine.circles)
})

test("off draws none, and a setting from before reads as fine", () => {
  assert.deepEqual(coverageCircles(satrec, pass, "off"), [])
  assert.equal(coverageMode(undefined), "fine")
  assert.equal(coverageMode("shaded"), "fine")
  assert.equal(coverageMode("area"), "fine")
  assert.equal(coverageMode("coarse"), "coarse")
  assert.equal(coverageMode("off"), "off")
})

test("the map draws them under the circle the satellite is in now, with no picture on it", () => {
  const off = passMap(satrec, home as never, pass, pass.aos - 60_000, DEFAULT_SKY_COLORS, "#FFFFFF") as { circles: { id: string }[]; images?: unknown }
  assert.deepEqual(off.circles.map((c) => c.id), ["footprint"])
  const on = passMap(satrec, home as never, pass, pass.aos - 60_000, DEFAULT_SKY_COLORS, "#FFFFFF", { coverage: "fine" }) as { circles: { id: string }[]; images?: unknown }
  assert.equal(on.images, undefined)
  assert.equal(on.circles.length, COVERAGE_STEPS.fine.circles + 1)
  assert.equal(on.circles[on.circles.length - 1].id, "footprint")
  assert.ok(on.circles.length <= 256)
})

test("a pass's circles are worked out once", () => {
  passCoverageCircles(satrec, pass, "coarse")
  assert.strictEqual(passCoverageCircles(satrec, pass, "coarse"), passCoverageCircles(satrec, pass, "coarse"))
})
