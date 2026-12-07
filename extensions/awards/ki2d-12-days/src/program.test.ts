// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What a contact claims for the 12 Days of Christmas. The calls are reissued
// special-event 1x2s, so a claim outside the event's window puts a stranger
// on the checklist; a wrong slot or holder sends the operator after a
// station they already have.

import { test, mock } from "node:test"
import assert from "node:assert/strict"

import type { ClaimSlot, JSONValue, QsoClaim } from "@ham2k/extension-sdk"

import { EDITIONS, twelveDaysProgram } from "./program.ts"

const ctx = { locale: "en" } as Parameters<NonNullable<typeof twelveDaysProgram.summarizeClaims>>[1]

const DEC_20 = Date.UTC(2026, 11, 20, 18, 30)

function qso(extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return { uuid: "q1", startAtMillis: DEC_20, our: { call: "KI2D" }, their: { call: "W2P" }, band: "20m", mode: "SSB", ...extra }
}

function claims(contact: Record<string, JSONValue>): QsoClaim[] {
  return (twelveDaysProgram.claimsForQsos({ qsos: [contact] }, ctx) as Record<string, QsoClaim[]>).q1 ?? []
}

function summary(edition: string | undefined, refs: string[], extra: ClaimSlot[] = [], now = DEC_20) {
  const slots: ClaimSlot[] = [...refs.map((ref) => ({ ref, band: null, mode: null, level: "worked" as const })), ...extra]
  const clock = mock.method(Date, "now", () => now)
  try {
    return (twelveDaysProgram.summarizeClaims({ holder: "KI2D", edition, slots }, ctx) as Record<string, Record<string, JSONValue>>).stations
  } finally {
    clock.mock.restore()
  }
}

test("the program is annual: each year's event is its own checklist", () => {
  assert.equal(twelveDaysProgram.program.editions, "annual")
})

// The certificates read only the Mixed slot; the band-and-mode one feeds the
// summary's breakdown and the new-band marks.
test("a contact claims the station for Mixed, and its band in its mode, in the year's edition", () => {
  assert.deepEqual(claims(qso()), [
    { holder: "KI2D", ref: "W2P", label: "Partridge in a Pear Tree", edition: "2026", level: "worked", band: null, mode: null },
    { holder: "KI2D", ref: "W2P", label: "Partridge in a Pear Tree", edition: "2026", level: "worked", band: "20m", mode: "SSB" },
  ])
  assert.equal(claims(qso({ mode: "usb" }))[1]?.mode, "SSB", "either sideband is SSB")
  assert.equal(claims(qso({ mode: "FT8" }))[1]?.mode, "FT8")
  assert.deepEqual(claims(qso({ mode: "NOPE" })).length, 1, "an unknown mode still claims the station")
  assert.deepEqual(claims(qso({ band: undefined as unknown as JSONValue })).length, 1, "so does a contact with no band")
  assert.equal(claims(qso({ their: { call: "GB12XMAS" } }))[0]?.label, "Bonus: England")
})

test("only contacts made while the event is on count", () => {
  assert.deepEqual(claims(qso({ startAtMillis: Date.UTC(2026, 11, 13, 23, 59) })), [], "the day before")
  assert.equal(claims(qso({ startAtMillis: Date.UTC(2026, 11, 14) })).length, 2, "the first minute")
  // Christmas evening in the US is already the 26th in UTC.
  assert.equal(claims(qso({ startAtMillis: Date.UTC(2026, 11, 26, 3) })).length, 2, "Christmas night, Eastern")
  assert.equal(claims(qso({ startAtMillis: Date.UTC(2026, 11, 26, 23, 59, 59) })).length, 2, "the last second of the 26th")
  assert.deepEqual(claims(qso({ startAtMillis: Date.UTC(2026, 11, 27) })), [], "the 27th")
  assert.deepEqual(claims(qso({ startAtMillis: Date.UTC(2026, 6, 4) })), [], "W2P in July is someone else")
  assert.deepEqual(claims(qso({ startAtMillis: Date.UTC(2031, 11, 20) })), [], "a year with no list")
  assert.deepEqual(claims(qso({ startAtMillis: undefined as unknown as JSONValue })), [], "no time at all")
})

test("a portable suffix is the same station, and other calls claim nothing", () => {
  assert.equal(claims(qso({ their: { call: "w2p/4" } }))[0]?.ref, "W2P")
  assert.deepEqual(claims(qso({ their: { call: "W2X" } })), [])
  assert.deepEqual(claims(qso({ band: "event", their: { call: "W2P" } })), [], "an event marker")
  assert.deepEqual(claims(qso({ deleted: true })), [])
})

