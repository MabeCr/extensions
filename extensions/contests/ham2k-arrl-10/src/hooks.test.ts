// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The activity and ref hooks, the way the app calls them.

import { test } from "node:test"
import assert from "node:assert/strict"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({ operatorSection: 'eny' }) } })

type Suggestion = { name: string; label: string; shortLabel: string }
type Element = { key?: string; value?: unknown; visibleWhen?: unknown }

test("the activity search offers the contest, dated and labelled as the operation will show it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 3) })
  for (const term of ['arrl', '10 meter', 'ten']) {
    assert.equal(((await contest.runHook("activity", "suggest", { searchTerm: term })) as Suggestion[]).length, 1, term)
  }
  const [suggestion] = (await contest.runHook("activity", "suggest", { searchTerm: "" })) as Suggestion[]
  assert.equal(suggestion.name.split(" • ")[1], "2026-12-12")
  const decorated = (await contest.runHook("ref:arrl-10", "decorateRef", { ref: { type: "arrl-10", location: 'ct' } })) as Suggestion
  assert.equal(suggestion.label, decorated.label)
  assert.equal(decorated.name, 'CT')
  assert.equal(((await contest.runHook("ref:arrl-10", "decorateRef", { ref: { type: "arrl-10", stationType: 'dx' } })) as Suggestion).name, 'Serial #')
  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "sweepstakes" }), [])
})

test("setup is seeded from our call and profile: the side we're on, the state our section is in, the section", async () => {
  const form = async (stationCall: string) => {
    const [control] = (await contest.runHook("activity", "operationControls", { operation: fixtureOperation({ stationCall }) })) as { input: { form: { elements: Element[] } } }[]
    return Object.fromEntries(control.input.form.elements.filter((e) => e.key).map((e) => [e.key, e]))
  }
  const wve = await form('N0DEV')
  assert.equal(wve.stationType.value, 'wve')
  assert.equal(wve.location.value, 'NY')
  assert.equal(wve.section.value, 'ENY')
  assert.equal(wve.modeCategory.value, 'MIXED')
  assert.deepEqual(wve.region.visibleWhen, { field: 'stationType', equals: 'mm' })
  assert.equal((await form('XE1ABC')).stationType.value, 'wve')
  // NL is the section of all of Newfoundland and Labrador; a VO2 sends LB.
  const labrador = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({ operatorSection: 'NL' }) } })
  const [control] = (await labrador.runHook("activity", "operationControls", { operation: fixtureOperation({ stationCall: 'VO2AC' }) })) as { input: { form: { elements: Element[] } } }[]
  assert.equal(control.input.form.elements.find((e) => e.key === 'location')?.value, 'LB')
  assert.equal((await form('DL1ABC')).stationType.value, 'dx')
  assert.equal((await form('DL1ABC/MM')).stationType.value, 'mm')
})

test("what they sent is projected into the exchange, and a US or Canadian location into the state", async () => {
  const operation = fixtureOperation({ refs: [{ type: 'arrl-10' }] })
  const save = (qso: Record<string, unknown>) => contest.runHook("activity", "processQsoBeforeSave", { operation, qso })
  assert.deepEqual(await save({ their: { call: 'W1AW' }, refs: [{ type: 'arrl-10', theirLocation: 'ct' }] }), { their: { exchange: 'CT', state: 'CT' } })
  assert.deepEqual(await save({ their: { call: 'VO2AC' }, refs: [{ type: 'arrl-10', theirLocation: 'LB' }] }), { their: { exchange: 'LB', state: 'NL' } })
  assert.deepEqual(await save({ their: { call: 'XE1ABC' }, refs: [{ type: 'arrl-10', theirLocation: 'JAL' }] }), { their: { exchange: 'JAL' } })
  // A US state from Mexico is not one, and claims no state.
  assert.deepEqual(await save({ their: { call: 'XE1ABC' }, refs: [{ type: 'arrl-10', theirLocation: 'TX' }] }), { their: { exchange: 'TX' } })
  assert.deepEqual(await save({ their: { call: 'DL1ABC' }, refs: [{ type: 'arrl-10', theirSerial: '0042' }] }), { their: { exchange: '42' } })
  assert.deepEqual(await save({ their: { call: 'G3ABC/MM' }, refs: [{ type: 'arrl-10', theirRegion: '1' }] }), { their: { exchange: '1' } })
  assert.deepEqual(await save({ their: { call: 'W1AW', exchange: 'CT' }, refs: [{ type: 'arrl-10', theirLocation: '' }] }), { their: { exchange: '' } })
  assert.equal(await save({ their: { call: 'W1AW' }, refs: [] }), null)
})

test("the operation's title carries what we send, and no serial", async () => {
  const title = (ref: Record<string, unknown>, stationCall = 'N0DEV') =>
    contest.runHook("ref:arrl-10", "suggestOperationTitle", { ref: { type: 'arrl-10', ...ref }, operation: fixtureOperation({ stationCall }) })
  assert.deepEqual(await title({ location: 'ct' }), { for: 'ARRL 10', subtitle: 'CT' })
  assert.deepEqual(await title({ stationType: 'dx' }), { for: 'ARRL 10', subtitle: undefined })
  assert.deepEqual(await title({ stationType: 'mm', region: '2' }), { for: 'ARRL 10', subtitle: '2' })
})
