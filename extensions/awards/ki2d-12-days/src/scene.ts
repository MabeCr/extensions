// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// The panel as a scene: a string of lights along the top, a bulb for each of
// the twelve gifts and the bonus stations, lit once worked, a heading with
// the certificate earned, the gifts counted and the days left, then a card
// per station in the song's order and a row of the bonus stations after
// them, over a winter village or a snowy background.
//
// A card holds the gift's emoji with the call beside it and the gift under
// them, or, while the station is spotted, where it is. The bands and modes
// worked show over the gift while the pointer rests on the card (a screen
// reader hears them in the card's description). Each card is a button:
// tapping it puts the station in the logging fields.
//
// Cards are as wide as the pane allows from a minimum, as many to a row as
// fit; a pane too short for all of them scrolls.

import type { PanelEnvironment, PanelScene, PanelSceneControl, PanelSceneLayer } from "@ham2k/extension-sdk"
import type { PanelColors } from "@ham2k/lib-panel-themes"
import { themePalette } from "@ham2k/lib-panel-themes"

type Role = { fontFamily: string | null; fontSize: number; scaledFontSize?: number }
export type SceneEnvironment = Pick<PanelEnvironment, "width" | "height"> & {
  typography: Record<"body" | "label" | "title", Role> & { mono?: Role }
  brightness?: "light" | "dark"
  reducedMotion?: boolean
}

/// For a host that sends no environment.
export const FALLBACK_ENVIRONMENT: SceneEnvironment = {
  width: 360,
  height: 480,
  typography: {
    body: { fontFamily: null, fontSize: 14 },
    label: { fontFamily: null, fontSize: 12 },
    title: { fontFamily: null, fontSize: 16 },
  },
}

/// The colors to draw with when the app gives none.
export const FALLBACK_COLORS: PanelColors = themePalette("light")

export interface GiftCard {
  call: string
  emoji: string
  label: string
  worked: boolean
  confirmed: boolean
  /// The bands worked in each mode, "CW 40m, 20m; SSB 15m".
  detail?: string
  /// Where the station is spotted now, "14.245 SSB · 3m".
  spot?: string
  /// What a screen reader says for the card.
  description: string
}

export interface GiftsContent {
  heading: string
  headline: string
  award?: string
  /// What a screen reader says for the award, a link to the certificates.
  awardDescription?: string
  days: GiftCard[]
  bonus: GiftCard[]
}

/// What the panel is drawn with. Every color is opaque `#RRGGBB`, so a
/// layer drawn over a card can match it exactly.
export interface Look {
  festive: boolean
  /// A picture drawn behind everything in place of the background and its
  /// snow, a `data:` URI; the heading and the cards go on plates over it.
  backdrop?: string
  background: [string, string]
  card: string
  cardWorked: string
  ink: string
  muted: string
  heading: string
  green: string
  red: string
  gold: string
  outline: string
  snow: string
  wire: string
  bulbs: string[]
}

/// Holly, berries and gold, on cream by day and under a pine-and-midnight
/// sky by night.
export function festiveLook(brightness: "light" | "dark" = "light"): Look {
  return brightness === "dark"
    ? {
        festive: true,
        background: ["#0d2a1e", "#0b1b2c"],
        card: "#14352a",
        cardWorked: "#1c4a34",
        ink: "#f5efe6",
        muted: "#b6c8bc",
        heading: "#ff6b6b",
        green: "#5fd38a",
        red: "#ff6b6b",
        gold: "#f2c94c",
        outline: "#2f5a46",
        snow: "#ffffff",
        wire: "#3e7a57",
        bulbs: ["#ff5252", "#ffd54f", "#69f0ae", "#64b5f6"],
      }
    : {
        festive: true,
        background: ["#fdf8f0", "#f3e7d6"],
        card: "#fffdf9",
        cardWorked: "#e8f4ea",
        ink: "#2a2522",
        muted: "#6b5e55",
        heading: "#b3261e",
        green: "#1b7a3e",
        red: "#c62828",
        gold: "#b8860b",
        outline: "#e2d3bf",
        snow: "#b7cde0",
        wire: "#2e6b45",
        bulbs: ["#d32f2f", "#f2b400", "#2e7d32", "#1e88e5"],
      }
}

