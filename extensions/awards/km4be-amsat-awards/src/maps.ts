// Maps for the panel, drawn as SVG and shown in its markdown as a `data:`
// image (a markdown panel draws `data:` images and fetches nothing). Each
// cell is coloured by the best level its line reached: confirmed, worked but
// waiting on a QSL, or still to go.
//
// - states, areas: a tile map, one square per state (and per Canadian call
//   area for the achievement awards), laid out roughly where each one is.
// - gridmaster: the 488 grids at their real longitude and latitude, which
//   draws the contiguous US by itself.
// - theirGrids, ourGrids: the grids worked or operated from, over the
//   region they cover (the contiguous US at the least), field lines and
//   labels behind them.
// - continents: six tiles.

import type { ClaimLevel, ClaimSlot } from "@ham2k/extension-sdk"

import type { MapKind } from "./awards.ts"
import { CONTINENT_NAMES } from "./common.ts"
import { GRIDMASTER_GRIDS } from "./grids.ts"

/// Colours that read on a light or a dark pane.
const FILL = { confirmed: "#2e9d4f", worked: "#e0a028", none: "#8a8a8a" }
const NONE_OPACITY = 0.22
const TEXT = "#8a8a8a"

type Status = "confirmed" | "worked" | "none"

function statusOf(level: ClaimLevel | undefined): Status {
  return level == null ? "none" : level === "worked" ? "worked" : "confirmed"
}

/// The best level per ref, from the mixed lines (or any line, for an award
/// that keeps only per-mode lines).
function levels(slots: ClaimSlot[]): Map<string, ClaimLevel> {
  const rank: Record<ClaimLevel, number> = { worked: 0, confirmed: 1, verified: 2 }
  const best = new Map<string, ClaimLevel>()
  for (const slot of slots) {
    const had = best.get(slot.ref)
    if (!had || rank[slot.level] > rank[had]) best.set(slot.ref, slot.level)
  }
  return best
}

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function rect(x: number, y: number, w: number, h: number, status: Status, rx = 0): string {
  const opacity = status === "none" ? ` fill-opacity="${NONE_OPACITY}"` : ""
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${FILL[status]}"${opacity}/>`
}

function label(x: number, y: number, text: string, size: number, color = "#ffffff", weight = "bold"): string {
  return `<text x="${x}" y="${y}" font-size="${size}" font-family="sans-serif" font-weight="${weight}" fill="${color}" text-anchor="middle" dominant-baseline="central">${esc(text)}</text>`
}

