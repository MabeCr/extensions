// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The weekend, checked against the ARRL's own calendar for 2026 (Dec 12-13)
// and against the rule for Decembers starting on other weekdays.

import { test } from "node:test"
import assert from "node:assert/strict"

import { endOfContest, isContestOn, nextContestDate, startOfContest } from "./schedule.ts"

test("the contest runs 0000 UTC Saturday to 2359 UTC Sunday of the second full weekend", () => {
  assert.equal(new Date(startOfContest(2026)).toISOString(), '2026-12-12T00:00:00.000Z')
  assert.equal(new Date(endOfContest(2026)).toISOString(), '2026-12-14T00:00:00.000Z')
  // December 2029 begins on a Saturday: the second full weekend is the 8th.
  assert.equal(new Date(startOfContest(2029)).toISOString().slice(0, 10), '2029-12-08')
  // December 2030 begins on a Sunday: the 14th.
  assert.equal(new Date(startOfContest(2030)).toISOString().slice(0, 10), '2030-12-14')
})

test("the date offered moves to next year three days after a running ends", () => {
  assert.equal(nextContestDate(Date.UTC(2026, 11, 3)), '2026-12-12')
  assert.equal(nextContestDate(Date.UTC(2026, 11, 16)), '2026-12-12')
  assert.equal(nextContestDate(Date.UTC(2026, 11, 18)), '2027-12-11')
})

test("the contest is on only inside its 48 hours", () => {
  assert.equal(isContestOn(Date.UTC(2026, 11, 11, 23, 59)), false)
  assert.equal(isContestOn(Date.UTC(2026, 11, 12, 0, 0)), true)
  assert.equal(isContestOn(Date.UTC(2026, 11, 13, 23, 59)), true)
  assert.equal(isContestOn(Date.UTC(2026, 11, 14, 0, 0)), false)
})

test("the catalog's dates are the ones the schedule runs on", async () => {
  const { default: manifest } = await import("../manifest.json", { with: { type: "json" } })
  const years = manifest.relevance.dates.map((date: string) => Number(date.slice(0, 4)))
  assert.deepEqual(manifest.relevance.dates, years.map((year: number) => new Date(startOfContest(year)).toISOString().slice(0, 10)))
})
