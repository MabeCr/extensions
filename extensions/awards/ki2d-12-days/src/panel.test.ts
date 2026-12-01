// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What the 12 Days panel reads and shows. The calls are reissued 1x2s, so a
// contact or a spot outside the event's window is a stranger; a contact made
// under another station's call is not the operator's; and a tap that tunes
// to the wrong spot sends the operator to an empty frequency.

import { test } from "node:test"
import assert from "node:assert/strict"

import type { BoardSpot, JSONValue, PanelRenderArgs, PanelScene, PanelSceneEvent, SuggestedQso } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { cardsFor, contactsIn, fmtMHz, holderOf, spotsOf, twelveDaysPanel } from "./panel.ts"
import { EDITIONS } from "./program.ts"

const t = tFor({ locale: "en" })
const event = EDITIONS["2026"]
const at = { edition: "2026", event }
const DEC_20 = Date.UTC(2026, 11, 20, 18, 30)

function qso(their: string, extra: Record<string, JSONValue> = {}): Record<string, JSONValue> {
  return { uuid: their, startAtMillis: DEC_20, our: { call: "KI2D" }, their: { call: their }, band: "20m", mode: "SSB", ...extra }
}

function spot(call: string, freq: number, minutesAgo: number, mode = "SSB"): BoardSpot {
  return { their: { call }, freq, mode, band: "20m", spot: { timeInMillis: DEC_20 - minutesAgo * 60_000, source: "pota" } } as BoardSpot
}

test("the log read takes every operation with contacts in the window, and only those contacts", async () => {
  const asked: string[] = []
  const ctx = {
    locale: "en",
    listOperations: async () => [
      { uuid: "home", startAtMillisMin: Date.UTC(2026, 0, 1), startAtMillisMax: Date.UTC(2026, 11, 31) },
      { uuid: "summer", startAtMillisMin: Date.UTC(2026, 6, 1), startAtMillisMax: Date.UTC(2026, 6, 2) },
      { uuid: "empty", startAtMillisMin: null, startAtMillisMax: null },
    ],
    getQsos: async (uuid: string) => {
      asked.push(uuid)
      return [qso("W2P"), qso("W2T", { startAtMillis: Date.UTC(2026, 6, 4) })]
    },
  } as unknown as Parameters<typeof contactsIn>[2]
  const qsos = await contactsIn(event, undefined, ctx)
  assert.deepEqual(asked, ["home"], "an operation all before the event is never read")
  assert.deepEqual(
    qsos.map((each) => (each.their as Record<string, JSONValue>).call),
    ["W2P"],
    "W2T in July is someone else",
  )
})

test("a card is worked by the operation's own station only, with its bands, and a confirmation shows", () => {
  const qsos = [
    qso("W2P"),
    qso("W2P/4", { band: "40m", mode: "CW", qsl: { lotw: { received: true } } }),
    qso("W2T", { our: { call: "W2CLUB" } }),
  ]
  const content = cardsFor(at, qsos, "KI2D", {}, DEC_20, t)
  const [w2p, w2t] = content.days
  assert.equal(w2p.worked, true)
  assert.equal(w2p.confirmed, true)
  assert.equal(w2p.detail, "CW 40m; SSB 20m")
  assert.equal(w2t.worked, false, "a contact made as the club station is the club's")
  assert.equal(content.headline, "1 of 12 gifts · 6 days left")
  assert.equal(content.award, "Certificate")
  assert.equal(cardsFor(at, qsos, undefined, {}, DEC_20, t).days[1].worked, true, "with no operation open, every station's count")
  // Contacts are logged under the first of several station calls; the whole
  // field matches none of them, and every card would read not worked.
  assert.equal(holderOf({ stationCall: "ki2d/p, K2XYZ" }), "KI2D")
})

