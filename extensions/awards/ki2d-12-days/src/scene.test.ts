// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// How the gift cards lay out. The app refuses a scene whole when a layer id
// is used twice or a scroll value is missing from `values`, which leaves the
// operator an error instead of the panel; a card that runs off the pane is
// cut short.

import { test } from "node:test"
import assert from "node:assert/strict"

import { FALLBACK_COLORS, FALLBACK_ENVIRONMENT, type GiftCard, appLook, cardGrid, detailLines, festiveLook, giftsScene, mix, wrapLines } from "./scene.ts"

const FESTIVE = festiveLook("light")

function gift(call: string, extra: Partial<GiftCard> = {}): GiftCard {
  return { call, emoji: "🍐", label: "Partridge in a Pear Tree", worked: false, confirmed: false, description: call, ...extra }
}

const content = {
  heading: "🎄 12 Days of Christmas 2026",
  headline: "1 of 12 gifts · 6 days left",
  award: "Certificate",
  days: Array.from({ length: 12 }, (_, index) => gift(`W2${String.fromCharCode(65 + index)}`, index === 0 ? { worked: true, detail: "SSB 20m" } : {})),
  bonus: [gift("VA2XMS", { spot: "14.245 SSB · 3m" }), gift("GB12XMAS")],
}

test("cards fill the pane's width, as many to a row as fit", () => {
  assert.deepEqual(cardGrid(360), { columns: 2, cardWidth: 166 })
  assert.deepEqual(cardGrid(800), { columns: 5, cardWidth: 149 })
  assert.equal(cardGrid(100).columns, 1, "a narrow pane still shows one card to a row")
})

test("every piece of the scene stays inside it, under ids of its own", () => {
  for (const width of [200, 360, 800]) {
    const scene = giftsScene(content, { ...FALLBACK_ENVIRONMENT, width, height: 300 }, FESTIVE)
    const ids = [...scene.layers.map((layer) => layer.id), ...(scene.controls ?? []).map((control) => control.id)]
    assert.equal(new Set(ids).size, ids.length, `ids repeat at ${width}`)
    for (const piece of [...scene.layers, ...(scene.controls ?? [])]) {
      assert.ok(piece.x! >= 0 && piece.x! + piece.width! <= scene.width + 0.5, `${piece.id} runs across the edge at ${width}`)
      assert.ok(piece.y! >= 0 && piece.y! + piece.height! <= scene.height + 0.5, `${piece.id} runs past the bottom at ${width}`)
    }
  }
})

test("a pane too short for every card scrolls, and a tall one does not", () => {
  const short = giftsScene(content, { ...FALLBACK_ENVIRONMENT, height: 300 }, FESTIVE)
  assert.equal(short.scroll?.value, "scroll")
  assert.equal(short.values?.scroll, 0, "a scroll's value must be one of the scene's")
  assert.ok(short.height > 300)
  const tall = giftsScene(content, { ...FALLBACK_ENVIRONMENT, height: 4000 }, FESTIVE)
  assert.equal(tall.scroll, undefined)
  assert.equal(tall.height, 4000)
})

test("a worked card is checked, a spotted one shows where, and neither shows on a card that is neither", () => {
  const scene = giftsScene(content, FALLBACK_ENVIRONMENT, FESTIVE)
  const ids = new Set(scene.layers.map((layer) => layer.id))
  assert.ok(ids.has("W2A-check") && ids.has("W2A-detail"))
  assert.ok(ids.has("VA2XMS-on-air") && ids.has("VA2XMS-spot"))
  assert.ok(!ids.has("W2B-check") && !ids.has("W2B-on-air") && !ids.has("W2B-detail"))
  const reduced = giftsScene(content, { ...FALLBACK_ENVIRONMENT, reducedMotion: true }, FESTIVE)
  assert.equal(reduced.layers.find((layer) => layer.id === "VA2XMS-on-air")?.pulse, undefined, "no pulsing with reduced motion")
})