function svg(width: number, height: number, body: string[]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body.join("")}</svg>`
}

// ─── Tile maps ──────────────────────────────────────────────────────────────

/// [column, row] per state, roughly where it is.
const STATE_TILES: Record<string, [number, number]> = {
  AK: [0, 0], ME: [10, 0],
  WI: [5, 1], VT: [9, 1], NH: [10, 1],
  WA: [0, 2], ID: [1, 2], MT: [2, 2], ND: [3, 2], MN: [4, 2], IL: [5, 2], MI: [6, 2], NY: [8, 2], MA: [9, 2],
  OR: [0, 3], NV: [1, 3], WY: [2, 3], SD: [3, 3], IA: [4, 3], IN: [5, 3], OH: [6, 3], PA: [7, 3], NJ: [8, 3], CT: [9, 3], RI: [10, 3],
  CA: [0, 4], UT: [1, 4], CO: [2, 4], NE: [3, 4], MO: [4, 4], KY: [5, 4], WV: [6, 4], VA: [7, 4], MD: [8, 4], DE: [9, 4],
  AZ: [1, 5], NM: [2, 5], KS: [3, 5], AR: [4, 5], TN: [5, 5], NC: [6, 5], SC: [7, 5], DC: [8, 5],
  OK: [3, 6], LA: [4, 6], MS: [5, 6], AL: [6, 6], GA: [7, 6],
  HI: [0, 7], TX: [3, 7], FL: [8, 7],
}

/// Canada's call areas, in two rows above the states.
const CANADA_TILES: Record<string, [number, number]> = {
  VY1: [0, 0], VE8: [1, 0], VY0: [3, 0], VO2: [8, 0], VO1: [10, 0],
  VE7: [0, 1], VE6: [1, 1], VE5: [2, 1], VE4: [3, 1], VE3: [6, 1], VE2: [8, 1], VE9: [9, 1], VY2: [10, 1], VE1: [11, 1],
}

const TILE = 38
const GAP = 3

function tileMap(have: Map<string, ClaimLevel>, withCanada: boolean, withDC: boolean, dxCount?: { worked: number; confirmed: number }): string {
  const body: string[] = []
  const top = withCanada ? 2 * (TILE + GAP) + 14 : 0
  const cell = (col: number, row: number, y0: number, name: string, ref: string) => {
    const x = col * (TILE + GAP)
    const y = y0 + row * (TILE + GAP)
    const status = statusOf(have.get(ref))
    body.push(rect(x, y, TILE, TILE, status, 4), label(x + TILE / 2, y + TILE / 2, name, name.length > 2 ? 11 : 13, status === "none" ? TEXT : "#ffffff"))
  }
  if (withCanada) for (const [area, [col, row]] of Object.entries(CANADA_TILES)) cell(col, row, 0, area, `CA-${area}`)
  for (const [state, [col, row]] of Object.entries(STATE_TILES)) {
    if (state === "DC" && !withDC) continue
    cell(col, row, top, state, withCanada ? `US-${state}` : state)
  }
  const width = 12 * (TILE + GAP)
  let height = top + 8 * (TILE + GAP)
  if (dxCount) {
    body.push(label(width / 2, height + 10, `+ ${dxCount.worked} other DXCC entities worked, ${dxCount.confirmed} confirmed`, 13, TEXT, "normal"))
    height += 24
  }
  return svg(width, height, body)
}

function continentMap(have: Map<string, ClaimLevel>): string {
  const layout: Record<string, [number, number]> = { NA: [0, 0], EU: [1, 0], AS: [2, 0], SA: [0, 1], AF: [1, 1], OC: [2, 1] }
  const w = 120
  const h = 56
  const body: string[] = []
  for (const [code, [col, row]] of Object.entries(layout)) {
    const x = col * (w + 6)
    const y = row * (h + 6)
    const status = statusOf(have.get(code))
    body.push(rect(x, y, w, h, status, 8), label(x + w / 2, y + h / 2, CONTINENT_NAMES[code]!, 12, status === "none" ? TEXT : "#ffffff"))
  }
  return svg(3 * (w + 6), 2 * (h + 6), body)
}

// ─── Grid maps ──────────────────────────────────────────────────────────────

const LETTERS = "ABCDEFGHIJKLMNOPQR"

/// The south-west corner of a 4-character grid, in degrees.
export function gridCorner(grid: string): { lon: number; lat: number } {
  const g = grid.toUpperCase()
  return {
    lon: LETTERS.indexOf(g[0]!) * 20 - 180 + Number(g[2]) * 2,
    lat: LETTERS.indexOf(g[1]!) * 10 - 90 + Number(g[3]),
  }
}

/// Grids drawn at their place: `fixed` always (GridMaster's 488, coloured
/// by level), and every worked one. The view covers the contiguous US at the
/// least, grown to take in every grid drawn.
function gridMap(have: Map<string, ClaimLevel>, fixed: Iterable<string> | undefined, snapToFields = false): string {
  const fixedSet = new Set(fixed ?? [])
  const grids = new Set([...fixedSet, ...have.keys()].filter((grid) => /^[A-R]{2}[0-9]{2}$/.test(grid)))
  let west = -126
  let east = -64
  let south = 24
  let north = 50
  for (const grid of grids) {
    const { lon, lat } = gridCorner(grid)
    west = Math.min(west, lon)
    east = Math.max(east, lon + 2)
    south = Math.min(south, lat)
    north = Math.max(north, lat + 1)
  }
  // Beyond the US, whole fields, so every field drawn is named in full.
  if (snapToFields && (west < -126 || east > -64 || south < 24 || north > 50)) {
    west = Math.floor(west / 20) * 20
    east = Math.ceil(east / 20) * 20
    south = Math.floor(south / 10) * 10
    north = Math.ceil(north / 10) * 10
  }
  // A cell 2° wide and 1° high, drawn about 1.6 to 1 as it is at 40°N.
  const maxWidth = 700
  const cellW = Math.max(3, Math.min(22, Math.floor(maxWidth / ((east - west) / 2))))
  const cellH = Math.max(2, Math.round(cellW / 1.6))
  const width = ((east - west) / 2) * cellW
  const height = (north - south) * cellH
  const x = (lon: number) => ((lon - west) / 2) * cellW
  const y = (lat: number) => (north - lat) * cellH

  const body: string[] = []
  // Field lines and names, behind everything.
  for (let lon = Math.ceil(west / 20) * 20; lon <= east; lon += 20) body.push(`<line x1="${x(lon)}" y1="0" x2="${x(lon)}" y2="${height}" stroke="${TEXT}" stroke-opacity="0.35" stroke-width="1"/>`)
  for (let lat = Math.ceil(south / 10) * 10; lat <= north; lat += 10) body.push(`<line x1="0" y1="${y(lat)}" x2="${width}" y2="${y(lat)}" stroke="${TEXT}" stroke-opacity="0.35" stroke-width="1"/>`)
  for (let lon = Math.floor(west / 20) * 20; lon < east; lon += 20) {
    for (let lat = Math.floor(south / 10) * 10; lat < north; lat += 10) {
      const field = `${LETTERS[(lon + 180) / 20]}${LETTERS[(lat + 90) / 10]}`
      const cx = x(Math.max(lon, west) + Math.min(20, east - Math.max(lon, west)) / 2)
      const cy = y(Math.max(lat, south) + Math.min(10, north - Math.max(lat, south)) / 2)
      body.push(label(cx, cy, field, Math.max(10, Math.min(28, cellW * 1.4)), TEXT, "normal").replace("<text ", `<text fill-opacity="0.3" `))
    }
  }
  for (const grid of grids) {
    const { lon, lat } = gridCorner(grid)
    const status = statusOf(have.get(grid))
    body.push(rect(x(lon) + 0.5, y(lat + 1) + 0.5, cellW - 1, cellH - 1, status))
  }
  return svg(Math.ceil(width), Math.ceil(height), body)
}

// ─── Entry point ────────────────────────────────────────────────────────────

export function mapSvg(kind: MapKind, slots: ClaimSlot[], options: { homeGrid?: string } = {}): string {
  let have = levels(slots)
  if (kind === "ourGrids" && options.homeGrid) {
    const home = options.homeGrid.slice(0, 4).toUpperCase()
    have = new Map([...have].filter(([grid]) => grid !== home))
  }
  switch (kind) {
    case "states":
      return tileMap(have, false, false)
    case "areas": {
      const dx = [...have].filter(([ref]) => ref.startsWith("DX-"))
      return tileMap(have, true, true, { worked: dx.length, confirmed: dx.filter(([, level]) => level !== "worked").length })
    }
    case "continents":
      return continentMap(have)
    case "gridmaster":
      return gridMap(new Map([...have].filter(([grid]) => GRIDMASTER_GRIDS.has(grid))), GRIDMASTER_GRIDS)
    case "theirGrids":
    case "ourGrids":
      return gridMap(have, undefined, true)
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/// Base64 of a string's UTF-8 bytes, with no reliance on `btoa`, which the
/// extension sandbox may not have.
export function base64(text: string): string {
  const bytes: number[] = []
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63))
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
  }
  let out = ""
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1], bytes[i + 2]]
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]! + (b == null ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!) + (c == null ? "=" : B64[c & 63]!)
  }
  return out
}

/// The map as a markdown image, sized to its own width and height.
export function mapMarkdown(kind: MapKind, slots: ClaimSlot[], options: { homeGrid?: string } = {}): string {
  const doc = mapSvg(kind, slots, options)
  const [, w, h] = /width="(\d+)" height="(\d+)"/.exec(doc) ?? []
  return `![Map](data:image/svg+xml;base64,${base64(doc)}${w && h ? `#${w}x${h}` : ""})`
}
