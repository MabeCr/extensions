// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// What each of N1MM Logger+'s contact messages asks of the captured QSOs.
//
// N1MM names a contact by its own `ID` through every edit, call and time
// included, so a contact with one is captured under `n1mm:<ID>`, the key the
// app's own N1MM listener gives it too, and N1MM's `contactreplace` and
// `contactdelete` find it by that key. One without an ID, from an N1MM too
// old to send them, is captured under the app's own key for it, and its
// edits and deletes cannot be told from another contact's, so they are
// left alone.

import type { JSONValue, N1mmMessage } from "@ham2k/extension-sdk"

export type CaptureAction =
  | { kind: "add"; qso: Record<string, JSONValue>; dedupeKey?: string }
  | { kind: "replace"; dedupeKey: string; qso: Record<string, JSONValue> }
  | { kind: "delete"; dedupeKey: string }

/// The capture [message] asks for, or null for a message that is no logged
/// contact: a lookup while a call is typed, the radio, the score.
export function actionFor(message: N1mmMessage): CaptureAction | null {
  if (!("fields" in message)) return null
  const id = message.fields.id?.trim()
  const dedupeKey = id ? `n1mm:${id}` : undefined
  switch (message.type) {
    case "contactinfo":
      return message.qso ? { kind: "add", qso: message.qso, dedupeKey } : null
    case "contactreplace":
      return message.qso && dedupeKey ? { kind: "replace", dedupeKey, qso: message.qso } : null
    case "contactdelete":
      return dedupeKey ? { kind: "delete", dedupeKey } : null
    default:
      return null
  }
}
