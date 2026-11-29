// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Listens for WSJT-X on the local network and hands the contacts it logs to
// the app's captured QSOs, which wait for the operator until they add the
// computer they came from to an operation (contacts.ts has the key they are
// captured under).
//
// It is a listener integration: one switch for the whole app, the same in
// every operation's Integrations dialog, and the app says through `listen`
// when to open the port and when to let it go.

import { defineExtension, host } from "@ham2k/extension-sdk"
import type { HookContext, IntegrationHook, IntegrationListenArgs, ProtocolListener, WsjtxMessage } from "@ham2k/extension-sdk"

import { DEFAULT_GROUP, DEFAULT_PORT, groupOf, portOf } from "./config.ts"
import { captureFor } from "./contacts.ts"
import { tFor } from "./i18n.ts"

import manifest from "../manifest.json" with { type: "json" }

export const INTEGRATION_KEY = "wsjtx"

let listener: ProtocolListener<WsjtxMessage> | null = null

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
          { type: "field", fieldType: "text", key: "address", label: t("address"), description: t("addressDescription"), value: DEFAULT_GROUP },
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
    const opened = host.protocols.listen("wsjtx", { port: portOf(config.port), group: groupOf(config.address) })
    // A refused multicast join is joined again as networks come and go: the
    // row's error stays until something says it is past.
    let failing = false
    opened.onmessage = (message, from) => {
      if (failing) {
        failing = false
        host.captures.status(INTEGRATION_KEY, { error: null }).catch((e) => host.log(`wsjtx: status failed: ${e}`))
      }
      const capture = captureFor(message)
      if (!capture) return
      host.captures
        .add(INTEGRATION_KEY, capture.qso, { dedupeKey: capture.dedupeKey, sender: from.address })
        .catch((e) => host.log(`wsjtx: add failed: ${e}`))
    }
    opened.onerror = (event) => {
      failing = true
      host.captures.status(INTEGRATION_KEY, { error: event.message }).catch((e) => host.log(`wsjtx: status failed: ${e}`))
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
