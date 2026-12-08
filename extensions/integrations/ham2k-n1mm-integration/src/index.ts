// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Listens for N1MM Logger+ on the local network and hands the contacts it
// logs to the app's captured QSOs, which wait for the operator until they
// add the computer they came from to an operation; N1MM's edits and deletes
// follow them, into the log too (contacts.ts has how they are matched).
//
// It is a listener integration: one switch for the whole app, the same in
// every operation's Integrations dialog, and the app says through `listen`
// when to open the port and when to let it go.

import { defineExtension, host } from "@ham2k/extension-sdk"
import type { HookContext, IntegrationHook, IntegrationListenArgs, N1mmMessage, ProtocolListener } from "@ham2k/extension-sdk"

import { DEFAULT_PORT, groupOf, portOf } from "./config.ts"
import { actionFor } from "./contacts.ts"
import type { CaptureAction } from "./contacts.ts"
import { tFor } from "./i18n.ts"

import manifest from "../manifest.json" with { type: "json" }

export const INTEGRATION_KEY = "n1mm"

let listener: ProtocolListener<N1mmMessage> | null = null

async function apply(action: CaptureAction, sender: string): Promise<void> {
  if (action.kind === "add") await host.captures.add(INTEGRATION_KEY, action.qso, { dedupeKey: action.dedupeKey, sender })
  else if (action.kind === "replace") await host.captures.replace(INTEGRATION_KEY, action.dedupeKey, action.qso)
  else await host.captures.delete(INTEGRATION_KEY, action.dedupeKey)
}

const Integration: IntegrationHook = {
  async getIntegrations(_args, ctx: HookContext) {
    const t = tFor(ctx)
    return [
      {
        key: INTEGRATION_KEY,
        title: t("title"),
        description: t("description"),
        icon: manifest.icon,
        listener: true,
        form: [
          { type: "field", fieldType: "number", key: "port", label: t("port"), value: DEFAULT_PORT },
          { type: "field", fieldType: "text", key: "address", label: t("address"), description: t("addressDescription") },
          { type: "header", title: t("howTo") },
          { type: "markdown", text: t("help") },
        ],
      },
    ]
  },

  async observe() {},

  async listen({ on, config }: IntegrationListenArgs) {
    listener?.close()
    listener = null
    if (!on) return
    const opened = host.protocols.listen("n1mm", { port: portOf(config.port), group: groupOf(config.address) })
    // A refused multicast join is joined again as networks come and go: the
    // row's error stays until something says it is past.
    let failing = false
    opened.onmessage = (message, from) => {
      if (failing) {
        failing = false
        host.captures.status(INTEGRATION_KEY, { error: null }).catch((e) => host.log(`n1mm: status failed: ${e}`))
      }
      const action = actionFor(message)
      if (action) apply(action, from.address).catch((e) => host.log(`n1mm: ${action.kind} failed: ${e}`))
    }
    opened.onerror = (event) => {
      failing = true
      host.captures.status(INTEGRATION_KEY, { error: event.message }).catch((e) => host.log(`n1mm: status failed: ${e}`))
    }
    listener = opened
  },
}

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook("integration", { hook: Integration, key: manifest.key })
  },
})
