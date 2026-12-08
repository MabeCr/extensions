// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT

/// One ADIF record as the app prepares it for a push, lengths in UTF-8 bytes.
export function adif(fields: Record<string, string | undefined>): string {
  return `${Object.entries(fields)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .map(([name, value]) => `<${name}:${new TextEncoder().encode(value).length}>${value}`)
    .join('')}<EOR>`
}
