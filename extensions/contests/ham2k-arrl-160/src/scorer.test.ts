// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The 160-Meter Contest's scoring turns on which side each station is on:
// 2 points between W/VE stations, 5 with DX, no DX-to-DX, and DXCC entities
// as multipliers only for a W/VE entrant. Callsigns resolve against the
// bundled country file.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { JSONValue } from "@ham2k/extension-sdk"

import { ARRL160Scorer, scoringHook } from "./scorer.ts"
import { loadHistory, parseHistory, removeHistory } from "./history.ts"

const ctx = { online: false, locale: 'en' } as never
const START = Date.UTC(2026, 11, 4, 22, 0)

function qso(call: string, section = '', extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return {
    their: { call },
    band: '160m',
    mode: 'CW',
    startAtMillis: START,
    refs: section === undefined ? [] : [{ type: 'arrl-160', theirSection: section }],
    ...extra,
  }
}

function run(stationCall: string, qsos: Record<string, JSONValue>[], ref: Record<string, JSONValue> = { type: 'arrl-160' }) {
  const operation = { uuid: 'op', stationCall }
  let sheet = ARRL160Scorer.startScoresheet({ operation, ref }, ctx)
  const scores = qsos.map((q) => {
    const r = ARRL160Scorer.scoreQso({ scoresheet: sheet, qso: q, operation, ref, isNewDay: false }, ctx)
    sheet = r.scoresheet
    return r.score
  })
  const summary = ARRL160Scorer.summarizeScore({ scoresheet: sheet, operation, ref, scope: 'operation' }, ctx)['arrl-160']
  return { sheet, scores, summary }
}

test("a W/VE station: 2 points for W/VE, 5 for DX; sections and DXCC entities multiply", () => {
  const { scores, summary } = run('N0DEV', [qso('W1AW', 'CT'), qso('K1ABC', 'CT'), qso('DL1ABC'), qso('DL2XYZ'), qso('JA1ABC'), qso('KH6ABC', 'PAC')])
  assert.deepEqual(scores.map((s) => s.value), [2, 2, 5, 5, 5, 2])
  assert.deepEqual(scores.map((s) => s.notices ?? []), [['newMult'], [], ['newMult'], [], ['newMult'], ['newMult']])
  // 21 points × (CT, PAC + DL, JA).
  assert.equal(summary.total, 21 * 4)
  assert.equal(summary.summary, '×4: 84')
})

test("Alaska, Hawaii and the possessions are W/VE stations sending sections, not DXCC multipliers", () => {
  const { scores, sheet } = run('N0DEV', [qso('KL7ABC', 'AK'), qso('KP4ABC', 'PR'), qso('KH2ABC', 'PAC')])
  assert.deepEqual(scores.map((s) => s.value), [2, 2, 2])
  assert.deepEqual(Object.keys(sheet.entities), [])
  assert.deepEqual(Object.keys(sheet.sections).sort(), ['AK', 'PAC', 'PR'])
})

test("a DX station: 5 points a W/VE contact, sections multiply, DX-to-DX doesn't count", () => {
  const { scores, summary, sheet } = run('DL1ABC', [qso('W1AW', 'CT'), qso('VE3ABC', 'ONS'), qso('JA1ABC'), qso('K9QZO', 'IL')])
  assert.deepEqual(scores.map((s) => s.value), [5, 5, 0, 5])
  assert.deepEqual(scores[2].alerts, ['invalidCategory'])
  assert.deepEqual(Object.keys(sheet.entities), [])
  assert.equal(summary.total, 15 * 3)
})

test("which side we're on follows setup over our call", () => {
  const { scores } = run('DL1ABC', [qso('W1AW', 'CT'), qso('JA1ABC')], { type: 'arrl-160', stationType: 'wve' })
  assert.deepEqual(scores.map((s) => s.value), [2, 5])
})

test("each station counts once, W1AW/7 is W1AW, and only 160m CW counts", () => {
  const { scores } = run('N0DEV', [
    qso('W1AW', 'CT'),
    qso('W1AW/7', 'AZ'),
    qso('W1AW', 'CT'),
    qso('K9QZO', 'IL', { band: '80m' }),
    qso('K9QZO', 'IL', { mode: 'SSB' }),
  ])
  assert.deepEqual(scores.map((s) => s.value), [2, 0, 0, 0, 0])
  assert.equal(scores[0].dupe, false)
  assert.equal(scores[1].dupe, true)
  assert.deepEqual(scores[3].alerts, ['invalidBand'])
  assert.deepEqual(scores[4].alerts, ['invalidMode'])
})

test("a maritime or aeronautical mobile is DX wherever its call is from: a contact, no multiplier, and its region to copy", () => {
  const { scores, sheet } = run('N0DEV', [qso('DL1ABC/MM', '', { refs: [{ type: 'arrl-160', theirRegion: '1' }] }), qso('W1AW/MM'), qso('VE3ABC/AM', '', { refs: [{ type: 'arrl-160', theirRegion: '5' }] })])
  assert.deepEqual(scores.map((s) => s.value), [5, 5, 5])
  assert.equal(scores[0].notices, undefined)
  assert.deepEqual(scores[1].incomplete, ['arrl-160/theirRegion'])
  assert.deepEqual(scores[2].alerts, ['invalidExchange'])
  assert.deepEqual(sheet.entities, {})
  assert.deepEqual(sheet.sections, {})
  // And a DX entrant may not work one.
  assert.deepEqual(run('DL1ABC', [qso('W1AW/MM')]).scores[0].alerts, ['invalidCategory'])
})

test("a W/VE contact with no section is held back; one that isn't a section scores but is flagged", () => {
  const { scores, sheet } = run('N0DEV', [qso('W1AW', ''), qso('K9QZO', 'XX')])
  assert.deepEqual(scores[0].incomplete, ['arrl-160/theirSection'])
  assert.deepEqual(scores[1].alerts, ['invalidExchange'])
  assert.deepEqual(scores.map((s) => s.value), [2, 2])
  assert.deepEqual(sheet.sections, {})
})

test("a station not yet copied is a new section where its likely one is new, and a logged one never is", async () => {
  loadHistory(parseHistory('!!Order!!,Call,Exch1,\nAA0A,MO,\n'))
  try {
    const { scores } = run('N0DEV', [qso('AA0A', '')])
    assert.deepEqual(scores[0].notices, ['newMult'])
    assert.equal(scores[0].inferred, true)

    const result = await scoringHook().scoreQsos(
      { operation: { uuid: 'op', stationCall: 'N0DEV', refs: [{ type: 'arrl-160' }] }, qsos: [{ uuid: 'q1', ...qso('AA0A', '') }] } as never,
      ctx,
    )
    assert.equal(result.qsoScores.q1.notices, undefined)
    assert.equal(result.qsoScores.q1.inferred, undefined)
  } finally {
    removeHistory()
  }
})
