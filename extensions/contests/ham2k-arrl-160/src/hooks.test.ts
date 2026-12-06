// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The activity and ref hooks, the way the app calls them.

import { test } from "node:test"
import assert from "node:assert/strict"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"), { hostCalls: { getSettings: () => ({ operatorSection: 'eny' }) } })

type Suggestion = { name: string; label: string; shortLabel: string; relevance: number }
type Element = { type?: string; key?: string; value?: unknown; visibleWhen?: unknown }

test("the activity search offers the contest, dated and labelled as the operation will show it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 10, 20) })
  for (const term of ['arrl', '160', 'top band']) {
    const suggestions = (await contest.runHook("activity", "suggest", { searchTerm: term })) as Suggestion[]
    assert.equal(suggestions.length, 1, term)
  }
  const [suggestion] = (await contest.runHook("activity", "suggest", { searchTerm: "" })) as Suggestion[]
  assert.equal(suggestion.name.split(" • ")[1], "2026-12-04")
  // Saved as offered: a contest added here and never set up still knows which
  // side we are on, for the keyer as for the scorer.
  assert.equal((suggestion as unknown as { stationType: string }).stationType, 'wve')
  const decorated = (await contest.runHook("ref:arrl-160", "decorateRef", { ref: { type: "arrl-160", section: 'CT' } })) as Suggestion
  assert.equal(suggestion.label, decorated.label)
  assert.equal(suggestion.shortLabel, decorated.shortLabel)
  assert.equal(decorated.name, 'CT')

  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "sweepstakes" }), [])
  assert.deepEqual(await contest.runHook("activity", "suggest", { searchTerm: "", operation: fixtureOperation({ refs: [{ type: 'arrl-160' }] }) }), [])
})

test("setup asks which side we are on, seeded from our call, and our section only as a W/VE station", async () => {
  const form = async (stationCall: string) => {
    const [control] = (await contest.runHook("activity", "operationControls", { operation: fixtureOperation({ stationCall }) })) as { input: { form: { elements: Element[] } } }[]
    return control.input.form.elements
  }
  const wve = await form('N0DEV')
  assert.equal(wve.find((e) => e.key === 'stationType')?.value, 'wve')
  const section = wve.find((e) => e.key === 'section')!
  assert.equal(section.value, 'ENY')
  assert.deepEqual(section.visibleWhen, { field: 'stationType', equals: 'wve' })
  assert.equal((await form('DL1ABC')).find((e) => e.key === 'stationType')?.value, 'dx')
})

test("the section copied is projected into the exchange, the state and the ARRL section", async () => {
  const operation = fixtureOperation({ refs: [{ type: 'arrl-160' }] })
  const save = (qso: Record<string, unknown>) => contest.runHook("activity", "processQsoBeforeSave", { operation, qso })

  assert.deepEqual(await save({ their: { call: 'W1AW', guess: { state: 'CT' } }, refs: [{ type: 'arrl-160', theirSection: 'emA' }] }), {
    their: { exchange: 'EMA', state: 'MA', arrlSection: 'EMA' },
  })
  // A section that is none is still what was copied, and claims no state.
  assert.deepEqual(await save({ their: { call: 'W1AW' }, refs: [{ type: 'arrl-160', theirSection: 'xx' }] }), {
    their: { exchange: 'XX', arrlSection: '' },
  })
  // Cleared on an edit, cleared in the row.
  assert.deepEqual(await save({ their: { call: 'W1AW', exchange: 'CT', arrlSection: 'CT' }, refs: [{ type: 'arrl-160', theirSection: '' }] }), {
    their: { exchange: '', arrlSection: '' },
  })
  // A section left over from before the call was corrected to a DX one is
  // not that station's, and claims nothing.
  assert.deepEqual(await save({ their: { call: 'DL1ABC', arrlSection: 'CT' }, refs: [{ type: 'arrl-160', theirSection: 'CT' }] }), {
    their: { exchange: '', arrlSection: '' },
  })
  assert.deepEqual(await save({ their: { call: 'DL1ABC/MM' }, refs: [{ type: 'arrl-160', theirRegion: '1' }] }), { their: { exchange: '1' } })
  // Nothing copied, or a DX contact: nothing to project.
  assert.equal(await save({ their: { call: 'DL1ABC' }, refs: [] }), null)
  assert.equal(await contest.runHook("activity", "processQsoBeforeSave", { operation: fixtureOperation(), qso: { refs: [{ type: 'arrl-160', theirSection: 'CT' }] } }), null)
})

test("the operation's title carries what we send", async () => {
  const title = (ref: Record<string, unknown>, stationCall = 'N0DEV') =>
    contest.runHook("ref:arrl-160", "suggestOperationTitle", { ref: { type: 'arrl-160', ...ref }, operation: fixtureOperation({ stationCall }) })
  assert.deepEqual(await title({ section: 'ct' }), { for: 'ARRL 160', subtitle: 'CT' })
  assert.deepEqual(await title({ section: 'CT', stationType: 'dx' }), { for: 'ARRL 160', subtitle: undefined })
})
