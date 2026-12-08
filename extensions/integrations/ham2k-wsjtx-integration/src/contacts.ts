// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The contact a WSJT-X message carries, and the key it is captured under.
//
// WSJT-X sends a QSO Logged message once the operator accepts its Log QSO
// dialog, and sends it again, microseconds apart, from each network
// interface it has ticked. The key is the one the app's own WSJT-X listener
// gives the contact, its WSJT-X's id and the contact's call, band, mode and
// start, so every copy, from either listener, is one capture. WSJT-X has no
// message for an edit or a delete.

import type { JSONValue, WsjtxMessage } from "@ham2k/extension-sdk"

export interface Capture {
  qso: Record<string, JSONValue>
  dedupeKey: string
}

/// The capture [message] carries, or null for one that is no logged
/// contact: a heartbeat, a status, a decode.
export function captureFor(message: WsjtxMessage): Capture | null {
  if (message.type !== "qsoLogged" || !message.qso) return null
  const qso = message.qso
  const their = qso.their as Record<string, JSONValue> | undefined
  return { qso, dedupeKey: [message.id, their?.call, qso.band, qso.mode, qso.startAtMillis].map((part) => part ?? "").join("|") }
}
