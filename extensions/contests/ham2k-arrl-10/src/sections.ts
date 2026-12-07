// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The ARRL and RAC sections — not this contest's exchange, which is a state
// or province, but what a US or Canadian entry's Cabrillo LOCATION names: "For
// USA and Canada stations LOCATION must be the ARRL section abbreviation"
// (Cabrillo v3). And the state each lies in, to seed the state we send from
// the section in the operator's profile.
//
// DUPLICATED from `arrl-ss`, which has it from `fd`, on purpose: each
// extension is meant to stand alone, to be read, moved and distributed without
// reaching into a sibling.
//
// INLINE DATA. A scorer is synchronous and a host call is not
// (docs/design/contests.md §5.3), so a section table living behind
// `dbLookupSelectAll` could not be read while folding a log.
//
// CHECKED against the ARRL's own list (contests.arrl.org/contestmultipliers.php,
// "the 85 W/VE sections used in ARRL contests").

/// The 71 ARRL sections, code to full name.
export const ARRL_SECTIONS: Record<string, string> = {
  AK: "Alaska",
  AL: "Alabama",
  AR: "Arkansas",
  AZ: "Arizona",
  CO: "Colorado",
  CT: "Connecticut",
  DE: "Delaware",
  EB: "East Bay",
  EMA: "Eastern Massachusetts",
  ENY: "Eastern New York",
  EPA: "Eastern Pennsylvania",
  EWA: "Eastern Washington",
  GA: "Georgia",
  IA: "Iowa",
  ID: "Idaho",
  IL: "Illinois",
  IN: "Indiana",
  KS: "Kansas",
  KY: "Kentucky",
  LA: "Louisiana",
  LAX: "Los Angeles",
  MDC: "Maryland & DC",
  ME: "Maine",
  MI: "Michigan",
  MN: "Minnesota",
  MO: "Missouri",
  MS: "Mississippi",
  MT: "Montana",
  NC: "North Carolina",
  ND: "North Dakota",
  NE: "Nebraska",
  NFL: "Northern Florida",
  NH: "New Hampshire",
  NLI: "New York City & Long Island",
  NM: "New Mexico",
  NNJ: "Northern New Jersey",
  NNY: "Northern New York",
  NTX: "North Texas",
  NV: "Nevada",
  OH: "Ohio",
  OK: "Oklahoma",
  OR: "Oregon",
  ORG: "Orange",
  PAC: "Pacific",
  PR: "Puerto Rico",
  RI: "Rhode Island",
  SB: "Santa Barbara",
  SC: "South Carolina",
  SCV: "Santa Clara Valley",
  SD: "South Dakota",
  SDG: "San Diego",
  SF: "San Francisco",
  SFL: "Southern Florida",
  SJV: "San Joaquin Valley",
  SNJ: "Southern New Jersey",
  STX: "South Texas",
  SV: "Sacramento Valley",
  TN: "Tennessee",
  UT: "Utah",
  VA: "Virginia",
  VI: "US Virgin Islands",
  VT: "Vermont",
  WCF: "West Central Florida",
  WI: "Wisconsin",
  WMA: "Western Massachusetts",
  WNY: "Western New York",
  WPA: "Western Pennsylvania",
  WTX: "West Texas",
  WV: "West Virginia",
  WWA: "Western Washington",
  WY: "Wyoming",
}

/// The 14 RAC sections. RAC has since made Yukon (`YT`) a section of its own,
/// but the ARRL's contest list still counts it inside `TER`, so a Yukon station
/// sends TER and `YT` is not a valid exchange.
export const RAC_SECTIONS: Record<string, string> = {
  AB: "Alberta",
  BC: "British Columbia",
  GH: "Golden Horseshoe",
  MB: "Manitoba",
  NB: "New Brunswick",
  NL: "Newfoundland/Labrador",
  NS: "Nova Scotia",
  ONE: "Ontario East",
  ONN: "Ontario North",
  ONS: "Ontario South",
  PE: "Prince Edward Island",
  QC: "Quebec",
  SK: "Saskatchewan",
  TER: "Territories",
}

/// Every valid section, and every multiplier: both tables and nothing else.
export const ALL_SECTIONS: Record<string, string> = { ...ARRL_SECTIONS, ...RAC_SECTIONS }

/// The state or province a section lies in, where the two codes differ: what
/// a contact's State is filled with. A section whose code IS its state's or
/// province's (`CT`, `OH`, `AB`, `QC`) is absent, answered by the code itself.
///
/// DUPLICATED from `lib-qso-party`'s table, on purpose (see the top of this
/// file). `PR` and `VI` are in no state, and `TER` spans three territories, so
/// none of them is here: they fill nothing (see `stateForSection`).
export const STATE_FOR_SECTION: Record<string, string> = {
  EB: "CA",
  EMA: "MA",
  ENY: "NY",
  EPA: "PA",
  EWA: "WA",
  GH: "ON",
  LAX: "CA",
  MDC: "MD",
  NFL: "FL",
  NLI: "NY",
  NNJ: "NJ",
  NNY: "NY",
  NTX: "TX",
  ONE: "ON",
  ONN: "ON",
  ONS: "ON",
  ORG: "CA",
  PAC: "HI",
  SB: "CA",
  SCV: "CA",
  SDG: "CA",
  SF: "CA",
  SFL: "FL",
  SJV: "CA",
  SNJ: "NJ",
  STX: "TX",
  SV: "CA",
  WCF: "FL",
  WMA: "MA",
  WNY: "NY",
  WPA: "PA",
  WTX: "TX",
  WWA: "WA",
}