test("a station on the air shows its newest spot, and only while the event is on", () => {
  const spots = [spot("W2P", 14245, 12), spot("W2P", 7185.5, 3, "CW"), spot("K1ABC,W2D", 21300, 1), spot("W2X", 14200, 1)]
  const found = spotsOf(event, spots, DEC_20)
  assert.deepEqual(Object.keys(found).sort(), ["W2D", "W2P"], "a merged spot names W2D among others")
  assert.equal(found.W2P.freq, 7185.5)
  assert.deepEqual(spotsOf(event, spots, Date.UTC(2026, 11, 1)), {}, "W2P spotted before the event is someone else")

  const card = cardsFor(at, [], "KI2D", found, DEC_20, t).days[0]
  assert.equal(card.spot, "7.1855 CW · 3m")
  assert.equal(card.description, "W2P, Partridge in a Pear Tree, not worked yet, on the air on 7.1855 CW")
  assert.equal(fmtMHz(14245), "14.245")
})

test("tapping a card puts the station in the logging fields, on its spot when it has one", async () => {
  const suggested: { qso: SuggestedQso; operationUuid?: string }[] = []
  const drafted: unknown[] = []
  const panel = twelveDaysPanel({
    suggestQso: async (args) => (suggested.push(args), { accepted: true }),
    updateDraft: async (patch, options) => (drafted.push([patch, options]), { accepted: true }),
  })
  const ctx = { locale: "en", getSpots: async () => [spot("W2P/4", 14245, 2)] } as never
  const args = (controlId: string) =>
    ({
      panelKey: "gifts",
      operation: { uuid: "op1" },
      qsoCount: 0,
      config: {},
      reason: "event",
      clock: { nowMillis: DEC_20, realNowMillis: DEC_20 },
      event: { controlId, action: "pick", phase: "activate", sequence: 1 },
    }) as PanelRenderArgs & { event: PanelSceneEvent }
  await panel.onEvent!(args("card-W2P"), ctx)
  await panel.onEvent!(args("card-W2T"), ctx)
  assert.deepEqual(suggested, [{ qso: { their: { call: "W2P/4" }, freq: 14245, band: "20m", mode: "SSB" }, operationUuid: "op1" }])
  // A suggestion with no frequency would leave the new contact with no band.
  assert.deepEqual(drafted, [[{ their: { call: "W2T" } }, { operationUuid: "op1" }]], "a station not spotted gets the call alone, without replacing the contact")

  // A refused tap that answered quietly would leave the operator tapping a
  // card that does nothing; thrown, the pane says it failed.
  const refusing = twelveDaysPanel({ suggestQso: async () => ({ accepted: false }), updateDraft: async () => ({ accepted: false }) })
  await assert.rejects(refusing.onEvent!(args("card-W2T"), ctx), /W2T could not be put in the logging fields/)
  await assert.rejects(refusing.onEvent!(args("card-W2P"), ctx), /W2P could not be put in the logging fields/)
})

test("the certificate opens K2RYD's page, who issues it", async () => {
  const panel = twelveDaysPanel({ suggestQso: async () => ({ accepted: true }), updateDraft: async () => ({ accepted: true }) })
  const event = { controlId: "certificate", action: "certificate", phase: "activate", sequence: 1 } as PanelSceneEvent
  const answer = await panel.onEvent!({ panelKey: "gifts", operation: {}, qsoCount: 0, config: {}, reason: "event", event }, { locale: "en" } as never)
  assert.equal((answer as { openUrl?: string }).openUrl, "https://www.qrz.com/db/K2RYD")
  assert.equal(cardsFor(at, [qso("W2P")], "KI2D", {}, DEC_20, t).awardDescription, "Certificate, on K2RYD’s QRZ.com page")
})

test("the panel renders a scene with a card and a button for every station", async () => {
  const panel = twelveDaysPanel({ suggestQso: async () => ({ accepted: true }), updateDraft: async () => ({ accepted: true }) })
  const ctx = { locale: "en", listOperations: async () => [], getQsos: async () => [], getSpots: async () => [] } as never
  const result = await panel.render({ panelKey: "gifts", operation: {}, qsoCount: 0, config: {}, reason: "show", clock: { nowMillis: DEC_20, realNowMillis: DEC_20 } }, ctx)
  assert.equal(result.kind, "scene")
  const scene = (result as { scene: PanelScene }).scene
  assert.equal(scene.controls?.length, 14)
  assert.ok(scene.layers.some((layer) => layer.text?.literal === "🎄 12 Days of Christmas 2026"))
})
