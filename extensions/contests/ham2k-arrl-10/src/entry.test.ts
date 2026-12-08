// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The category and mode declared at setup, as the Cabrillo CATEGORY lines.

import { test } from "node:test"
import assert from "node:assert/strict"

import { cabrilloCategories, contestRules, declaredMode } from "./entry.ts"

function lines(ref: Record<string, string>) {
  return Object.fromEntries(cabrilloCategories(ref).filter(([, value]) => value))
}

test("each class writes its operator, assistance and power, on 10m in the mode entered", () => {
  assert.deepEqual(lines({ entry: 'SO-LOW', modeCategory: 'CW' }), {
    'CATEGORY-OPERATOR': 'SINGLE-OP',
    'CATEGORY-ASSISTED': 'NON-ASSISTED',
    'CATEGORY-BAND': '10M',
    'CATEGORY-POWER': 'LOW',
    'CATEGORY-MODE': 'CW',
    'CATEGORY-TRANSMITTER': 'ONE',
  })
  assert.equal(lines({ entry: 'SOU-QRP', modeCategory: 'SSB' })['CATEGORY-MODE'], 'SSB')
  assert.equal(lines({ entry: 'SOU-QRP' })['CATEGORY-ASSISTED'], 'ASSISTED')
  assert.equal(contestRules('SO-HIGH').assistance, false)
  assert.equal(contestRules('MULTI-LOW').assistance, true)
})

test("a multioperator entry is Mixed whatever was declared, and nothing declared is Mixed", () => {
  assert.equal(declaredMode({ entry: 'MULTI-HIGH', modeCategory: 'CW' }), 'MIXED')
  assert.equal(declaredMode({}), 'MIXED')
  assert.equal(declaredMode({ modeCategory: 'ssb' }), 'SSB')
  assert.deepEqual(lines({}), { 'CATEGORY-BAND': '10M', 'CATEGORY-MODE': 'MIXED' })
})
