// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The listener's settings, as the operator left them or never set them.

/// The port N1MM broadcasts contacts to unless told otherwise.
export const DEFAULT_PORT = 12060

export function portOf(value: unknown): number {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT
}

/// The address N1MM sends to, as the app takes it: a multicast group, which
/// it joins, or a broadcast address, which every program on the port hears.
/// None for empty, or for an address that reaches only this device,
/// `127.0.0.1` or its own: the port is then this app's alone.
export function groupOf(value: unknown): string | undefined {
  const address = typeof value === "string" ? value.trim() : ""
  const octets = address.match(/^(\d{1,3})\.\d{1,3}\.\d{1,3}\.(\d{1,3})$/)
  if (!octets) return undefined
  const first = Number(octets[1])
  return (first >= 224 && first <= 239) || octets[2] === "255" ? address : undefined
}
