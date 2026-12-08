// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"
import { renderTemplate, templateContext } from "@ham2k/extension-sdk"
import type { JSONValue, KeyerSet } from "@ham2k/extension-sdk"

import { fixtureOperation, loadExtension } from "./sdkGapTesting.ts"

const contest = await loadExtension(() => import("./index.ts"))
const sets = (await contest.runHook("keyerSets", "getSets")) as KeyerSet[]
const [set] = sets
assert.ok(set?.kind === "cw")
const { messages, labels = [] } = set

type OperationStyle = "run" | "normal" | undefined
type Data = Record<string, JSONValue>

function renderSet(opStyle: OperationStyle, {
  refs = [{ type: "arrl-160", stationType: "wve", section: " ct " }],
  stationCall = "n0dev, N1DEV",
  qso = { their: { call: "DL1ABC" } },
  next,
}: { refs?: Data[]; stationCall?: string; qso?: Data; next?: Data } = {}) {
  const operation = fixtureOperation({ stationCall, refs })
  const args = { operation, qso, next }
  return {
    messages: messages.map((template, index) =>
      renderTemplate(template, templateContext({ ...args, keyer: { messages, opStyle, current: index + 1 } })),
    ),
    labels: labels.map((label) =>
      renderTemplate(label, templateContext({ ...args, keyer: { messages, opStyle } })),
    ),
  }
}

test("the offered CW set fits Enter Sends Messages in Run and S&P", () => {
  assert.equal(sets.length, 1)
  assert.equal(set.id, "arrl-160-cw")
  assert.equal(set.name, "ARRL 160 CW")
  const run = renderSet("run")
  const sp = renderSet("normal")
  assert.deepEqual(run.messages, ["CQ TEST N0DEV", "5NN CT", "TU N0DEV TEST", "N0DEV", "DL1ABC", "DL1ABC 5NN CT", "SEC?", "AGN?"])
  assert.deepEqual(sp.messages, ["CQ TEST N0DEV", "5NN CT", "TU", "N0DEV", "DL1ABC", "5NN CT", "SEC?", "AGN?"])
  assert.equal(run.labels[1], "5NN CT")
  assert.equal(run.labels[2], "TU / next")
  assert.equal(sp.labels[2], "TU")
  assert.equal(run.labels[5], "Answer")
  assert.equal(sp.labels[5], "Repeat exch")
  assert.ok([1, 2, 5].every((index) => labels[index].includes("{{")), "HaLo renders only labels with an output expression")
  assert.deepEqual(renderSet(undefined), sp, "the set uses S&P messages when style tracking is off")
})

test("a DX entrant sends only the report, including after switching from W/VE", () => {
  const refs = [{ type: "arrl-160", stationType: "dx", section: "CT" }]
  const run = renderSet("run", { refs, stationCall: "DL1ABC", qso: { their: { call: "W1AW" } } })
  assert.equal(run.messages[1], "5NN")
  assert.equal(run.messages[5], "W1AW 5NN")
  assert.equal(run.labels[1], "5NN")
})

test("our section goes out as the log writes it, and a setup with no station type is W/VE once it has one", () => {
  assert.equal(renderSet("run", { refs: [{ type: "arrl-160", stationType: "wve", section: "e ny" }] }).messages[1], "5NN ENY")
  assert.equal(renderSet("run", { refs: [{ type: "arrl-160", section: "CT" }] }).messages[1], "5NN CT")
})

test("running, the thanks hands over to a stacked caller or asks a partial back", () => {
  assert.equal(renderSet("run", { next: { their: { call: "KI2D" } } }).messages[2], "TU KI2D 5NN CT")
  assert.equal(renderSet("run", { next: { callField: { call: "KI2", fullCall: "", partial: "KI2" } } }).messages[2], "TU KI2?")
  assert.equal(renderSet("run", { next: { callField: { call: "", fullCall: "", partial: "" } } }).messages[2], "TU N0DEV TEST")
  assert.equal(renderSet("normal", { next: { their: { call: "KI2D" } } }).messages[2], "TU")
})

test("the labels are in the operator's language", async () => {
  const [spanish] = (await contest.runHook("keyerSets", "getSets", {}, { ctx: { locale: "es" } })) as KeyerSet[]
  const context = (opStyle: OperationStyle) =>
    templateContext({ operation: fixtureOperation({ refs: [] }), qso: {}, keyer: { messages: (spanish as { messages: string[] }).messages, opStyle } })
  const labels = spanish.labels ?? []
  assert.equal(renderTemplate(labels[1], context("run")), "Configurar intercambio")
  assert.equal(renderTemplate(labels[2], context("run")), "TU / siguiente")
  assert.equal(renderTemplate(labels[5], context("normal")), "Repetir interc.")
  assert.equal(labels[6], "¿Sección?")
  assert.deepEqual((spanish as { messages: string[] }).messages, messages, "the messages are what is keyed, never translated")
})

test("the exchange waits for the ARRL 160 setup and a W/VE section", () => {
  for (const refs of [
    [],
    [{ type: "n1rwj-arrl-160", stationType: "wve", section: "CT" }],
    [{ type: "arrl-160" }],
    [{ type: "arrl-160", stationType: "wve", section: " " }],
  ]) {
    for (const style of ["run", "normal"] as const) {
      const rendered = renderSet(style, { refs })
      assert.equal(rendered.messages[1], "")
      assert.equal(rendered.messages[5], "")
      assert.equal(rendered.labels[1], "Set exchange")
    }
  }
})

test("the preset uses the draft's station, report, and partial call", () => {
  const qso = { our: { call: "n1dev/p", sent: "579" }, their: { call: "DL1ABC" } }
  const run = renderSet("run", { qso })
  assert.equal(run.messages[0], "CQ TEST N1DEV/P")
  assert.equal(run.messages[1], "57N CT")
  assert.equal(run.messages[2], "TU N1DEV/P TEST")
  assert.equal(run.messages[3], "N1DEV/P")
  assert.equal(run.messages[5], "DL1ABC 57N CT")
  for (const call of ["DL1", "DL1?"]) {
    const partial = renderSet("run", { qso: { callField: { call, fullCall: "", partial: call } } })
    assert.equal(partial.messages[4], "DL1?")
    assert.equal(partial.messages[5], "DL1?")
  }
  assert.equal(renderSet("run", { qso: {} }).messages[5], "")
  assert.equal(renderSet("run", { stationCall: "" }).messages[0], "")
})
