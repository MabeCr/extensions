// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The 10-Meter Contest counts every station and every multiplier once per
// mode, CW at four points and phone at two, and stops counting after 36
// hours of operating. Callsigns resolve against the bundled country file.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { ARRL10Scorer, scoringHook } from "./scorer.ts"
import { loadHistory, parseHistory, removeHistory } from "./history.ts"

const ctx = { online: false, locale: 'en' } as never
const START = Date.UTC(2026, 11, 12, 0, 0)
const MINUTE = 60 * 1000

function qso(call: string, sent: Record<string, JSONValue> = {}, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return { their: { call }, band: '10m', mode: 'CW', startAtMillis: START, refs: [{ type: 'arrl-10', ...sent }], ...extra }
}

function run(qsos: Record<string, JSONValue>[], ref: Record<string, JSONValue> = { type: 'arrl-10' }) {
  const operation = { uuid: 'op', stationCall: 'N0DEV' }
  let sheet = ARRL10Scorer.startScoresheet({ operation, ref }, ctx)
  const scores = qsos.map((q) => {
    const r = ARRL10Scorer.scoreQso({ scoresheet: sheet, qso: q, operation, ref, isNewDay: false }, ctx)
    sheet = r.scoresheet
    return r.score
  })
  const summary = ARRL10Scorer.summarizeScore({ scoresheet: sheet, operation, ref, scope: 'operation' }, ctx)['arrl-10']
  return { sheet, scores, summary }
}

