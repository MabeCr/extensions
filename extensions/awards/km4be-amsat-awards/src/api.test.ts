// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import manifest from "../manifest.json" with { type: "json" }
import { appApi, supports } from "./api.ts"

test("the app's API level: what it says, never below the manifest's, and the manifest's where it says nothing", () => {
  assert.equal(appApi(undefined), manifest.api)
  assert.equal(appApi({}), manifest.api)
  assert.equal(appApi({ apiVersion: 33 }), Math.max(33, manifest.api))
  assert.equal(supports({ apiVersion: 33 }, 33), true)
  assert.equal(supports({}, manifest.api + 1), false)
})
