// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The category declared at setup, as the Cabrillo CATEGORY lines and the
// rules on assistance it brings.

import { test } from "node:test"
import assert from "node:assert/strict"

import { cabrilloCategories, contestRules } from "./entry.ts"

function lines(entry: string) {
  return Object.fromEntries(cabrilloCategories({ entry }).filter(([, value]) => value))
}

test("Single Operator is non-assisted; Unlimited and Multioperator are assisted", () => {
  assert.deepEqual(lines('SO-LOW'), {
    'CATEGORY-OPERATOR': 'SINGLE-OP',
    'CATEGORY-ASSISTED': 'NON-ASSISTED',
    'CATEGORY-BAND': '160M',
    'CATEGORY-POWER': 'LOW',
    'CATEGORY-MODE': 'CW',
    'CATEGORY-TRANSMITTER': 'ONE',
  })
  assert.equal(lines('SOU-QRP')['CATEGORY-ASSISTED'], 'ASSISTED')
  assert.equal(lines('SOU-QRP')['CATEGORY-POWER'], 'QRP')
  assert.equal(lines('MULTI-HIGH')['CATEGORY-OPERATOR'], 'MULTI-OP')
  assert.equal(lines('MULTI-HIGH')['CATEGORY-POWER'], 'HIGH')
  assert.equal(contestRules('SO-HIGH').assistance, false)
  assert.equal(contestRules('SOU-HIGH').assistance, true)
  assert.equal(contestRules('MULTI-LOW').assistance, true)
})

test("a checklog and an undeclared category claim nothing about operator, assistance or power", () => {
  assert.deepEqual(lines('CHECKLOG'), { 'CATEGORY-OPERATOR': 'CHECKLOG', 'CATEGORY-BAND': '160M', 'CATEGORY-MODE': 'CW' })
  assert.deepEqual(lines(''), { 'CATEGORY-BAND': '160M', 'CATEGORY-MODE': 'CW' })
})