/// The app's own colors, and no decorations.
export function appLook(c: PanelColors): Look {
  return {
    festive: false,
    background: [c.surface, c.surface],
    card: c.surfaceContainer,
    cardWorked: mix(c.surfaceContainer, c.primary, 0.14),
    ink: c.onSurface,
    muted: c.onSurfaceVariant,
    heading: c.onSurface,
    green: c.primary,
    red: c.accent,
    gold: c.primary,
    outline: c.outlineVariant,
    snow: c.surface,
    wire: c.outline,
    bulbs: [c.primary],
  }
}

/// [a] with [share] of [b] laid over it.
export function mix(a: string, b: string, share: number): string {
  const channel = (hex: string, at: number) => parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16)
  return `#${[0, 1, 2].map((at) => Math.round(channel(a, at) * (1 - share) + channel(b, at) * share).toString(16).padStart(2, "0")).join("")}`
}

const PAD = 10
const GAP = 8
const INSET = 8
const MIN_CARD = 128
const ICON = 18
const LIGHTS = 34
/// How much of a plate's color covers a backdrop picture.
const PLATE = 0.88
/// The tint a card takes under the pointer.
const HOVER_TINT = 0.07

/// Roughly how wide a line of text runs in the app's sans-serif font: the
/// app measures nothing for a scene, so lines are broken on estimates.
export function textWidth(text: string, size: number): number {
  let ems = 0
  for (const char of text) {
    if (/[0-9]/.test(char)) ems += 0.57
    else if (/[MW]/.test(char)) ems += 0.89
    else if (/[A-Z]/.test(char)) ems += 0.65
    else if (/[ijl]/.test(char)) ems += 0.25
    else if (/[frt]/.test(char)) ems += 0.35
    else if (/[mw]/.test(char)) ems += 0.88
    else if (/[a-z]/.test(char)) ems += 0.55
    else if (char === " ") ems += 0.26
    else ems += 0.6
  }
  return Math.ceil(ems * size)
}

/// [literal] in lines no wider than [width], word by word, at most [most]
/// of them. A text layer is one line, cut short with an ellipsis, so the
/// last keeps whatever is left.
export function wrapLines(literal: string, size: number, width: number, most: number): string[] {
  const lines: string[] = []
  let line = ""
  for (const word of literal.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word
    if (!line || textWidth(longer, size) * 1.08 <= width) line = longer
    else {
      lines.push(line)
      line = word
    }
  }
  if (line) lines.push(line)
  if (lines.length <= most) return lines
  return [...lines.slice(0, most - 1), lines.slice(most - 1).join(" ")]
}

/// The bands worked, a mode to a line, on at most [most] lines.
export function detailLines(detail: string, most: number): string[] {
  const modes = detail.split("; ")
  if (modes.length <= most) return modes
  return [...modes.slice(0, most - 1), modes.slice(most - 1).join("; ")]
}

const svg = (width: number, height: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`

/// How many cards to a row, and how wide each, in a pane [width] wide.
export function cardGrid(width: number): { columns: number; cardWidth: number } {
  const inner = Math.max(MIN_CARD, width - 2 * PAD)
  const columns = Math.max(1, Math.floor((inner + GAP) / (MIN_CARD + GAP)))
  return { columns, cardWidth: Math.floor((inner - (columns - 1) * GAP) / columns) }
}

/// The same scatter for the same pane, render after render.
function scatter(seed: number) {
  let state = seed >>> 0 || 1
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

/// A six-armed snowflake of radius [r] at [x],[y].
function snowflake(x: number, y: number, r: number, color: string, opacity: number): string {
  const arms = [0, 60, 120]
    .map((degrees) => {
      const dx = r * Math.cos((degrees * Math.PI) / 180)
      const dy = r * Math.sin((degrees * Math.PI) / 180)
      return `M${(x - dx).toFixed(1)} ${(y - dy).toFixed(1)}L${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}`
    })
    .join("")
  return `<path d="${arms}" stroke="${color}" stroke-width="${r > 4 ? 1.2 : 1}" stroke-linecap="round" opacity="${opacity.toFixed(2)}"/>`
}

/// A bulb hanging from [x],[y]: its cap, and the glass under it. A lit one
/// glows, with a glint on its glass; an unlit one is outlined, so it shows
/// against a dark sky.
function bulb(x: number, y: number, color: string, lit: boolean): string {
  const cy = y + 12
  return lit
    ? `<circle cx="${x}" cy="${cy}" r="${BULB_HALF - 1}" fill="${color}" opacity="0.28"/>` +
        `<circle cx="${x}" cy="${cy}" r="8" fill="${color}" opacity="0.45"/>` +
        `<rect x="${x - 3}" y="${y}" width="6" height="5" rx="1.2" fill="${BULB_CAP}"/>` +
        `<ellipse cx="${x}" cy="${cy}" rx="5.4" ry="7.6" fill="${color}"/>` +
        `<ellipse cx="${x - 1.8}" cy="${cy - 3}" rx="1.4" ry="2.4" fill="#ffffff" opacity="0.75"/>`
    : `<rect x="${x - 3}" y="${y}" width="6" height="5" rx="1.2" fill="${BULB_CAP}" opacity="0.7"/>` +
        `<ellipse cx="${x}" cy="${cy}" rx="5.4" ry="7.6" fill="${color}" fill-opacity="0.55" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1"/>`
}

