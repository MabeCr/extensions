// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What each station sends, by its call, and which locations count.
// Callsigns resolve against the bundled country file (no network).

import { test } from "node:test"
import assert from "node:assert/strict"

import { ALL_LOCATIONS, CANADIAN_PROVINCES, MEXICAN_STATES, US_STATES, adifState, kindOf, normalizeLocation, normalizeRegion, normalizeSerial, prefixLocation } from "./exchange.ts"

test("the multiplier lists are the ARRL's: 50 states and DC, Canada's 14 with Labrador, Mexico's 32", () => {
  assert.equal(Object.keys(US_STATES).length, 51)
  assert.equal(Object.keys(CANADIAN_PROVINCES).length, 14)
  assert.equal(Object.keys(MEXICAN_STATES).length, 32)
  assert.equal(Object.keys(ALL_LOCATIONS).length, 97)
})

test("Alaska and Hawaii send a state; Canada a province; Mexico its state; possessions and everyone else a serial; ships a region", () => {
  const cases: Record<string, string> = {
    W1AW: 'wve', KL7ABC: 'wve', AL7ABC: 'wve', KH6ABC: 'wve', VE3ABC: 'wve', VY1ABC: 'wve',
    XE1ABC: 'xe', XE2ABC: 'xe', '6D5C': 'xe',
    KP4ABC: 'dx', KH2ABC: 'dx', DL1ABC: 'dx', PY5EG: 'dx', CY0ABC: 'dx',
    'DL1ABC/MM': 'mm', 'W1AW/MM': 'mm',
  }
  for (const [call, kind] of Object.entries(cases)) assert.equal(kindOf(call), kind, call)
})

test("a location is one of the 97, NL standing for NF", () => {
  assert.equal(normalizeLocation(' ct '), 'CT')
  assert.equal(normalizeLocation('jal'), 'JAL')
  assert.equal(normalizeLocation('LB'), 'LB')
  assert.equal(normalizeLocation('NL'), 'NF')
  assert.equal(normalizeLocation('ENY'), '')
  assert.equal(normalizeLocation('DX'), '')
  assert.equal(adifState('NF'), 'NL')
  assert.equal(adifState('LB'), 'NL')
  assert.equal(adifState('CT'), 'CT')
})

test("a serial is a positive number, a region 1 to 3", () => {
  assert.equal(normalizeSerial('0012'), '12')
  assert.equal(normalizeSerial(7), '7')
  assert.equal(normalizeSerial('0'), '')
  assert.equal(normalizeSerial('12a'), '')
  assert.equal(normalizeRegion('2'), '2')
  assert.equal(normalizeRegion('4'), '')
})

test("a call names its location by its Canadian prefix, or by Alaska's and Hawaii's entities, where it is", () => {
  const cases: Record<string, string> = {
    VE7ABC: 'BC', VA3ABC: 'ON', VO2ABC: 'LB', VO1ABC: 'NF', VY0ABC: 'NU',
    KL7ABC: 'AK', KH6ABC: 'HI', 'KL7ABC/6': '',
    W1AW: '', XE1ABC: '', DL1ABC: '', '': '',
  }
  for (const [call, location] of Object.entries(cases)) assert.equal(prefixLocation(call), location, call)
})
