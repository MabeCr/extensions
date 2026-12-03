// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// N1MM's ARRL 160 call history, read as the file is published and offered
// while logging.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { HookContext, JSONValue } from "@ham2k/extension-sdk"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"
import { historyFor, loadHistory, parseHistory, removeHistory, suggestedSection } from "./history.ts"

/// The head of ARRL160-2026-001-2.txt as published, plus rows for the cases
/// the full file has a handful of.
const FILE = [
  '!!Order!!,Call,Exch1,',
  '# ARRL160',
  '# LastEdit,2026-12-01',
  '# MAR are now NB + NS, NT is TER and GTA is GH',
  '4U1WB,MDC,',
  'AA0A,MO,',
  'AA1WA,EMA,',
  'VY1AAA,TER,',
  'W1XYZ,XX,',
  '',
].join('\r\n')

test("each call's section, by the column the Order line names", () => {
  const index = parseHistory(FILE)
  assert.deepEqual(index, { '4U1WB': 'MDC', AA0A: 'MO', AA1WA: 'EMA', VY1AAA: 'TER' })
  assert.deepEqual(parseHistory('!!Order!!;Sect;Call\nil;w9jj'), { W9JJ: 'IL' })
})

test("a call is found as listed, and a portable one not under its home section", () => {
  loadHistory(parseHistory(FILE))
  try {
    assert.equal(historyFor('aa0a'), 'MO')
    assert.equal(historyFor('AA0A/4'), '')
    assert.equal(historyFor('N0NE'), '')
  } finally {
    removeHistory()
  }
  assert.equal(historyFor('AA0A'), '')
})

type Control = { key: string; input: Record<string, unknown> }

test("logging offers the section the station sent before, and no field for a DX station a W/VE station works", async () => {
  const contest = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({}) } })
  await contest.runHook('dataFile', 'onLoadRawData', parseHistory(FILE), { key: 'ham2k-arrl-160-history' })
  try {
    const controls = async (their: Record<string, string>, stationCall = 'N0DEV') =>
      (await contest.runHook('activity', 'loggingControls', {
        operation: fixtureOperation({ stationCall, refs: [{ type: 'arrl-160', section: 'CT' }] }),
        qso: { their },
      })) as Control[]

    const known = (await controls({ call: 'AA1WA', state: 'CT' }))[0].input
    assert.equal(known.suggestedValue, 'EMA')
    assert.deepEqual(known.preferredCodes, ['EMA', 'CT'])

    const unknown = (await controls({ call: 'W1AW', state: 'CT' }))[0].input
    assert.equal(unknown.suggestedValue, undefined)
    assert.deepEqual(unknown.preferredCodes, ['CT'])

    assert.deepEqual(await controls({ call: 'DL1ABC' }), [])
    // A mobile sends its ITU region instead, wherever its call is from.
    assert.deepEqual((await controls({ call: 'W1AW/MM' })).map((c) => c.key), ['arrl-160/theirRegion'])
    // A DX entrant copies a section from everyone it may work.
    assert.equal((await controls({ call: 'AA0A' }, 'DL1ABC'))[0].input.suggestedValue, 'MO')
    // And with no call yet there is a section to copy.
    assert.equal((await controls({}))[0].key, 'arrl-160/theirSection')
  } finally {
    removeHistory()
  }
})

/// A host whose log holds [log] for every call, newest first, split by
/// operation the way the app's filters split it.
function hostWith(log: { op: string; ref: Record<string, JSONValue> }[]): HookContext {
  return {
    getHistoryForCall: async (_call: string, options: Record<string, unknown>) => log
      .filter((q) => options.operation === undefined || q.op === options.operation)
      .filter((q) => options.excludeOperation === undefined || q.op !== options.excludeOperation)
      .map((q) => ({ refs: [{ type: 'arrl-160', ...q.ref }] }) as Record<string, JSONValue>),
  } as unknown as HookContext
}

const thisWeekend = { uuid: 'this-weekend', refs: [{ type: 'arrl-160' }] }

test("what the station sent earlier this weekend beats the file, which beats an earlier running", async () => {
  loadHistory(parseHistory(FILE))
  try {
    const ctx = hostWith([{ op: 'this-weekend', ref: { theirSection: 'KS' } }, { op: 'last-year', ref: { theirSection: 'IA' } }])
    assert.equal(await suggestedSection(ctx, thisWeekend, { their: { call: 'AA0A' } }), 'KS')
    const earlier = hostWith([{ op: 'last-year', ref: { theirSection: 'IA' } }])
    assert.equal(await suggestedSection(earlier, thisWeekend, { their: { call: 'AA0A' } }), 'MO')
    assert.equal(await suggestedSection(earlier, thisWeekend, { their: { call: 'W1AW' } }), 'IA')
    // Moved to Missouri since: last year's section gives way.
    assert.equal(await suggestedSection(earlier, thisWeekend, { their: { call: 'W1AW', state: 'MO' } }), '')
  } finally {
    removeHistory()
  }
})

test("a call lookup in an operation running the contest gives the section on file, and its state where it names one", async () => {
  const contest = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({}) } })
  await contest.runHook('dataFile', 'onLoadRawData', parseHistory(FILE), { key: 'ham2k-arrl-160-history' })
  try {
    const running = fixtureOperation({ refs: [{ type: 'arrl-160' }] })
    const lookup = (call: string, operation = running) => contest.runHook('lookup', 'lookupCall', { callInfo: { call }, qso: {}, operation })
    assert.deepEqual(await lookup('aa1wa'), [
      { call: 'AA1WA', source: 'Call History File', scope: 'general', arrlSection: 'EMA', state: 'MA', locationScope: 'qth' },
    ])
    assert.deepEqual(await lookup('VY1AAA'), [{ call: 'VY1AAA', source: 'Call History File', scope: 'general', arrlSection: 'TER' }])
    assert.deepEqual(await lookup('W1AW'), [])
    assert.deepEqual(await lookup('AA0A', fixtureOperation({ refs: [{ type: 'pota', ref: 'US-0001' }] })), [])
  } finally {
    removeHistory()
  }
})
