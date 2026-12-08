// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The Cabrillo log the ARRL's robot reads, and the contest's half of the ADIF
// export.

import { test } from "node:test"
import assert from "node:assert/strict"

import { loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({ operatorName: 'Sam Doe' }) } })

const W_VE = { uuid: 'op-1', stationCall: 'N0DEV', refs: [{ type: 'arrl-10', stationType: 'wve', location: 'NY', section: 'ENY', entry: 'SO-HIGH', modeCategory: 'MIXED' }] }
const XE = { uuid: 'op-2', stationCall: 'XE1ABC', refs: [{ type: 'arrl-10', stationType: 'wve', location: 'JAL' }] }
const DX = { uuid: 'op-3', stationCall: 'PY5EG', refs: [{ type: 'arrl-10', stationType: 'dx' }] }

const at = (minute: number) => Date.UTC(2026, 11, 12, 0, minute)
const QSOS = [
  { uuid: 'q1', their: { call: 'W1AW' }, band: '10m', mode: 'CW', freq: 28050, startAtMillis: at(0), refs: [{ type: 'arrl-10', ourSerial: 1, theirLocation: 'CT' }] },
  { uuid: 'q2', their: { call: 'DL1ABC' }, band: '10m', mode: 'USB', freq: 28450, startAtMillis: at(1), refs: [{ type: 'arrl-10', ourSerial: 2, theirSerial: '1256' }] },
  { uuid: 'q3', their: { call: 'G3ABC/MM' }, band: '10m', mode: 'CW', freq: 28030, startAtMillis: at(2), refs: [{ type: 'arrl-10', ourSerial: 3 }] },
]

async function cabrillo(operation: Record<string, unknown>) {
  const { content } = (await contest.runHook('export', 'generateExport', { operation, qsos: QSOS, exportType: 'arrl-10-cabrillo' })) as { content: string }
  const lines = content.split('\n')
  return { lines, qsos: lines.filter((line) => line.startsWith('QSO:')).map((line) => line.split(/\s+/).slice(1)) }
}

test("a W/VE station's log: our section as LOCATION, our state, and what each station sent", async () => {
  const { lines, qsos } = await cabrillo(W_VE)
  for (const header of ['CONTEST: ARRL-10', 'LOCATION: ENY', 'CATEGORY-BAND: 10M', 'CATEGORY-MODE: MIXED', 'CATEGORY-POWER: HIGH']) {
    assert.ok(lines.includes(header), `missing ${header}`)
  }
  assert.deepEqual(qsos, [
    ['28050', 'CW', '2026-12-12', '0000', 'N0DEV', '599', 'NY', 'W1AW', '599', 'CT'],
    ['28450', 'PH', '2026-12-12', '0001', 'N0DEV', '59', 'NY', 'DL1ABC', '59', '1256'],
    // What was not copied is a dash, never a column dropped.
    ['28030', 'CW', '2026-12-12', '0002', 'N0DEV', '599', 'NY', 'G3ABC/MM', '599', '-'],
  ])
})

test("a Mexican station's LOCATION is its state; a DX station's is DX, and it sends its serial", async () => {
  assert.ok((await cabrillo(XE)).lines.includes('LOCATION: JAL'))
  const { lines, qsos } = await cabrillo(DX)
  assert.ok(lines.includes('LOCATION: DX'))
  assert.deepEqual(qsos.map((q) => q[6]), ['1', '2', '3'])
})

test("the ADIF fields carry the contest id, the serials and both exchanges", async () => {
  const fields = async (qso: Record<string, unknown>, operation: Record<string, unknown>) =>
    Object.fromEntries(((await contest.runHook('adifFields', 'fieldsForOneQSO', { qso, operation })) as { name: string; value: string }[]).map((f) => [f.name, f.value]))
  assert.deepEqual(await fields(QSOS[0], W_VE), { CONTEST_ID: 'ARRL-10', STX_STRING: 'NY', SRX_STRING: 'CT' })
  assert.deepEqual(await fields(QSOS[1], DX), { CONTEST_ID: 'ARRL-10', STX: '2', SRX: '1256', STX_STRING: '2', SRX_STRING: '1256' })
  // A serial left over from before the call was corrected to a W/VE one.
  const corrected = { ...QSOS[0], refs: [{ type: 'arrl-10', theirSerial: '42', theirLocation: 'CT' }] }
  assert.deepEqual(await fields(corrected, W_VE), { CONTEST_ID: 'ARRL-10', STX_STRING: 'NY', SRX_STRING: 'CT' })
})