/// Half a lit bulb's layer, glow included.
const BULB_HALF = 13
/// A bulb's brass cap.
const BULB_CAP = "#c9a85a"
/// The bonus stations' bulbs: warm white, apart from the gifts' colors.
const BONUS_BULB = "#fff1c2"

export function giftsScene(content: GiftsContent, env: SceneEnvironment, look: Look): PanelScene {
  const { width } = env
  const { body, label, title } = env.typography
  const scaled = (role: Role) => role.scaledFontSize ?? role.fontSize
  const lineOf = (role: Role) => Math.ceil(scaled(role) * 1.35)
  const font = (role: Role) => (role.fontFamily ? { fontFamily: role.fontFamily } : {})
  const mono: Role = { ...body, fontFamily: env.typography.mono?.fontFamily ?? body.fontFamily }
  const inner = Math.max(MIN_CARD, width - 2 * PAD)
  const motion = !env.reducedMotion

  const layers: PanelSceneLayer[] = []
  const controls: PanelSceneControl[] = []
  const text = (
    id: string,
    x: number,
    y: number,
    w: number,
    role: Role,
    literal: string,
    color: string,
    extra: { bold?: boolean; align?: "start" | "center" | "end"; size?: number; height?: number; when?: PanelSceneLayer["when"] } = {},
  ) =>
    layers.push({
      id,
      x,
      y,
      width: Math.max(1, w),
      height: extra.height ?? lineOf(role),
      text: { literal, size: extra.size ?? role.fontSize, color, ...(extra.bold ? { fontWeight: 700 } : {}), ...(extra.align ? { align: extra.align } : {}), ...font(role) },
      ...(extra.when ? { when: extra.when } : {}),
    })

  // Along the top, a string of lights with a bulb for each of the twelve
  // gifts and then each bonus station, lit once worked; a lit bulb twinkles
  // at its own pace.
  let art = ""
  const strung = [...content.days.map((gift, index) => ({ gift, color: look.bulbs[index % look.bulbs.length] })), ...content.bonus.map((gift) => ({ gift, color: BONUS_BULB }))]
  const step = width / strung.length
  let wire = "M0 4"
  strung.forEach((_, index) => {
    wire += ` Q${((index + 0.5) * step).toFixed(1)} 18 ${((index + 1) * step).toFixed(1)} 4`
  })
  art += `<path d="${wire}" fill="none" stroke="${look.wire}" stroke-width="2.2"/>`
  const unlit = mix(look.outline, look.muted, 0.45)
  strung.forEach(({ gift, color }, index) => {
    const x = Math.round((index + 0.5) * step)
    if (!gift.worked) {
      art += bulb(x, 9, unlit, false)
      return
    }
    // Kept inside the pane, the bulb drawn where the wire is.
    const left = Math.min(Math.max(0, x - BULB_HALF), width - 2 * BULB_HALF)
    layers.push({
      id: `light-${index}`,
      x: left,
      y: 0,
      width: 2 * BULB_HALF,
      height: LIGHTS,
      svg: svg(2 * BULB_HALF, LIGHTS, bulb(x - left, 9, color, true)),
      ...(motion && look.festive ? { pulse: { periodMs: 1300 + ((index * 433) % 1700), minOpacity: 0.7 } } : {}),
    })
  })
  let y = LIGHTS

  // The heading, with the certificate at its right.
  y += PAD - 2
  const headingTop = y
  // The certificate is a link to who issues it: underlined, marked as
  // opening a page, and a button over both.
  const linkIcon = Math.ceil(scaled(label))
  const awardText = content.award ? Math.ceil(textWidth(content.award, scaled(label)) * 1.08) : 0
  const awardWidth = content.award ? Math.min(Math.ceil(inner / 2), awardText + 2 + linkIcon) : 0
  if (content.award) {
    const awardX = width - PAD - awardWidth
    const awardY = y + (lineOf(title) - lineOf(label)) / 2
    const textRight = width - PAD - linkIcon - 2
    text("award", awardX, awardY, textRight - awardX, label, content.award, look.green, { bold: true, align: "end" })
    // The estimate runs a little long on purpose, for laying out; an
    // underline that long would run past the word.
    const underline = Math.min(Math.round(awardText / 1.08), textRight - awardX)
    layers.push({ id: "award-underline", x: textRight - underline, y: awardY + lineOf(label) - 2, width: underline, height: 1, svg: svg(underline, 1, `<rect width="${underline}" height="1" fill="${look.green}"/>`) })
    layers.push({ id: "award-link", x: width - PAD - linkIcon, y: awardY + (lineOf(label) - linkIcon) / 2, width: linkIcon, height: linkIcon, icon: { name: "open-in-new", color: look.green } })
    controls.push({ id: "certificate", kind: "button", label: content.awardDescription ?? content.award, event: "certificate", x: awardX, y: awardY - 2, width: awardWidth, height: lineOf(label) + 4 })
  }
  text("heading", PAD, y, inner - (awardWidth ? awardWidth + GAP : 0), title, content.heading, look.heading, { bold: true })
  y += lineOf(title)
  text("headline", PAD, y, inner, body, content.headline, look.muted, { align: "center" })
  y += lineOf(body) + GAP
  const plate = look.backdrop ? ` fill-opacity="${PLATE}"` : ""
  if (look.backdrop) {
    art += `<rect x="${PAD - 6}" y="${headingTop - 4}" width="${inner + 12}" height="${y - GAP - headingTop + 8}" rx="10" fill="${look.card}"${plate}/>`
  }

  const cardsTop = y
  const { columns, cardWidth } = cardGrid(width)
  const emojiSize = Math.round(body.fontSize * 1.6)
  const headRow = Math.max(Math.ceil(scaled(body) * 1.6 * 1.25), lineOf(body))
  const cardHeight = INSET + headRow + 2 * lineOf(label) + INSET - 2
  const textWidthInCard = cardWidth - 2 * INSET
  let hover = 0

  const card = (gift: GiftCard, x: number, top: number) => {
    hover += 1
    const id = gift.call
    const shown = { value: "hover", is: hover }
    const hidden = { ...shown, not: true }
    const fill = gift.worked ? look.cardWorked : look.card
    const stroke = gift.spot ? look.red : gift.worked ? look.green : look.outline
    art += `<rect x="${x + 0.75}" y="${top + 0.75}" width="${cardWidth - 1.5}" height="${cardHeight - 1.5}" rx="10" fill="${fill}"${plate} stroke="${stroke}" stroke-width="${gift.spot ? 2 : 1}"/>`
    if (look.festive && !gift.worked) {
      // Still wrapped: a ribbon down the card's right side, tied in a bow.
      const rx = x + cardWidth - 14
      art += `<rect x="${rx - 3}" y="${top + 1}" width="6" height="${cardHeight - 2}" fill="${look.red}" opacity="0.28"/>`
      art += `<ellipse cx="${rx - 5}" cy="${top + 6}" rx="5" ry="3" fill="none" stroke="${look.red}" stroke-width="1.6" opacity="0.6" transform="rotate(-25 ${rx - 5} ${top + 6})"/>`
      art += `<ellipse cx="${rx + 5}" cy="${top + 6}" rx="5" ry="3" fill="none" stroke="${look.red}" stroke-width="1.6" opacity="0.6" transform="rotate(25 ${rx + 5} ${top + 6})"/>`
      art += `<circle cx="${rx}" cy="${top + 7}" r="2" fill="${look.red}" opacity="0.7"/>`
    }
    layers.push({
      id: `${id}-hover`,
      x,
      y: top,
      width: cardWidth,
      height: cardHeight,
      svg: svg(cardWidth, cardHeight, `<rect width="${cardWidth}" height="${cardHeight}" rx="10" fill="${look.ink}" fill-opacity="${HOVER_TINT}"/>`),
      when: shown,
    })

    // The emoji, the call beside it, and the marks at the right.
    const rowY = top + INSET
    const emojiWidth = Math.ceil(scaled(body) * 1.6 * 1.25)
    text(`${id}-emoji`, x + INSET, rowY, emojiWidth, body, gift.emoji, look.ink, { size: emojiSize, height: headRow })
    let iconX = x + cardWidth - INSET - ICON
    const iconY = rowY + (headRow - ICON) / 2
    if (gift.worked) {
      layers.push({ id: `${id}-check`, x: iconX, y: iconY, width: ICON, height: ICON, icon: { name: gift.confirmed ? "check-decagram" : "check-circle", color: gift.confirmed ? look.gold : look.green } })
      iconX -= ICON + 2
    }
    if (gift.spot) {
      layers.push({
        id: `${id}-on-air`,
        x: iconX,
        y: iconY,
        width: ICON,
        height: ICON,
        icon: { name: "access-point", color: look.red },
        ...(motion ? { pulse: { periodMs: 1600, minOpacity: 0.35 } } : {}),
      })
      iconX -= ICON + 2
    }
    const callX = x + INSET + emojiWidth + 4
    text(`${id}-call`, callX, rowY + (headRow - lineOf(body)) / 2, iconX + ICON - callX, mono, gift.call, look.ink, { bold: true })

    // The gift, or where the station is on the air under its first line.
    const labelY = rowY + headRow
    const lines = gift.spot ? [gift.label] : wrapLines(gift.label, scaled(label), textWidthInCard, 2)
    lines.forEach((line, index) => {
      text(`${id}-label${index ? `-${index}` : ""}`, x + INSET, labelY + index * lineOf(label), textWidthInCard, label, line, look.muted, gift.detail ? { when: hidden } : {})
    })
    if (gift.spot) text(`${id}-spot`, x + INSET, labelY + lineOf(label), textWidthInCard, label, gift.spot, look.red, { bold: true, ...(gift.detail ? { when: hidden } : {}) })

    // Under the pointer, the bands and modes worked in place of the gift.
    if (gift.detail) {
      detailLines(gift.detail, 2).forEach((line, index) => {
        text(`${id}-detail${index ? `-${index}` : ""}`, x + INSET, labelY + index * lineOf(label), textWidthInCard, label, line, look.green, { bold: true, when: shown })
      })
    }

    controls.push({ id: `card-${id}`, kind: "button", label: gift.description, event: "pick", x, y: top, width: cardWidth, height: cardHeight, hoverSet: { value: "hover", to: hover } })
  }

  const cards = (gifts: GiftCard[]) => {
    gifts.forEach((gift, index) => {
      const column = index % columns
      const row = Math.floor(index / columns)
      card(gift, PAD + column * (cardWidth + GAP), y + row * (cardHeight + GAP))
    })
    y += Math.ceil(gifts.length / columns) * (cardHeight + GAP)
  }

  // The bonus stations on a row of their own after the twelve.
  cards(content.days)
  cards(content.bonus)

  const height = Math.max(env.height, Math.ceil(y - GAP + PAD))
  let backdrop = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${look.background[0]}"/><stop offset="1" stop-color="${look.background[1]}"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#sky)"/>`
  if (look.festive && !look.backdrop) {
    const random = scatter(width * 7919 + height)
    const flakes = Math.min(90, Math.round((width * height) / 7000))
    // None behind the heading, where a flake would cross its text.
    for (let at = 0; at < flakes; at++) backdrop += snowflake(random() * width, cardsTop + random() * (height - cardsTop), 2.5 + random() * 4.5, look.snow, 0.35 + random() * 0.45)
  }
  layers.unshift(
    look.backdrop
      ? { id: "background", x: 0, y: 0, width, height, image: look.backdrop, fit: "cover" }
      : { id: "background", x: 0, y: 0, width, height, svg: svg(width, height, backdrop) },
    { id: "cards", x: 0, y: 0, width, height, svg: svg(width, height, art) },
  )
  return {
    version: 1,
    width,
    height,
    values: { hover: 0, ...(height > env.height ? { scroll: 0 } : {}) },
    layers,
    controls,
    ...(height > env.height ? { scroll: { value: "scroll" } } : {}),
  }
}
