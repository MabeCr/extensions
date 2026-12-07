// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// SOTA's dry run takes any mode, a band written as a frequency, and another
// station's callsign as the activator's: whatever this file lets through
// reaches the database unchecked.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PushRecord } from '@ham2k/extension-sdk'
import { postFormOf, sotaBand, sotaItemOf, sotaMode, SotaRecordProblem } from './records.ts'
import { adif } from './testAdif.ts'


const base = { STATION_CALLSIGN: 'KI2D', CALL: 'N0CALL', QSO_DATE: '20261101', TIME_ON: '100500', BAND: '20m', MODE: 'SSB' }
const record = (fields: Record<string, string | undefined>): PushRecord => ({ uuid: 'q1', adif: [adif({ ...base, ...fields })] })
const problem = (fields: Record<string, string | undefined>) =>
  assert.throws(() => sotaItemOf(record(fields), 'KI2D'), SotaRecordProblem)

test('every band goes as SOTA names it, and one SOTA does not list never goes', () => {
  assert.equal(sotaBand('20m'), '14MHz')
  assert.equal(sotaBand('70CM'), '433MHz')
  assert.equal(sotaBand('2190m'), 'VLF')
  assert.equal(sotaBand('3cm'), '10GHz')
  problem({ MY_SOTA_REF: 'W2/GC-001', BAND: '14.310MHz' })
  problem({ MY_SOTA_REF: 'W2/GC-001', BAND: undefined })
})

test('every mode goes as one of the seven SOTA counts', () => {
  assert.equal(sotaMode('SSB', 'USB'), 'SSB')
  assert.equal(sotaMode('ft8'), 'DATA')
  assert.equal(sotaMode('MFSK', 'FT4'), 'DATA')
  assert.equal(sotaMode('DIGITALVOICE', 'FREEDV'), 'DV')
  assert.equal(sotaMode('DSTAR'), 'DV')
  assert.equal(sotaMode('SSTV'), 'OTHER')
  assert.equal(sotaMode('CW'), 'CW')
})

test('a contact on the operator’s own summit is an activation contact, in SOTA’s date and time', () => {
  const item = sotaItemOf(record({ MY_SOTA_REF: 'w2/gc-001', COMMENT: ' 5/9 ' }), 'KI2D')
  assert.deepEqual(item, {
    kind: 'activation',
    ownCallsign: 'KI2D',
    summit: 'W2/GC-001',
    date: '1/11/2026',
    qso: { date: '1/11/2026', time: '10:05', callsign: 'N0CALL', band: '14MHz', mode: 'SSB', comments: '5/9', s2sSummitCode: '', location: '' },
  })
})

test('a summit at both ends is an activation contact naming the other summit', () => {
  const item = sotaItemOf(record({ MY_SOTA_REF: 'W2/GC-001', SOTA_REF: 'W2/GC-002' }), 'KI2D')
  assert.equal(item.kind, 'activation')
  assert.equal(item.kind === 'activation' && item.qso.s2sSummitCode, 'W2/GC-002')
})

test('a summit at the other end only is a chase of it', () => {
  const item = sotaItemOf(record({ SOTA_REF: 'W2/GC-002', TIME_ON: '0905' }), 'KI2D')
  assert.equal(item.kind, 'chase')
  if (item.kind !== 'chase') return
  assert.equal(item.chase.s2sSummitCode, 'W2/GC-002')
  assert.equal(item.chase.summitCode, '')
  assert.equal(item.chase.timeStr, '09:05')
})

test('a contact SOTA could not file is refused with its reason', () => {
  problem({})
  problem({ MY_SOTA_REF: 'W2/GC-001,W2/GC-002' })
  problem({ SOTA_REF: 'W2/GC-002,W2/GC-003' })
  problem({ MY_SOTA_REF: 'W2/GC-001', CALL: 'N0CALL!' })
  problem({ MY_SOTA_REF: 'W2/GC-001', QSO_DATE: '2026-11-01' })
})

test('the activator is the station that logged the contact, never another', () => {
  problem({ MY_SOTA_REF: 'W2/GC-001', STATION_CALLSIGN: 'W1AW' })
  const unknown = sotaItemOf(record({ SOTA_REF: 'W2/GC-002', STATION_CALLSIGN: 'UNKNOWN' }), 'KI2D')
  assert.equal(unknown.kind === 'chase' && unknown.chase.ownCallsign, 'KI2D')
})

test('an upload read back posts with its dates as SOTA takes them, and nothing else changed', () => {
  const body = postFormOf({
    activations: [{ date: '2026-05-10', summit: 'W2/GC-107', ownCallsign: 'KI2D', qsos: [{ date: '2026-05-10', time: '14:14', location: '35.4,-79.3', id: null }] }],
    chases: [{ date: '2026-05-11', timeStr: '10:00', notes: 'kept' }],
  })
  assert.deepEqual(body, {
    activations: [{ date: '10/5/2026', summit: 'W2/GC-107', ownCallsign: 'KI2D', qsos: [{ date: '10/5/2026', time: '14:14', location: '35.4,-79.3', id: null }] }],
    chases: [{ date: '11/5/2026', timeStr: '10:00', notes: 'kept' }],
    s2s: [],
  })
})