test("the rules' example: QSO points times the multipliers of both modes", () => {
  // Two CW and one phone: 4 + 4 + 2 = 10 points; CT and DL on CW, CT on phone.
  const { scores, summary } = run([
    qso('W1AW', { theirLocation: 'CT' }),
    qso('DL1ABC', { theirSerial: '12' }),
    qso('W1AW', { theirLocation: 'CT' }, { mode: 'USB' }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [4, 4, 2])
  assert.deepEqual(scores.map((s) => s.notices ?? []), [['newMult'], ['newMult'], ['newMult']])
  assert.equal(summary.total, 10 * 3)
  assert.equal(summary.summary, '×3: 30')
})

test("states, provinces, Mexican states, DXCC entities and ITU regions are each a multiplier", () => {
  const { sheet } = run([
    qso('W1AW', { theirLocation: 'CT' }),
    qso('KL7ABC', { theirLocation: 'AK' }),
    qso('VE3ABC', { theirLocation: 'ON' }),
    qso('XE1ABC', { theirLocation: 'JAL' }),
    qso('KP4ABC', { theirSerial: '5' }),
    qso('JA1ABC', { theirSerial: '9' }),
    qso('JA2XYZ', { theirSerial: '10' }),
    qso('DL1ABC/MM', { theirRegion: '1' }),
  ])
  assert.deepEqual(Object.keys(sheet.modes.CW.mults).sort(), ['AK', 'CT', 'DX:JA', 'DX:KP4', 'JAL', 'ON', 'R:1'])
})

test("a station counts once per mode, W1AW/7 is W1AW, and only 10m counts", () => {
  const { scores } = run([
    qso('W1AW', { theirLocation: 'CT' }),
    qso('W1AW/7', { theirLocation: 'AZ' }),
    qso('W1AW', { theirLocation: 'CT' }, { mode: 'LSB' }),
    qso('W1AW', { theirLocation: 'CT' }, { mode: 'USB' }),
    qso('K9QZO', { theirLocation: 'IL' }, { band: '15m' }),
    qso('K9QZO', { theirLocation: 'IL' }, { mode: 'FT8' }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [4, 0, 2, 0, 0, 0])
  assert.deepEqual(scores.map((s) => s.dupe), [false, true, false, true, undefined, undefined])
  assert.deepEqual(scores[4].alerts, ['invalidBand'])
  assert.deepEqual(scores[5].alerts, ['invalidMode'])
})

test("a location counts only from a station that may send it", () => {
  const { scores, sheet } = run([qso('XE2ABC', { theirLocation: 'TX' }), qso('W1AW', { theirLocation: 'SON' }), qso('VE3ABC', { theirLocation: 'NL' })])
  assert.deepEqual(scores.map((s) => s.alerts), [['invalidExchange'], ['invalidExchange'], undefined])
  assert.deepEqual(Object.keys(sheet.modes.CW.mults), ['NF'])
})

test("CW counts only below 28.300 MHz", () => {
  const { scores } = run([qso('W1AW', { theirLocation: 'CT' }, { freq: 28350 }), qso('W1AW', { theirLocation: 'CT' }, { freq: 28299 })])
  assert.deepEqual(scores.map((s) => s.value), [0, 4])
  assert.deepEqual(scores[0].alerts, ['invalidMode'])
})

test("a CW-only entry scores no phone, and a phone-only one no CW", () => {
  const cw = run([qso('W1AW', { theirLocation: 'CT' }, { mode: 'SSB' })], { type: 'arrl-10', modeCategory: 'CW' })
  assert.deepEqual(cw.scores[0].alerts, ['invalidMode'])
  const phone = run([qso('W1AW', { theirLocation: 'CT' })], { type: 'arrl-10', modeCategory: 'SSB' })
  assert.deepEqual(phone.scores[0].alerts, ['invalidMode'])
})

test("what the station's kind sends is held back until copied, and flagged when it isn't one", () => {
  const { scores } = run([
    qso('W1AW'),
    qso('DL1ABC'),
    qso('G3ABC/MM'),
    qso('K9QZO', { theirLocation: 'ENY' }),
    qso('JA1ABC', { theirSerial: 'abc' }),
  ])
  assert.deepEqual(scores.map((s) => s.incomplete), [['arrl-10/theirLocation'], ['arrl-10/theirSerial'], ['arrl-10/theirRegion'], undefined, undefined])
  assert.deepEqual(scores.map((s) => s.alerts), [undefined, undefined, undefined, ['invalidExchange'], ['invalidExchange']])
  // A DX station's entity is its multiplier whatever its serial says.
  assert.deepEqual(scores[1].notices, ['newMult'])
})

test("only 36 hours of operating count, off-times of 30 minutes or more aside", () => {
  // A contact every 10 minutes, with 70 minutes off after the first hour:
  // 221 ten-minute gaps of operating, 36h 50m, so the last five are past it.
  const qsos: Record<string, JSONValue>[] = []
  for (let i = 0; i <= 37 * 6; i++) {
    const minutes = i * 10 + (i > 6 ? 60 : 0)
    qsos.push(qso(`W${i}AA`, { theirLocation: 'CT' }, { startAtMillis: START + minutes * MINUTE }))
  }
  const { scores, sheet, summary } = run(qsos)
  assert.deepEqual(sheet.offTimes, [[START + 60 * MINUTE, START + 130 * MINUTE]])
  assert.equal(sheet.overtime, 5)
  assert.deepEqual(scores.slice(-6).map((s) => s.value), [4, 0, 0, 0, 0, 0])
  assert.deepEqual(scores.at(-1)!.alerts, ['overTime'])
  assert.match(summary.longSummary ?? '', /all 36h 00m used/)
  assert.match(summary.longSummary ?? '', /0100Z–0210Z \(1h 10m\)/)
})

test("a station not yet copied is a new multiplier where its likely location is new, and a logged one never is", async () => {
  loadHistory(parseHistory('!!Order!!,Call,State,\nAA0A,MO,\n'))
  try {
    const { scores } = run([qso('AA0A')])
    assert.deepEqual(scores[0].notices, ['newMult'])
    assert.equal(scores[0].inferred, true)
    const result = await scoringHook().scoreQsos(
      { operation: { uuid: 'op', stationCall: 'N0DEV', refs: [{ type: 'arrl-10' }] }, qsos: [{ uuid: 'q1', ...qso('AA0A') }] } as never,
      ctx,
    )
    assert.equal(result.qsoScores.q1.notices, undefined)
  } finally {
    removeHistory()
  }
})