test("the holder is the operator's base call, wherever they operate from", async () => {
  assert.equal(claims(qso({ our: { call: "KI2D/P", grid: "FN31" } }))[0]?.holder, "KI2D")
  assert.deepEqual(await twelveDaysProgram.holdersFor({ station: { call: "ki2d/m" } }, ctx), ["KI2D"])
  assert.deepEqual(await twelveDaysProgram.holdersFor({ station: { call: "" } }, ctx), [])
})

test("LoTW and paper QSLs confirm a contact", () => {
  assert.deepEqual(claims(qso({ qsl: { lotw: { received: true } } }))[0]?.by, "lotw")
  assert.equal(claims(qso({ qsl: { qsl: { received: true } } }))[0]?.level, "confirmed")
})

// Each certificate is one step: misplacing the boundary between them names
// an award the operator has not earned.
test("the summary names the certificate the checklist has earned", () => {
  const days = Object.keys(EDITIONS["2026"].days)
  assert.equal(summary("2026", []).summary, undefined)
  assert.equal(summary("2026", ["VA2XMS"]).summary, "Certificate", "any one station, a bonus included")
  assert.equal(summary("2026", days.slice(0, 11)).summary, "Certificate")
  assert.equal(summary("2026", days).summary, "Clean Sweep")
  assert.equal(summary("2026", [...days, "VA2XMS"]).summary, "Clean Sweep Plus")
  assert.equal(summary("2026", [...days, "VA2XMS", "GB12XMAS"]).summary, "Super Sweep")
  assert.equal(summary("2026", [...days, "VA2XMS", "GB12XMAS"]).total, 14)
})

// A band-and-mode slot alone is not the station: only Mixed earns a gift.
test("the headline counts the gifts worked and the days left", () => {
  const days = Object.keys(EDITIONS["2026"].days)
  assert.equal(summary("2026", days.slice(0, 7)).label, "7 of 12 gifts · 6 days left", "Dec 20 to 25, today included")
  assert.equal(summary("2026", [...days.slice(0, 7), "GB12XMAS"]).label, "7 of 12 gifts + 1 bonus · 6 days left")
  assert.equal(summary("2026", [], [{ ref: "W2P", band: "20m", mode: "SSB", level: "worked" }]).label, "0 of 12 gifts · 6 days left")
  assert.equal(summary("2026", [], [], Date.UTC(2026, 10, 30, 12)).label, "0 of 12 gifts · starts in 14 days")
  assert.equal(summary("2026", [], [], Date.UTC(2026, 11, 24, 12)).label, "0 of 12 gifts · 2 days left")
  assert.equal(summary("2026", [], [], Date.UTC(2026, 11, 25, 12)).label, "0 of 12 gifts · last day")
  assert.equal(summary("2026", [], [], Date.UTC(2026, 11, 26, 20)).label, "0 of 12 gifts · last day", "the window's grace day")
  assert.equal(summary("2026", [], [], Date.UTC(2026, 11, 27)).label, "0 of 12 gifts · over")
})

test("the detail lists every station in the song's order, with the bands it was worked on in each mode", () => {
  const slot = (ref: string, band: string, mode: string): ClaimSlot => ({ ref, band, mode, level: "worked" })
  const detail = summary("2026", ["W2T", "GB12XMAS"], [slot("W2T", "40m", "CW"), slot("W2T", "15m", "SSB"), slot("W2T", "20m", "CW"), slot("GB12XMAS", "20m", "FT8")])
    .longSummary as string
  const lines = detail.split("\n").map((line) => line.replaceAll("\u00a0", "_"))
  // Each call padded to the longest, so what follows lines up.
  assert.equal(lines[0], "`W2P_____` ⬜ 🍐 Partridge in a Pear Tree")
  assert.equal(lines[1], "`W2T_____` ✅ 🕊️ 2 Turtle Doves")
  assert.equal(lines[2], "&emsp;&emsp;CW 40m, 20m; SSB 15m", "modes in their usual order, bands by frequency")
  assert.equal(lines[3], "`W2F_____` ⬜ 🐔 3 French Hens", "a station not worked has no detail line")
  assert.deepEqual(lines.slice(-3), ["`VA2XMS__` ⬜ 🎁 Bonus: Canada", "`GB12XMAS` ✅ 🎁 Bonus: England", "&emsp;&emsp;FT8 20m"])
})
