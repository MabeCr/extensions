// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The listener's settings, as the operator left them or never set them.

/// Where WSJT-X sends unless told otherwise: its port, and the multicast
/// group the app's own WSJT-X listener suggests.
export const DEFAULT_PORT = 2237
export const DEFAULT_GROUP = "239.239.0.2"

export function portOf(value: unknown): number {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT
}

/// The multicast group WSJT-X sends to, from the address the operator gave:
/// the suggested one when they never gave one. None for empty, or for an
/// address that reaches only this device, `127.0.0.1` or its own: the port
/// is then this app's alone. WSJT-X sends to no broadcast address.
export function groupOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return DEFAULT_GROUP
  const address = String(value).trim()
  const first = Number(address.match(/^(\d{1,3})\.\d{1,3}\.\d{1,3}\.\d{1,3}$/)?.[1])
  return first >= 224 && first <= 239 ? address : undefined
}