test("a gift's name breaks between words onto two lines at most", () => {
  assert.deepEqual(wrapLines("Partridge in a Pear Tree", 12, 110, 2), ["Partridge in a Pear", "Tree"])
  assert.deepEqual(wrapLines("12 Drummers Drumming", 12, 60, 2), ["12", "Drummers Drumming"], "the last line keeps the rest, for the app to cut short")
})

// The bands are for the pointer: drawn always, they would cover the gift's
// name on every worked card.
test("the bands and modes worked show only while the pointer rests on their card", () => {
  const scene = giftsScene(content, FALLBACK_ENVIRONMENT, FESTIVE)
  const button = scene.controls!.find((control) => control.id === "card-W2A")!
  for (const id of ["W2A-detail", "W2A-hover"]) {
    assert.deepEqual(scene.layers.find((layer) => layer.id === id)?.when, { value: "hover", is: button.hoverSet!.to }, id)
  }
  assert.deepEqual(scene.layers.find((layer) => layer.id === "W2A-label")?.when, { value: "hover", is: button.hoverSet!.to, not: true }, "the gift shows the rest of the time")
  assert.equal(scene.layers.find((layer) => layer.id === "W2B-label")?.when, undefined, "a card with no bands always shows its gift")
  assert.deepEqual(detailLines("CW 40m, 20m; SSB 15m; FT8 20m", 2), ["CW 40m, 20m", "SSB 15m; FT8 20m"])
})

test("the call sits beside the emoji, on the card's first row", () => {
  const scene = giftsScene(content, FALLBACK_ENVIRONMENT, FESTIVE)
  const emoji = scene.layers.find((layer) => layer.id === "W2A-emoji")!
  const call = scene.layers.find((layer) => layer.id === "W2A-call")!
  assert.ok(call.x >= emoji.x + emoji.width, "after the emoji")
  assert.ok(call.y >= emoji.y && call.y + call.height <= emoji.y + emoji.height, "within its row")
})

// The lights along the top are the gifts: one lit for a gift not worked
// would count it.
test("a bulb lights for each station worked, bonus stations included, and only for those", () => {
  const scene = giftsScene(content, FALLBACK_ENVIRONMENT, FESTIVE)
  assert.deepEqual(scene.layers.filter((layer) => layer.id.startsWith("light-")).map((layer) => layer.id), ["light-0"], "W2A alone is worked")
  const bonus = giftsScene({ ...content, bonus: [content.bonus[0], gift("GB12XMAS", { worked: true })] }, FALLBACK_ENVIRONMENT, FESTIVE)
  assert.ok(bonus.layers.some((layer) => layer.id === "light-13"), "the bonus stations hang after the twelve")
})

test("the festive look twinkles and lets it snow; the app's colors do neither", () => {
  const festive = giftsScene(content, FALLBACK_ENVIRONMENT, FESTIVE)
  assert.ok(festive.layers.some((layer) => layer.id === "light-0" && layer.pulse))
  assert.match(festive.layers[0].svg!, /<path d="M/, "snowflakes on the background")
  const reduced = giftsScene(content, { ...FALLBACK_ENVIRONMENT, reducedMotion: true }, FESTIVE)
  assert.equal(reduced.layers.find((layer) => layer.id === "light-0")?.pulse, undefined, "no twinkling with reduced motion")
  const plain = giftsScene(content, FALLBACK_ENVIRONMENT, appLook(FALLBACK_COLORS))
  assert.equal(plain.layers.find((layer) => layer.id === "light-0")?.pulse, undefined)
  assert.doesNotMatch(plain.layers[0].svg!, /<path/)
  assert.equal(mix("#000000", "#ffffff", 0.5), "#808080")
})

test("a backdrop picture replaces the drawn background and its snow, with plates under the heading and cards", () => {
  const picture = "data:image/webp;base64,AAAA"
  const scene = giftsScene(content, FALLBACK_ENVIRONMENT, { ...FESTIVE, backdrop: picture })
  assert.deepEqual([scene.layers[0].image, scene.layers[0].fit, scene.layers[0].svg], [picture, "cover", undefined])
  assert.equal(scene.layers[0].height, scene.height, "it covers the whole scene, scrolled or not")
  assert.match(scene.layers[1].svg!, /fill-opacity="0.88"/)
})
