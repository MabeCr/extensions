// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// POTA's activation ADIF export, through its `export` hook. The file is
// written by the core ADIF exporter; what POTA decides is what it asks for.
// POTA's uploader reads MY_POTA_REF/POTA_REF as lists, so an n-fer is ONE file
// whose records name every park, and a park-to-park contact is ONE record —
// a file per park, or a record per hunted park, submits the same contact
// twice. A state-park sponsor's file that includes POTA's fields is the
// opposite: it counts a record per hunted park. The other traps:
// an export type that exists only once a log does leaves the per-type export
// settings with nothing to list; a delegation that names no main handler, or
// the app's own `satellites` key rather than the catalog's, writes a park
// worked through a bird without the PROP_MODE/SAT_NAME POTA's uploader reads —
// an unmatched key contributes nothing, silently; and a delegation whose
// failure is swallowed hands the operator a file that is missing fields.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { HookContext } from "@ham2k/extension-sdk"

import { loadExtension } from "./sdkGapTesting.ts"

/// POTA's settings-panel switch for old-style references, which an app older
/// than extension API 33 shows in place of the export choice.
let panelOldStyle = false
let settingsFail = false
const saved: Record<string, unknown>[] = []

const pota = await loadExtension(() => import("./index.ts"), {
  hostCalls: {
    getSettings: () => {
      if (settingsFail) throw new Error("host call refused")
      return { extensions: { "extension_ham2k-pota": { oldStyleRefs: panelOldStyle } } }
    },
    setSettings: (params) => {
      saved.push(params)
      return null
    },
  },
})

/// An app at extension API 33, which shows the export choice and tells the
/// listing about it. `apiVersion` is newer than the SDK these tests build with.
const api33 = { apiVersion: 33 } as unknown as Partial<HookContext>

interface Delegation {
  category: string
  method: string
  args: Record<string, unknown>
  key?: string
}

let delegated: Delegation[] = []
let answer: unknown[] = []

// The kernel stand-in's fan-out, recording what the SDK's `adifForExport`
// hands the core `adif` extension.
const kernel = (globalThis as unknown as { __polo: Record<string, unknown> }).__polo
kernel.invokeLocal = async (category: string, method: string, args: Record<string, unknown>, _online: unknown, key?: string) => {
  delegated.push({ category, method, args, key })
  return answer
}

const operation = {
  uuid: "op",
  stationCall: "N0DEV",
  refs: [
    { type: "potaActivation", ref: "US-0001" },
    { type: "potaActivation", ref: "US-0002", name: "Second Park" },
    { type: "llotaActivation", ref: "LLUS-0787" },
  ],
}
const qsos = [
  {
    uuid: "q0",
    our: { call: "N0DEV", sent: "59" },
    their: { call: "W0ABC", sent: "59" },
    band: "20m",
    mode: "SSB",
    startAtMillis: Date.UTC(2026, 6, 1, 12),
    refs: [{ type: "satellite", ref: "SO-50" }],
  },
]

