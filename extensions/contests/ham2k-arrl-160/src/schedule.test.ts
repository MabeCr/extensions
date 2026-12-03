// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The weekend, checked against the ARRL's own calendar for 2026 (Dec 4-6) and
// against the rule for Decembers starting on other weekdays.

import { test } from "node:test"
import assert from "node:assert/strict"

import { endOfContest, isContestOn, nextContestDate, relevanceFor, startOfContest } from "./schedule.ts"

test("the contest starts 2200 UTC Friday and runs 42 hours, to 1559 UTC Sunday", () => {
  assert.equal(new Date(startOfContest(2026)).toISOString(), '2026-12-04T22:00:00.000Z')
  assert.equal(new Date(endOfContest(2026)).toISOString(), '2026-12-06T16:00:00.000Z')
})

test("the first full weekend can start on the last day of November", () => {
  // December 2029 begins on a Saturday: the Friday is November 30.
  assert.equal(new Date(startOfContest(2029)).toISOString(), '2029-11-30T22:00:00.000Z')
  // December 2030 begins on a Sunday: the first full weekend is the 7th-8th.
  assert.equal(new Date(startOfContest(2030)).toISOString(), '2030-12-06T22:00:00.000Z')
})

test("the date offered moves to next year three days after a running ends", () => {
  assert.equal(nextContestDate(Date.UTC(2026, 10, 20)), '2026-12-04')
  assert.equal(nextContestDate(Date.UTC(2026, 11, 9)), '2026-12-04')
  assert.equal(nextContestDate(Date.UTC(2026, 11, 10)), '2027-12-03')
})

test("the contest is on only inside its 42 hours", () => {
  assert.equal(isContestOn(Date.UTC(2026, 11, 4, 21, 59)), false)
  assert.equal(isContestOn(Date.UTC(2026, 11, 4, 22, 0)), true)
  assert.equal(isContestOn(Date.UTC(2026, 11, 6, 15, 59)), true)
  assert.equal(isContestOn(Date.UTC(2026, 11, 6, 16, 0)), false)
  assert.equal(relevanceFor(Date.UTC(2026, 11, 5)), 1)
})

test("the catalog's dates are the ones the schedule runs on", async () => {
  const { default: manifest } = await import("../manifest.json", { with: { type: "json" } })
  const years = manifest.relevance.dates.map((date: string) => Number(date.slice(0, 4)))
  assert.deepEqual(manifest.relevance.dates, years.map((year: number) => new Date(startOfContest(year)).toISOString().slice(0, 10)))
})
