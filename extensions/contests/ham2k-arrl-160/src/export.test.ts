// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The Cabrillo log the ARRL's robot reads, and the contest's half of the ADIF
// export. The ADIF file is written by the core `adif` exporter, which this
// hook only DELEGATES to; the kernel's local-invoke seam stands in for it.

import { beforeEach, test } from "node:test"
import assert from "node:assert/strict"

import { loadExtension } from "./sdkGapTesting.ts"
import manifest from "../manifest.json" with { type: "json" }

const contest = await loadExtension(() => import("./index.ts"), {
  hostCalls: { getSettings: () => ({ operatorName: 'Sam Doe', operatorEmail: 'sam@example.com' }) },
})

let delegated: { args: Record<string, unknown>; key: string | null | undefined }[] = []
const polo = (globalThis as unknown as { __polo: Record<string, unknown> }).__polo
polo.invokeLocal = async (_category: string, _method: string, args: Record<string, unknown>, _online: unknown, key?: string | null) => {
  delegated.push({ args, key })
  return [{ ok: true, value: { content: '<CALL:4>W1AW <EOR>' } }]
}

beforeEach(() => {
  delegated = []
})

const W_VE = { uuid: 'op-1', stationCall: 'N0DEV', grid: 'FN31', refs: [{ type: 'arrl-160', stationType: 'wve', section: 'CT', entry: 'SO-HIGH' }] }
const DX = { uuid: 'op-2', stationCall: 'DL1ABC', refs: [{ type: 'arrl-160', stationType: 'dx', section: 'CT', entry: 'SOU-LOW' }] }

const at = (minute: number) => Date.UTC(2026, 11, 4, 22, minute)
const QSOS = [
  { uuid: 'q1', their: { call: 'K9QZO' }, band: '160m', mode: 'CW', freq: 1825, startAtMillis: at(0), refs: [{ type: 'arrl-160', theirSection: 'IL' }] },
  { uuid: 'q2', their: { call: 'JA1ABC', sent: '579' }, our: { sent: '559' }, band: '160m', mode: 'CW', freq: 1823, startAtMillis: at(1), refs: [] },
  { uuid: 'q3', their: { call: 'W1AW' }, band: '160m', mode: 'CW', freq: 1830, startAtMillis: at(2), refs: [{ type: 'arrl-160' }] },
  // A section left over from before the call was corrected to a DX one.
  { uuid: 'q4', their: { call: 'DL1ABC' }, band: '160m', mode: 'CW', freq: 1831, startAtMillis: at(3), refs: [{ type: 'arrl-160', theirSection: 'CT' }] },
  { uuid: 'q5', their: { call: 'G3ABC/MM' }, band: '160m', mode: 'CW', freq: 1832, startAtMillis: at(4), refs: [{ type: 'arrl-160', theirRegion: '1' }] },
]

async function exportAs(operation: Record<string, unknown>, exportType: string) {
  return (await contest.runHook('export', 'generateExport', { operation, qsos: QSOS, exportType })) as { filename: string; content: string }
}

function qsoLines(content: string): string[][] {
  return content.split('\n').filter((line) => line.startsWith('QSO:')).map((line) => line.split(/\s+/).slice(1))
}

test("a W/VE station's log: our section, theirs from W/VE, DX for a DX station", async () => {
  const { content, filename } = await exportAs(W_VE, 'arrl-160-cabrillo')
  const lines = content.split('\n')
  for (const header of [
    'CONTEST: ARRL-160',
    'CALLSIGN: N0DEV',
    'LOCATION: CT',
    'CATEGORY-OPERATOR: SINGLE-OP',
    'CATEGORY-ASSISTED: NON-ASSISTED',
    'CATEGORY-BAND: 160M',
    'CATEGORY-POWER: HIGH',
    'CATEGORY-MODE: CW',
    'NAME: Sam Doe',
  ]) {
    assert.ok(lines.includes(header), `missing ${header}`)
  }
  assert.deepEqual(qsoLines(content), [
    ['1825', 'CW', '2026-12-04', '2200', 'N0DEV', '599', 'CT', 'K9QZO', '599', 'IL'],
    ['1823', 'CW', '2026-12-04', '2201', 'N0DEV', '559', 'CT', 'JA1ABC', '579', 'DX'],
    // A section not copied is a dash, never a column dropped.
    ['1830', 'CW', '2026-12-04', '2202', 'N0DEV', '599', 'CT', 'W1AW', '599', '-'],
    ['1831', 'CW', '2026-12-04', '2203', 'N0DEV', '599', 'CT', 'DL1ABC', '599', 'DX'],
    ['1832', 'CW', '2026-12-04', '2204', 'N0DEV', '599', 'CT', 'G3ABC/MM', '599', '1'],
  ])
  assert.match(filename, /ARRL-160/)
})

test("a DX station's log: LOCATION DX, and DX where its section would be", async () => {
  const { content } = await exportAs(DX, 'arrl-160-cabrillo')
  assert.ok(content.split('\n').includes('LOCATION: DX'))
  assert.deepEqual(qsoLines(content)[0], ['1825', 'CW', '2026-12-04', '2200', 'DL1ABC', '599', 'DX', 'K9QZO', '599', 'IL'])
})

test("the ADIF export delegates once, to the core exporter alone, as this contest's log", async () => {
  await exportAs(W_VE, 'arrl-160-adif')
  assert.equal(delegated.length, 1)
  assert.equal(delegated[0].key, 'adif')
  assert.equal(delegated[0].args.mainHandler, manifest.key)
})

test("the ADIF fields carry the contest id and both sections", async () => {
  const fields = (await contest.runHook('adifFields', 'fieldsForOneQSO', { qso: QSOS[0], operation: W_VE })) as { name: string; value: string }[]
  assert.deepEqual(Object.fromEntries(fields.map((f) => [f.name, f.value])), {
    CONTEST_ID: 'ARRL-160',
    ARRL_SECT: 'IL',
    STX_STRING: 'CT',
    SRX_STRING: 'IL',
  })
  const dx = (await contest.runHook('adifFields', 'fieldsForOneQSO', { qso: QSOS[0], operation: DX })) as { name: string; value: string }[]
  assert.deepEqual(dx.map((f) => f.name), ['CONTEST_ID', 'ARRL_SECT', 'SRX_STRING'])
  const corrected = (await contest.runHook('adifFields', 'fieldsForOneQSO', { qso: QSOS[3], operation: W_VE })) as { name: string; value: string }[]
  assert.deepEqual(corrected.map((f) => f.name), ['CONTEST_ID', 'STX_STRING'])
})

test("only the two export types it offers are answered", async () => {
  assert.equal((await exportAs(W_VE, 'pota-adif')).content, '')
})
