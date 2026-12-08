// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The 12 Days of Christmas special event: a checklist of its twelve stations
// and its bonus stations, kept as a chasing program's (./program.ts), and
// each station marked with its gift wherever it is looked up (./lookup.ts),
// and a panel of the gifts as cards (./panel.ts).

import { defineExtension, host } from "@ham2k/extension-sdk"

import { NAME_PRIORITY, lookupCall, lookupName } from "./lookup.ts"
import { twelveDaysPanel } from "./panel.ts"
import { twelveDaysProgram } from "./program.ts"

import manifest from "../manifest.json" with { type: "json" }

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook("chasing", { hook: twelveDaysProgram, key: manifest.key })
    registerHook("lookup", { hook: { lookupCall }, key: manifest.key })
    registerHook("lookup", { hook: { lookupCall: lookupName }, key: `${manifest.key}-name`, priority: NAME_PRIORITY })
    registerHook("panel", { hook: twelveDaysPanel(host), key: manifest.key })
  },
})
