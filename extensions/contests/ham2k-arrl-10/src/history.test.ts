// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// N1MM's ARRL 10 call history, read as the file is published and offered
// while logging.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { HookContext, JSONValue } from "@ham2k/extension-sdk"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"
import { historyFor, loadHistory, parseHistory, removeHistory, suggestedLocation } from "./history.ts"

/// The head of ARRL10M_2026-003.txt as published, plus rows for the cases
/// the full file has a handful of.
const FILE = [
  '!!Order!!,Call,State,',
  '#',
  '# ARRL10M',
  '# Last Edit,2026-03-05',
  '6D5C,JAL,',
  'AA0A,MO,',
  'VO2AC,LB,',
  'VE1XX,NL,',
  'W1XYZ,XX,',
  '',
].join('\r\n')

test("each call's location, by the column the Order line names", () => {
  assert.deepEqual(parseHistory(FILE), { '6D5C': 'JAL', AA0A: 'MO', VO2AC: 'LB', VE1XX: 'NF' })
  assert.deepEqual(parseHistory('!!Order!!;Exch1;Call\nil;w9jj'), { W9JJ: 'IL' })
})

type Control = { key: string; input: Record<string, unknown> }

test("logging offers our serial as DX, and the field their call sends: a location, a serial or a region", async () => {
  const contest = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({}) } })
  await contest.runHook('dataFile', 'onLoadRawData', parseHistory(FILE), { key: 'ham2k-arrl-10-history' })
  try {
    const controls = async (their: Record<string, string>, stationCall = 'N0DEV') =>
      (await contest.runHook('activity', 'loggingControls', {
        operation: fixtureOperation({ stationCall, refs: [{ type: 'arrl-10', location: 'CT' }] }),
        qso: { their },
      })) as Control[]
    const keys = async (their: Record<string, string>, stationCall?: string) => (await controls(their, stationCall)).map((c) => c.key)

    assert.deepEqual(await keys({ call: 'W1AW' }), ['arrl-10/theirLocation'])
    assert.deepEqual(await keys({ call: 'DL1ABC' }), ['arrl-10/theirSerial'])
    assert.deepEqual(await keys({ call: 'G3ABC/MM' }), ['arrl-10/theirRegion'])
    assert.deepEqual(await keys({}), ['arrl-10/theirLocation'])
    assert.deepEqual(await keys({ call: 'W1AW' }, 'DL1ABC'), ['arrl-10/ourSerial', 'arrl-10/theirLocation'])

    const mexican = (await controls({ call: '6D5C' }))[0].input
    assert.equal(mexican.suggestedValue, 'JAL')
    const labrador = (await controls({ call: 'VO2AC', state: 'NL' }))[0].input
    assert.equal(labrador.suggestedValue, 'LB')
    // A lookup says NL for all of the province; a VO2 call is in Labrador.
    assert.deepEqual(labrador.preferredCodes, ['LB'])
    // The picker offers what a station of their country may send.
    const options = (input: Record<string, unknown>) => (input.options as { code: string }[]).map((o) => o.code)
    assert.equal(options(mexican).length, 32)
    assert.equal(options((await controls({ call: 'VE3ABC' }))[0].input).length, 14)
    assert.equal(options((await controls({ call: 'W1AW' }))[0].input).length, 51)
    assert.equal(options((await controls({}))[0].input).length, 97)
    const unknown = (await controls({ call: 'KL7ABC' }))[0].input
    assert.equal(unknown.suggestedValue, undefined)
    assert.deepEqual(unknown.preferredCodes, ['AK'])
  } finally {
    removeHistory()
  }
})

function hostWith(log: { op: string; ref: Record<string, JSONValue> }[]): HookContext {
  return {
    getHistoryForCall: async (_call: string, options: Record<string, unknown>) => log
      .filter((q) => options.operation === undefined || q.op === options.operation)
      .filter((q) => options.excludeOperation === undefined || q.op !== options.excludeOperation)
      .map((q) => ({ refs: [{ type: 'arrl-10', ...q.ref }] }) as Record<string, JSONValue>),
  } as unknown as HookContext
}

const thisWeekend = { uuid: 'this-weekend', refs: [{ type: 'arrl-10' }] }

test("what the station sent earlier this weekend beats the file, which beats an earlier running", async () => {
  loadHistory(parseHistory(FILE))
  try {
    const ctx = hostWith([{ op: 'this-weekend', ref: { theirLocation: 'KS' } }, { op: 'last-year', ref: { theirLocation: 'IA' } }])
    assert.equal(await suggestedLocation(ctx, thisWeekend, { their: { call: 'AA0A' } }), 'KS')
    const earlier = hostWith([{ op: 'last-year', ref: { theirLocation: 'IA' } }])
    assert.equal(await suggestedLocation(earlier, thisWeekend, { their: { call: 'AA0A' } }), 'MO')
    assert.equal(await suggestedLocation(earlier, thisWeekend, { their: { call: 'W1AW' } }), 'IA')
    assert.equal(await suggestedLocation(earlier, thisWeekend, { their: { call: 'W1AW', state: 'MO' } }), '')
    assert.equal(historyFor('AA0A/4'), '')
  } finally {
    removeHistory()
  }
})

test("a call lookup in an operation running the contest gives a US or Canadian location as the state", async () => {
  const contest = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({}) } })
  await contest.runHook('dataFile', 'onLoadRawData', parseHistory(FILE), { key: 'ham2k-arrl-10-history' })
  try {
    const running = fixtureOperation({ refs: [{ type: 'arrl-10' }] })
    const lookup = (call: string, operation = running) => contest.runHook('lookup', 'lookupCall', { callInfo: { call }, qso: {}, operation })
    assert.deepEqual(await lookup('aa0a'), [{ call: 'AA0A', source: 'Call History File', scope: 'general', state: 'MO', locationScope: 'qth' }])
    assert.deepEqual(await lookup('VO2AC'), [{ call: 'VO2AC', source: 'Call History File', scope: 'general', state: 'NL', locationScope: 'qth' }])
    // A Mexican state is no ADIF STATE.
    assert.deepEqual(await lookup('6D5C'), [])
    assert.deepEqual(await lookup('AA0A', fixtureOperation({ refs: [] })), [])
  } finally {
    removeHistory()
  }
})
