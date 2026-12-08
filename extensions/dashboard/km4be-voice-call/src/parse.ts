// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Spoken words into a callsign. Phone dictation hands back whatever it heard:
// "kilo mike four bravo echo", "Kilo Mike 4 Bravo Echo", "KM4BE", "K M 4 B E",
// or a mix of them. Each word becomes the letters or digits it stands for; a word
// that is no phonetic stands for its first letter. Only something that starts with
// no letter at all ("#", "&") is named rather than dropped, so a call is never
// filled in with a piece of it missing.

const LETTERS: Record<string, string> = {
  // ITU / NATO
  alpha: "A", alfa: "A", bravo: "B", charlie: "C", charly: "C", delta: "D", echo: "E", foxtrot: "F", fox: "F",
  golf: "G", hotel: "H", india: "I", juliet: "J", juliett: "J", juliette: "J", kilo: "K", keelo: "K", lima: "L",
  mike: "M", mic: "M", november: "N", oscar: "O", papa: "P", poppa: "P", quebec: "Q", kebec: "Q", romeo: "R",
  sierra: "S", tango: "T", uniform: "U", victor: "V", whiskey: "W", whisky: "W", xray: "X", "x-ray": "X",
  yankee: "Y", zulu: "Z",
  // Phonetics heard on the air for DX
  america: "A", amsterdam: "A", boston: "B", baltimore: "B", canada: "C", denmark: "D", england: "E", easy: "E",
  france: "F", germany: "G", guatemala: "G", honolulu: "H", italy: "I", japan: "J", kilowatt: "K", kentucky: "K",
  london: "L", mexico: "M", norway: "N", nancy: "N", ontario: "O", ocean: "O", portugal: "P",
  pacific: "P", queen: "Q", radio: "R", santiago: "S", spain: "S", sugar: "S", tokyo: "T", texas: "T",
  uruguay: "U", united: "U", venezuela: "V", victoria: "V", washington: "W", yokohama: "Y", zanzibar: "Z",
  zealand: "Z",
}

const DIGITS: Record<string, string> = {
  zero: "0", nought: "0", oh: "0",
  one: "1", won: "1",
  two: "2", to: "2", too: "2",
  three: "3", tree: "3",
  four: "4", for: "4", fore: "4", fower: "4",
  five: "5", fife: "5",
  six: "6",
  seven: "7",
  eight: "8", ate: "8",
  nine: "9", niner: "9",
}

/// Words that say "the next one, twice" (or three times).
const REPEATS: Record<string, number> = { double: 2, triple: 3 }

/// Words that put a slash in the call; and suffixes said as words.
const SLASH = new Set(["slash", "stroke", "/"])
const SUFFIXES: Record<string, string> = { portable: "P", mobile: "M", maritime: "MM", qrp: "QRP" }

/// Filler a person (or dictation) puts around a call, skipped without complaint.
const FILLER = new Set(["this", "is", "de", "the", "station", "callsign", "call", "sign", "and", "uh", "um", "er", "please"])

export interface Parsed {
  /// The call, upper case; empty when nothing was understood.
  call: string
  /// Words that stand for no letter or digit, as heard.
  unknown: string[]
}

export function parseSpokenCall(text: string): Parsed {
  // Dictation's punctuation ("Kilo, Mike. Four") separates words; a slash is kept as a word of its own.
  const words = text
    .toLowerCase()
    .replace(/x[\s-]+ray/g, "xray")
    .replace(/\//g, " / ")
    .replace(/[.,;:!?"'()]/g, " ")
    .split(/\s+/)
    .filter(Boolean)

  let call = ""
  const unknown: string[] = []
  let repeat = 1
  const put = (piece: string) => {
    call += piece.repeat(repeat)
    repeat = 1
  }

  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (REPEATS[word]) {
      repeat = REPEATS[word]
      continue
    }
    if (SLASH.has(word)) {
      if (call && !call.endsWith("/")) call += "/"
      continue
    }
    if (SUFFIXES[word]) {
      // "maritime mobile" is one suffix, MM.
      if (word === "maritime" && words[i + 1] === "mobile") i++
      if (call && !call.endsWith("/")) call += "/"
      put(SUFFIXES[word])
      continue
    }
    if (LETTERS[word]) {
      put(LETTERS[word])
      continue
    }
    if (DIGITS[word]) {
      put(DIGITS[word])
      continue
    }
    // Letters and digits written out already: "KM4BE", "K", "4", "km4be". A word of letters alone counts only when it is
    // short enough to be letters said one by one ("K", "KM"); a longer one gives its first letter, below.
    if (/^[a-z0-9]+$/.test(word) && !FILLER.has(word) && (/\d/.test(word) || word.length <= 2)) {
      put(word.toUpperCase())
      continue
    }
    if (FILLER.has(word)) continue
    // Any other word stands for its first letter, so a phonetic of one's own ("kangaroo") or a word dictation misheard
    // ("bravado" for "bravo") still gives the letter meant.
    if (/^[a-z]/.test(word)) {
      put(word[0].toUpperCase())
      continue
    }
    unknown.push(word)
  }
  return { call: call.replace(/\/+$/, ""), unknown }
}
