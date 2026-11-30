// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// A record's name as HaLo shows it, for a name that carries a mark after it.
//
// HaLo tidies every looked-up name once, on the merged answer
// (`extensions/core/lookups/src/normalizeGuess.ts` in halo-dist): it flips
// "Last, First" at the comma, lifts a suffix off first, and recapitalizes an
// all-caps name. A mark after the name defeats all three: "Mabe, Chris
// (Currently KM4BE)" flips into "Chris (Currently KM4BE) Mabe", and the mark's
// lowercase letters make "MACDONALD, PAUL F" read as deliberately cased, so it
// stays shouting. So a marked name is put in HaLo's form here, by HaLo's
// rules, before the mark goes on; HaLo then finds nothing left to change:
// with no comma there is nothing to flip, and mixed case is left as written.

import { capitalizeString } from "@ham2k/lib-format-tools"

// capitalizeString leaves a string with any deliberate capitalization as its
// source wrote it; the Mc-name rule below applies only to one it recased.
const MIXED_CASE_REGEX = /[A-Z][a-z]/
const MC_NAME_REGEX = /\bMc([a-z])/g

// capitalizeString judges case through ASCII ranges, so a name with no ASCII
// letter at all is left exactly as written.
const ASCII_LETTER_REGEX = /[A-Za-z]/

// A suffix after the name's last comma ("CURTIS, OSCAR A, JR") is lifted off
// before the flip and put back at the end, with the separator it goes back
// on with and the spelling an all-caps source gets. Only the credentials that
// cannot be a given name: "NGUYEN, DO" is a person called Do.
const SUFFIXES: Record<string, string> = {
  JR: " Jr",
  SR: " Sr",
  II: " II",
  III: " III",
  IV: " IV",
  V: " V",
  VI: " VI",
  VII: " VII",
  VIII: " VIII",
  IX: " IX",
  "2ND": " 2nd",
  "3RD": " 3rd",
  "4TH": " 4th",
  "5TH": " 5th",
  MD: ", MD",
  PHD: ", PhD",
  DDS: ", DDS",
  DMD: ", DMD",
  DVM: ", DVM",
  ESQ: ", Esq",
  CPA: ", CPA",
}

/// "CURTIS, OSCAR A, JR" -> ["CURTIS, OSCAR A", " Jr"], or null when the name
/// doesn't end in a suffix. A one-word name before the comma makes it "Last,
/// First" with a given name that looks like a suffix ("EWING, JR").
function splitSuffix(name: string): [string, string] | null {
  const comma = name.lastIndexOf(",")
  if (comma < 0) return null
  const body = name.slice(0, comma).trim()
  if (!body.includes(",") && !/\s/.test(body)) return null
  const written = name
    .slice(comma + 1)
    .trim()
    .replace(/\s+\./g, ".")
  const suffix = SUFFIXES[written.replace(/\./g, "").toUpperCase()]
  if (!suffix) return null
  const separator = suffix.startsWith(",") ? ", " : " "
  return [body, /[a-z]/.test(written) ? separator + written : suffix]
}

/// "Last, First" -> "First Last": exactly one comma, both halves non-empty.
/// More commas (an organization) keep their order.
function reorderName(name: string): string {
  const parts = name.split(",")
  if (parts.length !== 2) return name
  const [last, first] = parts.map((p) => p.trim())
  if (!last || !first) return name
  return `${first} ${last}`
}

function capitalizeName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed || !ASCII_LETTER_REGEX.test(trimmed)) return trimmed
  const capitalized = capitalizeString(trimmed, { force: false })
  if (MIXED_CASE_REGEX.test(trimmed)) return capitalized
  return capitalized.replace(MC_NAME_REGEX, (_m, letter: string) => `Mc${letter.toUpperCase()}`)
}

/// [name] in HaLo's form with [mark] after it, in a shape HaLo's tidying
/// leaves alone: "MABE, CHRIS" -> "Chris Mabe (Currently KM4BE)". A form with
/// exactly one comma left in it ("John Smith, MD") would still be flipped at
/// that comma once the mark makes its end no suffix HaLo knows, so that
/// comma goes: "John Smith MD (Inactive)".
export function markedName(name: string, mark: string): string {
  const shown = displayName(name)
  const unflippable = shown.split(",").length === 2 ? shown.replace(/\s*,\s*/, " ").trim() : shown
  return `${unflippable} ${mark}`
}

/// "MABE, CHRIS" -> "Chris Mabe", "CURTIS, OSCAR A, JR" -> "Oscar A Curtis Jr".
export function displayName(name: string): string {
  let body = name.trim()
  let suffixes = ""
  for (let split = splitSuffix(body); split; split = splitSuffix(body)) {
    body = split[0]
    suffixes = split[1] + suffixes
  }
  return capitalizeName(reorderName(body)) + suffixes
}
