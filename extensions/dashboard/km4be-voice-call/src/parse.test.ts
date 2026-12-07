// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import { parseSpokenCall } from "./parse.ts"

const call = (text: string) => parseSpokenCall(text).call

test("phonetics and spoken digits", () => {
  assert.equal(call("kilo mike four bravo echo"), "KM4BE")
  assert.equal(call("Whiskey One Alfa Whiskey"), "W1AW")
  assert.equal(call("x-ray yankee niner zulu"), "XY9Z")
  assert.equal(call("X ray"), "X")
})

test("what dictation writes: capitals, digits, punctuation, joined letters", () => {
  assert.equal(call("Kilo, Mike. 4 Bravo Echo."), "KM4BE")
  assert.equal(call("K M 4 B E"), "KM4BE")
  assert.equal(call("KM4BE"), "KM4BE")
  assert.equal(call("kilo mike for bravo echo"), "KM4BE")
})

test("on-air phonetics", () => {
  assert.equal(call("Japan Alfa One Mexico Radio"), "JA1MR")
  assert.equal(call("kilowatt two oscar"), "K2O")
})

test("double and triple", () => {
  assert.equal(call("november double echo three"), "NEE3")
  assert.equal(call("kilo triple four"), "K444")
})

test("slashes and suffixes", () => {
  assert.equal(call("kilo mike four bravo echo slash papa"), "KM4BE/P")
  assert.equal(call("kilo mike four bravo echo portable"), "KM4BE/P")
  assert.equal(call("kilo mike four bravo echo stroke portable"), "KM4BE/P")
  assert.equal(call("kilo mike four bravo echo maritime mobile"), "KM4BE/MM")
  assert.equal(call("KM4BE/7"), "KM4BE/7")
  assert.equal(call("kilo mike four bravo echo slash"), "KM4BE")
})

test("filler is skipped", () => {
  assert.equal(call("this is kilo mike four bravo echo"), "KM4BE")
  assert.equal(call("de whiskey one alfa whiskey"), "W1AW")
})

test("a word that is no phonetic gives its first letter", () => {
  assert.deepEqual(parseSpokenCall("kilo mike four banana echo"), { call: "KM4BE", unknown: [] })
  assert.equal(call("kangaroo mexico four bravado elephant"), "KM4BE")
  assert.equal(call("Kilo Mike Four Bee Echo"), "KM4BE")
})

test("something with no letter at all is named, not dropped", () => {
  assert.deepEqual(parseSpokenCall("kilo mike four # echo"), { call: "KM4E", unknown: ["#"] })
  assert.deepEqual(parseSpokenCall(""), { call: "", unknown: [] })
})