const generate = () =>
  pota.runHook(
    "export",
    "generateExport",
    { operation, qsos, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif", includePrivateData: false },
    { key: "ham2k-pota" },
  )

test("registers its shared activity type without needing a log", async () => {
  // Asked with no operation and no QSOs, the way the export settings list
  // every type before any operation exists. `reference` is what gives the
  // type the `log.ref` / `log.refName` template sample.
  const types = (await pota.runHook("export", "getExportTypes", {}, { key: "ham2k-pota" })) as Record<string, unknown>[]
  assert.equal(types.length, 1)
  assert.equal(types[0].exportType, "potaActivation-adif")
  assert.equal(types[0].activationType, "potaActivation")
  assert.equal(types[0].templateCategory, "reference")
})

test("a POTA file is POTA's, and asks for the satellite fields by their catalog key", async () => {
  delegated = []
  answer = [{ ok: true, value: { content: "<CALL:5>W0ABC <EOR>" } }]
  const result = (await generate()) as { content: string }
  assert.equal(result.content, "<CALL:5>W0ABC <EOR>")

  assert.equal(delegated.length, 1)
  const [call] = delegated
  assert.equal(call.category, "export")
  assert.equal(call.key, "adif")
  // Without a main handler the core asks every hook, and the LLOTA lake on the
  // same operation lands in POTA's file.
  assert.equal(call.args.mainHandler, "ham2k-pota")
  assert.deepEqual(call.args.includeFieldsFrom, ["ham2k-satellites"])
  // The satellite ref rides to the exporter on the QSO it was logged on.
  assert.deepEqual((call.args.qsos as typeof qsos)[0].refs, [{ type: "satellite", ref: "SO-50" }])
  assert.equal(call.args.includePrivateData, false)
})

const options = (op: Record<string, unknown>) =>
  pota.runHook("export", "suggestExportOptions", { operation: op, qsos }, { key: "ham2k-pota" }) as Promise<Record<string, unknown>[]>

test("an n-fer is one file, named for every park, that says it is the only upload", async () => {
  const [option, ...more] = await options(operation)
  assert.equal(more.length, 0, "a second option is a second upload of the same contacts")
  assert.equal(option.exportType, "potaActivation-adif", "the per-type export settings stay where operators set them")
  assert.equal(option.label, "ADIF for POTA US-0001, US-0002")
  assert.match(option.filename as string, /N0DEV at US-0001,US-0002\.adi$/)
  // Every park's contacts, not one park's slice.
  assert.equal(option.refType, "potaActivation")
  assert.equal(option.ref, undefined)
  assert.equal((option.templateData as Record<string, unknown>).ref, "US-0001,US-0002", "one park here narrows the file to that park's contacts")
  assert.match(option.instructions as string, /single file for multiple parks/)
  assert.match(option.instructions as string, /\[pota\.app\]\(https:\/\/pota\.app\//)
})

test("a single park's file still points at the uploader", async () => {
  const [option] = await options({ ...operation, refs: [{ type: "potaActivation", ref: "US-0001" }] })
  assert.match(option.filename as string, /N0DEV at US-0001\.adi$/)
  assert.doesNotMatch(option.instructions as string, /parks/)
  assert.match(option.instructions as string, /pota\.app/)
})

test("no activation, no POTA file", async () => {
  // A log that only hunts parks owes POTA nothing: hunters are credited from
  // the activators' logs.
  assert.deepEqual(await options({ ...operation, refs: [] }), [])
})

test("POTA offers no hunter log", async () => {
  // Offered in the Chasing view, a hunter log reads as a file to upload, and
  // POTA takes none.
  assert.deepEqual(
    pota.hooks.filter((h) => h.category === "export").map((h) => h.key),
    ["ham2k-pota"],
  )
})

test("the file claims every park, and each contact keeps its own segment", async () => {
  delegated = []
  answer = [{ ok: true, value: { content: "x" } }]
  const segments = [{ fromMillis: 0, operation: { ...operation, refs: [{ type: "potaActivation", ref: "US-0001" }] } }]
  await pota.runHook(
    "export",
    "generateExport",
    { operation, qsos, segments, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif" },
    { key: "ham2k-pota" },
  )
  // Narrowing the operation to one park writes a file whose MY_POTA_REF drops
  // the others; narrowing the segments makes a park moved to at a break claim
  // the contacts made before it.
  const refs = (delegated[0].args.operation as typeof operation).refs.filter((r) => r.type === "potaActivation").map((r) => r.ref)
  assert.deepEqual(refs, ["US-0001", "US-0002"])
  assert.deepEqual(delegated[0].args.segments, segments)
})

test("refuses the plain ADIF it delegates to", async () => {
  // Answering for the "adif" type makes the delegation recurse into itself.
  delegated = []
  await assert.rejects(
    pota.runHook("export", "generateExport", { operation, qsos, exportType: "adif", exportKey: "ham2k-pota-adif" }, { key: "ham2k-pota" }),
    /unknown export/,
  )
  assert.equal(delegated.length, 0)
})

test("refuses a per-park option listed by an older POTA", async () => {
  // A panel opened before the update still holds a key naming one park; a file
  // written for it would claim every park under that park's name.
  delegated = []
  await assert.rejects(
    pota.runHook("export", "generateExport", { operation, qsos, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif:US-0001" }, { key: "ham2k-pota" }),
    /out of date/,
  )
  assert.equal(delegated.length, 0)
})

const severalParks = { refs: [{ type: "pota", ref: "US-0003" }, { type: "pota", ref: "US-0004" }] }

test("a contact with a station at several parks is one record listing them all", async () => {
  // A record per hunted park submits the same contact once per park.
  assert.deepEqual(await pota.runHook("adifFields", "fieldCombinationsForOneQSO", { qso: severalParks, operation, mainHandler: true }), [])
  const fields = (await pota.runHook("adifFields", "fieldsForOneQSO", {
    qso: { refs: [{ type: "pota", ref: "US-0003" }, { type: "pota", ref: "US-0004" }] },
    operation,
  })) as { name: string; value: string }[]
  const value = (name: string) => fields.find((f) => f.name === name)?.value
  assert.equal(value("POTA_REF"), "US-0003,US-0004")
  assert.equal(value("MY_POTA_REF"), "US-0001,US-0002")
})

test("a state-park file that includes POTA's fields has a record per hunted park", async () => {
  // Georgia's sponsor: "n-fer contacts must be listed separately with
  // <SIG_INFO> for each park"; Texas and Florida score a record per park too.
  // One joined record leaves every park after the first out of their count.
  type Field = { name: string; value: string }
  const sets = (await pota.runHook("adifFields", "fieldCombinationsForOneQSO", { qso: severalParks, operation, mainHandler: false })) as Field[][]
  const value = (set: Field[], name: string) => set.find((f) => f.name === name)?.value
  assert.deepEqual(sets.map((set) => value(set, "SIG_INFO")), ["US-0003", "US-0004"])
  assert.deepEqual(sets.map((set) => value(set, "POTA_REF")), ["US-0003", "US-0004"])
  for (const set of sets) assert.equal(value(set, "MY_POTA_REF"), "US-0001,US-0002")
})

test("a delegation that fails fails POTA's export, naming what failed", async () => {
  // The export panel shows this message and nothing else says which extension
  // broke the file.
  answer = [{ ok: false, error: "ham2k-satellites: adifFields failed" }]
  await assert.rejects(generate(), /ham2k-satellites/)
})

const sigFieldNames = ["SIG", "SIG_INFO", "MY_SIG", "MY_SIG_INFO"]
const fieldsFor = async (args: Record<string, unknown>) => {
  const fields = (await pota.runHook("adifFields", "fieldsForOneQSO", {
    qso: { refs: [{ type: "pota", ref: "US-0003" }, { type: "pota", ref: "US-0004" }] },
    operation,
    ...args,
  })) as { name: string; value: string }[]
  return fields.map((f) => f.name)
}

test("POTA's own files name the parks in POTA_REF alone unless the operator picks both", async () => {
  // The default, which an app showing the choice sends when it is untouched.
  assert.deepEqual(await fieldsFor({ mainHandler: true, exportSettings: { choices: { sigFields: "potaRef" } } }), ["POTA_REF", "MY_POTA_REF"])
  const both = await fieldsFor({ mainHandler: true, exportSettings: { choices: { sigFields: "both" } } })
  for (const name of [...sigFieldNames, "POTA_REF", "MY_POTA_REF"]) assert.ok(both.includes(name), name)
})

test("an app too old to show the choice keeps SIG_INFO in POTA's own files", async () => {
  // It sends no pick, the default included, and its operator has no setting
  // to get SIG_INFO back with.
  for (const args of [{ mainHandler: true }, { mainHandler: true, exportSettings: {} }]) {
    const names = await fieldsFor(args)
    for (const name of sigFieldNames) assert.ok(names.includes(name), name)
  }
})

test("files that are not POTA's own keep SIG_INFO whatever POTA's pick", async () => {
  // The full export is the operator's own record; a state-park sponsor reads
  // SIG_INFO out of the contest file that includes POTA's fields.
  for (const args of [{}, { mainHandler: false, exportSettings: { choices: { sigFields: "potaRef" } } }]) {
    const names = await fieldsFor(args)
    for (const name of sigFieldNames) assert.ok(names.includes(name), name)
  }
})

test("the POTA file offers the park-fields choice, defaulting to POTA_REF only", async () => {
  const types = (await pota.runHook("export", "getExportTypes", {}, { key: "ham2k-pota" })) as Record<string, unknown>[]
  for (const definition of types) {
    const [choice] = definition.choices as { key: string; default: string; options: { value: string }[] }[]
    assert.equal(choice.key, "sigFields", String(definition.exportType))
    assert.equal(choice.default, "potaRef")
    assert.deepEqual(choice.options.map((o) => o.value), ["potaRef", "both"])
  }
  assert.deepEqual(types.map((d) => d.exportType), ["potaActivation-adif"])
})

// Old-style references, for logging software and uploads that take one park
// per record: the way POTA's uploader read files before it took lists.
const oldStyle = { choices: { refs: "oldStyle" } }
const oldStyleOptions = (op: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  pota.runHook(
    "export",
    "suggestExportOptions",
    { operation: op, qsos, exportSettingsByType: { "potaActivation-adif": oldStyle }, ...more },
    { key: "ham2k-pota", ctx: api33 },
  ) as Promise<Record<string, unknown>[]>

test("the POTA file offers old-style references, defaulting to lists", async () => {
  const types = (await pota.runHook("export", "getExportTypes", {}, { key: "ham2k-pota", ctx: api33 })) as Record<string, unknown>[]
  const choice = (types[0].choices as { key: string; default: string; options: { value: string }[] }[]).find((c) => c.key === "refs")!
  assert.equal(choice.default, "lists")
  assert.deepEqual(choice.options.map((o) => o.value), ["lists", "oldStyle"])
})

test("old-style references are a file per park, each claiming that park alone", async () => {
  const listed = await oldStyleOptions(operation)
  assert.deepEqual(listed.map((o) => o.ref), ["US-0001", "US-0002"])
  assert.deepEqual(listed.map((o) => o.exportKey), ["ham2k-pota-adif:US-0001", "ham2k-pota-adif:US-0002"])
  // Still POTA's type, so its settings, the pick included, reach every file.
  for (const option of listed) assert.equal(option.exportType, "potaActivation-adif")
  assert.match(listed[1].filename as string, /N0DEV at US-0002\.adi$/)
  // One file per upload, not the single file for every park.
  for (const option of listed) assert.doesNotMatch(option.instructions as string, /single file/)
})

test("old-style references offer no file for a park with no contacts", async () => {
  // An empty log would be uploaded for a park that was never activated.
  const onlyFirst = { ...operation, refs: operation.refs.filter((r) => r.ref !== "US-0002") }
  const segments = [{ fromMillis: 0, operation: onlyFirst }, { fromMillis: Date.UTC(2026, 6, 1, 13), operation }]
  assert.deepEqual((await oldStyleOptions(operation, { segments })).map((o) => o.ref), ["US-0001"])
})

test("an operator who turned the settings switch on keeps old style once the app reaches API 33", async () => {
  // The app saves only a pick, and reads an unpicked choice as its default.
  const refsDefault = async () => {
    const types = (await pota.runHook("export", "getExportTypes", {}, { key: "ham2k-pota", ctx: api33 })) as Record<string, unknown>[]
    return (types[0].choices as { key: string; default: string }[]).find((c) => c.key === "refs")!.default
  }
  assert.equal(await refsDefault(), "lists")
  panelOldStyle = true
  try {
    assert.equal(await refsDefault(), "oldStyle")
  } finally {
    panelOldStyle = false
  }
})

test("the export choice, not the settings switch, decides on an app at API 33", async () => {
  panelOldStyle = true
  try {
    const listed = (await pota.runHook("export", "suggestExportOptions", { operation, qsos, exportSettingsByType: { "potaActivation-adif": { choices: { refs: "lists" } } } }, {
      key: "ham2k-pota",
      ctx: api33,
    })) as Record<string, unknown>[]
    assert.deepEqual(listed.map((o) => o.exportKey), ["ham2k-pota-adif"])
  } finally {
    panelOldStyle = false
  }
})

test("a park's old-style file claims that park alone, in every segment", async () => {
  delegated = []
  answer = [{ ok: true, value: { content: "x" } }]
  const segments = [{ fromMillis: 0, operation }]
  const result = (await pota.runHook(
    "export",
    "generateExport",
    { operation, qsos, segments, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif:US-0002", exportSettings: oldStyle },
    { key: "ham2k-pota", ctx: api33 },
  )) as { filename: string }
  const parks = (op: unknown) => (op as typeof operation).refs.filter((r) => r.type === "potaActivation").map((r) => r.ref)
  const segmentOperation = (delegated[0].args.segments as { operation: Record<string, unknown> }[])[0].operation
  assert.deepEqual(parks(delegated[0].args.operation), ["US-0002"])
  assert.deepEqual(parks(segmentOperation), ["US-0002"])
  // The mark that has POTA's adifFields hook write a record per hunted park,
  // on whichever operation the writer hands it for a contact.
  assert.equal((delegated[0].args.operation as Record<string, unknown>).potaOldStyleRefs, true)
  assert.equal(segmentOperation.potaOldStyleRefs, true)
  assert.equal(delegated[0].args.mainHandler, "ham2k-pota")
  assert.deepEqual(delegated[0].args.includeFieldsFrom, ["ham2k-satellites"])
  assert.match(result.filename, /N0DEV at US-0002\.adi$/)
})

test("old-style references are a record per hunted park in POTA's own file", async () => {
  // A record listing two parks would be read as a contact with the first alone.
  type Field = { name: string; value: string }
  const value = (set: Field[], name: string) => set.find((f) => f.name === name)?.value
  // A park's old-style file marks the operation it hands the writer; an app
  // older than extension API 25 passes this hook no export settings.
  const onePark = { ...operation, refs: [{ type: "potaActivation", ref: "US-0001" }], potaOldStyleRefs: true }
  const sets = (await pota.runHook("adifFields", "fieldCombinationsForOneQSO", {
    qso: severalParks,
    operation: onePark,
    mainHandler: true,
    exportSettings: { choices: { refs: "oldStyle", sigFields: "both" } },
  })) as Field[][]
  assert.deepEqual(sets.map((set) => value(set, "POTA_REF")), ["US-0003", "US-0004"])
  assert.deepEqual(sets.map((set) => value(set, "SIG_INFO")), ["US-0003", "US-0004"])
  for (const set of sets) assert.equal(value(set, "MY_POTA_REF"), "US-0001")

  // The park-fields pick still holds: POTA_REF alone.
  const plain = (await pota.runHook("adifFields", "fieldCombinationsForOneQSO", {
    qso: severalParks,
    operation: onePark,
    mainHandler: true,
    exportSettings: { choices: { refs: "oldStyle", sigFields: "potaRef" } },
  })) as Field[][]
  assert.deepEqual(plain.map((set) => set.map((f) => f.name)), [["MY_POTA_REF", "POTA_REF"], ["MY_POTA_REF", "POTA_REF"]])

  // The one file for every park lists the parks hunted, whatever the pick: a
  // panel listed before the operator picked old style still writes that file.
  const listing = await pota.runHook("adifFields", "fieldCombinationsForOneQSO", { qso: severalParks, operation, mainHandler: true, exportSettings: oldStyle })
  assert.deepEqual(listing, [])
  const noSettings = await pota.runHook("adifFields", "fieldCombinationsForOneQSO", { qso: severalParks, operation: onePark, mainHandler: true })
  assert.equal((noSettings as unknown[]).length, 2, "an app older than API 25 sends no export settings")
})

// An app older than extension API 33 tells the listing nothing of the export's
// settings, so the pick is a switch on POTA's own settings panel there.
test("an older app offers old-style references on POTA's settings panel, not with the export", async () => {
  const types = (await pota.runHook("export", "getExportTypes", {}, { key: "ham2k-pota" })) as Record<string, unknown>[]
  assert.deepEqual((types[0].choices as { key: string }[]).map((c) => c.key), ["sigFields"])

  const fields = async (ctx?: Partial<HookContext>) => {
    const definition = (await pota.runHook("settingsPanel", "getDefinition", { panelKey: "ham2k-pota" }, { ctx })) as { elements: { key?: string }[] }
    return definition.elements.map((e) => e.key)
  }
  assert.ok((await fields()).includes("oldStyleRefs"))
  // Beside the export choice it would be a second switch for the same files.
  assert.ok(!(await fields(api33)).includes("oldStyleRefs"))

  saved.length = 0
  await pota.runHook("settingsPanel", "onChangeField", { fieldKey: "oldStyleRefs", value: true })
  assert.deepEqual(saved.map((p) => (p as { values: unknown }).values), [{ oldStyleRefs: true }])
})

test("an older app's settings switch makes a file per park", async () => {
  assert.deepEqual((await options(operation)).map((o) => o.exportKey), ["ham2k-pota-adif"])
  panelOldStyle = true
  try {
    assert.deepEqual((await options(operation)).map((o) => o.exportKey), ["ham2k-pota-adif:US-0001", "ham2k-pota-adif:US-0002"])

    // The pick reaches POTA's adifFields hook on the operation, so each hunted
    // park gets its own record on an app that passes the hook no settings.
    delegated = []
    answer = [{ ok: true, value: { content: "x" } }]
    await pota.runHook(
      "export",
      "generateExport",
      { operation, qsos, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif:US-0001", exportSettings: { choices: { sigFields: "both" } } },
      { key: "ham2k-pota" },
    )
    assert.equal((delegated[0].args.operation as Record<string, unknown>).potaOldStyleRefs, true)
  } finally {
    panelOldStyle = false
  }
})

test("an older app's park file is refused once the switch is off again", async () => {
  // A panel listed before the switch went off: the file would be a second
  // upload of that park beside the one file for every park.
  delegated = []
  await assert.rejects(
    pota.runHook("export", "generateExport", { operation, qsos, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif:US-0001" }, { key: "ham2k-pota" }),
    /out of date/,
  )
  assert.equal(delegated.length, 0)
})

test("an older app's one file is refused once the switch is on", async () => {
  // A panel listed before the switch went on: an operator who wants a park per
  // record would upload a file that lists parks, and lose all but the first.
  panelOldStyle = true
  try {
    delegated = []
    await assert.rejects(generate(), /out of date/)
    assert.equal(delegated.length, 0)
  } finally {
    panelOldStyle = false
  }
})

test("a park's file is refused when none of the contacts handed over were made there", async () => {
  // Its contacts deleted since the listing, the app hands over none, or every
  // other park's: an empty upload, or another park's contacts claimed for this one.
  const onlyFirst = { ...operation, refs: operation.refs.filter((r) => r.ref !== "US-0002") }
  const segments = [{ fromMillis: 0, operation: onlyFirst }, { fromMillis: Date.UTC(2026, 6, 1, 13), operation }]
  for (const handed of [[], qsos]) {
    delegated = []
    await assert.rejects(
      pota.runHook(
        "export",
        "generateExport",
        { operation, qsos: handed, segments, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif:US-0002", exportSettings: oldStyle },
        { key: "ham2k-pota", ctx: api33 },
      ),
      /out of date/,
    )
    assert.equal(delegated.length, 0)
  }
})

test("a switch that cannot be read fails the export, naming it", async () => {
  // Read as off, it would quietly write lists for an operator who picked old style.
  settingsFail = true
  try {
    await assert.rejects(options(operation), /old-style ADIF references switch/)
  } finally {
    settingsFail = false
  }
})

test("the one file is refused for a request that picks old style", async () => {
  // The app lists and writes from the same settings; a caller that splits them
  // would otherwise upload lists for an operator who picked a park per record.
  delegated = []
  await assert.rejects(
    pota.runHook("export", "generateExport", { operation, qsos, exportType: "potaActivation-adif", exportKey: "ham2k-pota-adif", exportSettings: oldStyle }, { key: "ham2k-pota", ctx: api33 }),
    /out of date/,
  )
  assert.equal(delegated.length, 0)
})

test("a switch that cannot be read leaves the export types listed, defaulting to lists", async () => {
  // The app lists every program's types together, and one that fails fails
  // them all: Full ADIF and every Cabrillo with it.
  settingsFail = true
  try {
    const types = (await pota.runHook("export", "getExportTypes", {}, { key: "ham2k-pota", ctx: api33 })) as Record<string, unknown>[]
    const choice = (types[0].choices as { key: string; default: string }[]).find((c) => c.key === "refs")!
    assert.equal(choice.default, "lists")
  } finally {
    settingsFail = false
  }
})
