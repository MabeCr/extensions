// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// The pane as a laid-out scene: the band and region dropdowns over the map, a line saying how many stations there are, the map,
// and under it who is picked and the button to log them. The map is the app's own map control (extension API 25): a real map that
// the operator drags and pinches, which the app redraws with no call back to the extension. Each station is a marker on it, colored
// by band, that sends `pick` when it is tapped.

import type { PanelScene, PanelSceneControl } from "@ham2k/extension-sdk"

import { MAX_ZOOM, REGIONS } from "./geo.ts"
import type { Camera, Size } from "./geo.ts"
import { BAND_COLORS, BANDS } from "./spots.ts"
import type { MapSpot } from "./spots.ts"

export const PAD = 8
export const GAP = 6
export const DROPDOWN_HEIGHT = 56
export const BUTTON_HEIGHT = 44
export const BAND_WIDTH = 124

/// The map takes up to 4,096 markers; this many stations, the newest, is plenty and keeps a phone quick.
export const MAX_DOTS = 1000

/// What one line of the host's own text takes, with the operator's text scaling.
export interface Lines {
  label: number
  body: number
}

export const DEFAULT_LINES: Lines = { label: 18, body: 20 }

export function linesOf(environment: { typography?: { label?: { scaledFontSize: number }; body?: { scaledFontSize: number } } } | undefined): Lines {
  const line = (face: { scaledFontSize: number } | undefined, fallback: number) => (face && face.scaledFontSize > 0 ? Math.ceil(face.scaledFontSize * 1.4) : fallback)
  return { label: line(environment?.typography?.label, DEFAULT_LINES.label), body: line(environment?.typography?.body, DEFAULT_LINES.body) }
}

/// About how much of the pane the map gets: all of it but the controls over and under it. Only used to pick a zoom that fits a
/// region; the layout itself gives the map whatever is left.
export function mapSizeOf(pane: Size, lines: Lines): Size {
  const over = PAD + DROPDOWN_HEIGHT + GAP + lines.label + GAP
  const under = GAP + lines.body * 2 + GAP + BUTTON_HEIGHT + PAD
  return { width: Math.max(80, pane.width - 2 * PAD), height: Math.max(80, pane.height - over - under) }
}

/// What the app draws under the stations. Every pan and zoom redraws it all on a phone, and the state and province lines, the grid
/// of latitude and longitude and the night shading are what make that slow, so by default they are left out: the coast and the
/// country borders show the way. `full` puts them back. (The same choice as Satellite Info's map.)
export const MAP_UNDER_FAST = { grayline: false, divisions: "#00000000", graticule: "#00000000" }
export const MAP_UNDER_FULL = { grayline: true }

export interface MapModel {
  lines: Lines
  /// The stations to draw, newest first, and the one picked.
  spots: MapSpot[]
  selected: string
  band: string
  region: string
  /// Where the view is: the operator's own, kept from their last pan and zoom, or where the map opens.
  camera: Camera
  /// The operator's place, a marker of its own, when the operation has a grid.
  home?: { lat: number; lon: number }
  full: boolean
  summary: string
  /// Two lines: who is picked and what they are on, and where they are and when.
  details: [string, string]
  /// The button that puts the station in the log.
  logLabel: string
  canLog: boolean
}

export const MAP_ID = "map"
export const DOT_PREFIX = "dot:"

/// `#RRGGBB` with an alpha in front, for a station already worked: there to be seen, and not what the operator is looking for.
export const faded = (color: string, alpha = "55"): string => (/^#[0-9a-f]{6}$/i.test(color) ? `#${alpha}${color.slice(1)}` : color)

const styleOf = (band: string): string => (band in BAND_COLORS ? band : "other")

export function mapControl(m: MapModel): PanelSceneControl {
  const styles: Record<string, Record<string, unknown>> = {}
  for (const [band, fill] of Object.entries(BAND_COLORS)) styles[band] = { fill, color: "#000000", width: 1, radius: [[0, 4], [6, 7]] }
  styles.picked = { color: "#FFFFFF", width: 3, radius: [[0, 7], [6, 10]], casing: "#000000" }
  styles.home = { fill: "#FFFFFF", color: "#000000", width: 2, radius: [[0, 4], [6, 6]] }

  // The newest are drawn last, on top where they overlap, and the station picked over all of them.
  const shown = m.spots.slice(0, MAX_DOTS).reverse()
  const picked = shown.find((s) => s.call === m.selected)
  const markers = [
    ...(m.home ? [{ id: "home", lat: m.home.lat, lon: m.home.lon, style: "home" }] : []),
    ...shown
      .filter((s) => s !== picked)
      .map((s) => ({ id: DOT_PREFIX + s.call, lat: s.lat, lon: s.lon, style: styleOf(s.band), event: "pick", ...(s.worked ? { fill: faded(BAND_COLORS[styleOf(s.band)]) } : {}) })),
    ...(picked ? [{ id: DOT_PREFIX + picked.call, lat: picked.lat, lon: picked.lon, style: "picked", fill: BAND_COLORS[styleOf(picked.band)], event: "pick" }] : []),
  ]

  return {
    id: MAP_ID,
    kind: "map",
    label: "Spot map",
    event: "map",
    projection: "mercator",
    home: { lat: m.camera.lat, lon: m.camera.lon },
    zoom: { min: 0, max: MAX_ZOOM, initial: m.camera.zoom },
    map: m.full ? MAP_UNDER_FULL : MAP_UNDER_FAST,
    styles,
    markers,
  } as PanelSceneControl
}

export function buildScene(m: MapModel): PanelScene {
  const controls: PanelSceneControl[] = [
    {
      id: "band",
      kind: "nativeDropdown",
      label: "Band",
      value: "band",
      event: "filter",
      options: [{ label: "All bands", value: "all" }, ...BANDS.map((b) => ({ label: b, value: b }))],
    },
    {
      id: "region",
      kind: "nativeDropdown",
      label: "Region",
      value: "region",
      event: "region",
      placeholder: "Custom view",
      options: REGIONS.map((r) => ({ label: r.label, value: r.value })),
    },
    { id: "summary", kind: "nativeText", label: "Stations shown", value: "summary", style: "label", align: "start" },
    mapControl(m),
    // The app sets a text control on one line, so the details are two of them.
    { id: "details", kind: "nativeText", label: "Selected station", value: "details", align: "start" },
    { id: "where", kind: "nativeText", label: "Where and when", value: "where", style: "label", align: "start" },
    { id: "log", kind: "nativeButton", label: m.logLabel, icon: "book-plus", variant: "filled", event: "log", disabled: !m.canLog },
  ]

  return {
    version: 1,
    width: 360,
    height: 560,
    values: {},
    strings: stringsOf(m),
    layers: [],
    controls,
    layout: {
      column: [
        { row: [{ control: "band", width: BAND_WIDTH }, { control: "region", flex: 1 }], spacing: PAD, crossAxisAlignment: "center", height: DROPDOWN_HEIGHT },
        { control: "summary" },
        { control: MAP_ID, flex: 1 },
        { control: "details" },
        { control: "where" },
        { control: "log", height: BUTTON_HEIGHT },
      ],
      padding: PAD,
      spacing: GAP,
      crossAxisAlignment: "stretch",
    },
  }
}

/// The scene's words, which an event's answer sends back as they are now.
export const stringsOf = (m: MapModel): Record<string, string> => ({ band: m.band, region: m.region, summary: m.summary, details: m.details[0], where: m.details[1] })
