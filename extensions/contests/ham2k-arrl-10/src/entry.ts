// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The entry we declare, and the Cabrillo `CATEGORY-` lines the ARRL's log
// robot reads to place it. The mode category is the one answer that changes
// the score: a CW-only entry's phone contacts count for nothing, and the
// other way round.
//
// Per the rules (v2.0), Special Rules 3 and the Entry Categories (v1.6):
//   Single Operator (SO)                   QRP, Low or High Power; no spotting assistance
//   Single Operator Unlimited (SOU)        QRP, Low or High Power; spotting assistance
//   Multioperator, Single Transmitter (MS) Low or High Power; spotting assistance
//   Checklog
// "Single Operator and Single Operator Unlimited stations may enter as
// Mixed-Mode, CW-Only, or Phone-Only in any power category" (3.2);
// "Multioperator stations may only enter as Mixed-Mode" (3.3).
//
// NOTHING but the mode is defaulted, as in `cqww`: the category is a claim
// about how we operated, so an unanswered one writes no category lines rather
// than a guessed one. The mode defaults to Mixed, the only entry every class
// may make, which counts every contact.
//
// The Limited Antennas overlay and the youth box are not asked, as in
// `arrl-ss`: the ARRL's upload page asks for them itself.

import type { JSONValue } from "@ham2k/extension-sdk"
import type { ContestRules } from "@ham2k/lib-contest-rules"

/// The entry categories, as the setup form offers them: each a class and,
/// where it has one, a power sub-category.
export const ENTRY_CLASSES = [
  'SO-QRP', 'SO-LOW', 'SO-HIGH',
  'SOU-QRP', 'SOU-LOW', 'SOU-HIGH',
  'MULTI-LOW', 'MULTI-HIGH',
  'CHECKLOG',
] as const
export type EntryClass = typeof ENTRY_CLASSES[number]

/// The mode categories, as Cabrillo's CATEGORY-MODE spells them.
export const MODE_CLASSES = ['MIXED', 'CW', 'SSB'] as const
export type ModeClass = typeof MODE_CLASSES[number]

export function declaredEntry(ref: Record<string, JSONValue> | undefined): EntryClass | undefined {
  const upper = typeof ref?.entry === 'string' ? ref.entry.toUpperCase() : ''
  return ENTRY_CLASSES.find((option) => option === upper)
}

/// The mode category entered: what was declared, Mixed when nothing was — and
/// Mixed for a multioperator entry, whatever was declared.
export function declaredMode(ref: Record<string, JSONValue> | undefined): ModeClass {
  if (declaredEntry(ref)?.startsWith('MULTI-')) return 'MIXED'
  const upper = typeof ref?.modeCategory === 'string' ? ref.modeCategory.toUpperCase() : ''
  return MODE_CLASSES.find((option) => option === upper) ?? 'MIXED'
}

/// What the rules allow an entry declared as [entry]. A Single Operator, at
/// any power, may not use spotting assistance (HCAT.1.1); Unlimited and
/// Multioperator may (HCAT.2.1, HCAT.3.1). Self-spotting is not among the
/// prohibited conduct (PROH), so the rules leave it to the operator.
export function contestRules(entry: JSONValue | undefined): ContestRules {
  return { assistance: !declaredEntry({ entry: entry ?? '' })?.startsWith('SO-'), selfSpotting: true }
}

/// The `CATEGORY-` lines for the entry declared on [ref]. A line with no value
/// is dropped by the Cabrillo writer.
export function cabrilloCategories(ref: Record<string, JSONValue> | undefined): [string, string | undefined][] {
  const entry = declaredEntry(ref)
  const checklog = entry === 'CHECKLOG'
  const single = entry?.startsWith('SO') ?? false
  const assisted = entry === undefined || checklog ? undefined : entry.startsWith('SO-') ? 'NON-ASSISTED' : 'ASSISTED'
  const power = entry === undefined || checklog ? undefined : entry.split('-')[1]

  return [
    ['CATEGORY-OPERATOR', entry === undefined ? undefined : checklog ? 'CHECKLOG' : single ? 'SINGLE-OP' : 'MULTI-OP'],
    ['CATEGORY-ASSISTED', assisted],
    // "Use only the 28-MHz band" (2.3).
    ['CATEGORY-BAND', '10M'],
    ['CATEGORY-POWER', power],
    ['CATEGORY-MODE', declaredMode(ref)],
    ['CATEGORY-TRANSMITTER', entry === undefined || checklog ? undefined : 'ONE'],
  ]
}
