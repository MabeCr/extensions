// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// One pass in detail: when it rises, peaks and sets, where it goes across the
// sky, and what to tune to. Two tabs of a small screen, since a scene cannot
// scroll: the Sky (plot and times) and the Radio (frequencies and Doppler).

import type { CoverageMode } from "./coverage.ts"
import type { Room } from "./wrap.ts"
import type { PanelSceneControl, PanelSceneLayer } from "@ham2k/extension-sdk"

import type { Satellite } from "./data.ts"
import { compass, lookAt, satrecFromOmm, wholePass } from "./orbit.ts"
import type { Observer, Pass } from "./orbit.ts"
import { clock, countdown } from "./passes.ts"
import { freqText } from "./doppler.ts"
import { liveDoppler, RADIO_LINES, radioLines, shiftText } from "./radio.ts"
import type { LiveShift } from "./radio.ts"
import { placeLabels } from "./labels.ts"
import { passMap, pickedText, pickHint, pickOnTrack } from "./map.ts"
import type { Box, Disc } from "./labels.ts"
import { arrowSpot, compassLayers, DEFAULT_SKY_COLORS, DOT_RADIUS, ELEVATION_BOX, elevationText, HEADING_BOX, headingText, liveSpot, READOUT_BOXES, satelliteLayer, SCRUB_BOX, SKY_SIZE, skySvg, skyTrack, skyXY } from "./sky.ts"
import { buildScrub, hideWhileScrubbing } from "./scrub.ts"
import type { Scrub } from "./scrub.ts"
import type { SkyLook } from "./sky.ts"
import type { SkyColors } from "./sky.ts"
import type { TrackingView } from "./tracking.ts"

export type Tab = "sky" | "map" | "radio" | "report"

export interface DetailModel {
  title: string
  tab: Tab
  utc: boolean
  /// Rise, peak and set, a line each, to the second, with the time to or since each if asked for.
  times: string[]
  /// What AMSAT's status reports say of the satellite: the verdict, then the latest report.
  status: string[]
  /// The radio page, padded to `RADIO_LINES`.
  radio: string[]
  /// How many characters of a line fit across the Radio page, monospaced and not; absent, nothing is wrapped (wrap.ts).
  /// And how tall a line of each is, with the operator's text scaling, for laying the page out so that it scrolls.
  columns?: Room
  /// Whether the satellite is above the horizon right now, and so on the plot as well as in its path.
  underWay: boolean
  /// Whether the scene is laid out tightly, for a small pane.
  compact: boolean
  /// The size of the pane, when the host says; the sky plot is made as large as it allows.
  pane?: { width: number; height: number }
  /// How much of that the plot takes, as a percent: 100 unless the operator has asked for less.
  skyPercent?: number
  /// The slider over the plot that scrubs along the pass, and what it draws; null with no orbit to work from.
  scrub: Scrub | null
  /// The pass on a map of the world, on the Map tab; absent on the others, or with no orbit.
  map?: PanelSceneControl
  /// The line under the map: the moment picked on the track, or how to pick one.
  mapPick?: string
  /// How the teal area of who can work you is drawn on the map.
  mapCoverage?: CoverageMode
  /// Doppler tracking, as the page shows it; absent where the panel has not looked.
  tracking?: TrackingView
  /// The sky plot, with the compass letters, the times of rise, peak and set, and, while it is
  /// under way, the satellite's elevation and heading in the bottom left corner and the Doppler shift at the top.
  sky: {
    svg: string
    /// The satellite where it is now, over the plot, while it is up.
    satellite?: PanelSceneLayer
    compass: ReturnType<typeof compassLayers>
    labels: ReturnType<typeof placeLabels>
    readout: PanelSceneLayer[]
  }
}

/// The Doppler readout in the plot's corners: the downlink to tune to at the top left, the uplink to
/// send on at the top right, each with how far it is from nominal. Nothing for a link there is none of.
export function readoutLayers(live: { down?: LiveShift; up?: LiveShift } | null, color: string) {
  const line = (id: string, text: string, left: number, row: number, align: "start" | "end") => ({
    id,
    x: left,
    y: 4 + row * 16,
    width: 112,
    height: 16,
    text: { literal: text, size: 12, color, align, fontWeight: 600 },
  })
  const layers: ReturnType<typeof line>[] = []
  if (live?.down) layers.push(line("dnFreq", `↓ ${freqText(live.down.mhz)}`, READOUT_BOXES[0].x, 0, "start"), line("dnShift", shiftText(live.down.kHz), READOUT_BOXES[0].x, 1, "start"))
  if (live?.up) layers.push(line("upFreq", `↑ ${freqText(live.up.mhz)}`, READOUT_BOXES[1].x, 0, "end"), line("upShift", shiftText(live.up.kHz), READOUT_BOXES[1].x, 1, "end"))
  return layers
}

/// Where the satellite is right now, as numbers: its elevation over its compass heading, together in the bottom
/// left corner of the plot. The satellite on its path is the picture of the same thing. Nothing when it is not up.
export function positionLayers(here: SkyLook | null | undefined, color: string) {
  if (!here) return []
  const line = (id: string, box: typeof HEADING_BOX, literal: string) => ({ id, ...box, text: { literal, size: 12, color, align: "start" as const, fontWeight: 600 } })
  return [line("elNow", ELEVATION_BOX, elevationText(here.elevation)), line("azNow", HEADING_BOX, headingText(here.azimuth))]
}

const POSITION_IDS = ["elNow", "azNow"]

/// The three labels on the plot (the satellite itself has none: its numbers are in the corner), each beside its dot and clear of everything else drawn there:
/// the dots, the ring where the satellite is now, the arrowhead, the compass letters, and each
/// other. The rise and set go first, being the longer, and so have the most choice of place.
export function plotLabels(
  track: ReturnType<typeof skyTrack>,
  pass: Pass,
  texts: { rise: string; peak: string; set: string },
  theme: Theme,
  now: number | undefined,
  letters: ReturnType<typeof compassLayers>,
  here?: SkyLook,
  readout = false,
  scrub = false,
): ReturnType<typeof placeLabels> {
  const rise = skyXY(pass.aosAzimuth, 0)
  const set = skyXY(pass.losAzimuth, 0)
  const peak = skyXY(pass.maxAzimuth, pass.maxElevation)

  const discs: Disc[] = [
    { ...rise, r: DOT_RADIUS.end },
    { ...set, r: DOT_RADIUS.end },
    { ...peak, r: DOT_RADIUS.peak },
  ]
  const live = liveSpot(track, pass, now, here)
  if (live) discs.push({ x: live.x, y: live.y, r: DOT_RADIUS.now })
  const arrow = arrowSpot(track, pass)
  if (arrow) discs.push({ ...arrow.p, r: DOT_RADIUS.arrow })

  // With the satellite on top of the peak, the peak's dot is under it and its label would only say what the
  // corner says: the elevation. Left out, then, and not pushed out beside the icon.
  const peakCovered = live !== null && Math.hypot(live.x - peak.x, live.y - peak.y) < DOT_RADIUS.now + DOT_RADIUS.peak

  const boxes: Box[] = letters.map((l) => ({ x: l.x, y: l.y, width: l.width, height: l.height }))
  if (readout || scrub) boxes.push(...READOUT_BOXES)
  if (live || scrub) boxes.push(ELEVATION_BOX, HEADING_BOX)
  if (scrub) boxes.push(SCRUB_BOX)
  const placed = placeLabels(
    [
      { id: "riseAt", text: texts.rise, ...rise, r: DOT_RADIUS.end, color: theme.sky.rise },
      { id: "setAt", text: texts.set, ...set, r: DOT_RADIUS.end, color: theme.sky.set },
      ...(peakCovered ? [] : [{ id: "peakAt", text: texts.peak, ...peak, r: DOT_RADIUS.peak, color: theme.text }]),
    ],
    discs,
    boxes,
    SKY_SIZE,
  )
  // Placed in order of choice, listed in the order of the pass: rise, peak, set.
  return ["riseAt", "peakAt", "setAt"].flatMap((id) => placed.filter((l) => l.id === id))
}

/// What the plot is drawn in: the host's own colors when it reports them, so the plot
/// follows the app's light and dark themes, and a neutral set when it does not.
export interface Theme {
  sky: SkyColors
  text: string
}

export const DEFAULT_THEME: Theme = { sky: DEFAULT_SKY_COLORS, text: "#8a8a8a" }

export function themeOf(colors: Record<string, string> | undefined): Theme {
  if (!colors) return DEFAULT_THEME
  return {
    text: colors.onSurface ?? DEFAULT_THEME.text,
    sky: {
      grid: colors.onSurfaceVariant ?? DEFAULT_SKY_COLORS.grid,
      path: colors.accent ?? colors.primary ?? DEFAULT_SKY_COLORS.path,
      rise: DEFAULT_SKY_COLORS.rise,
      peak: colors.onSurface ?? DEFAULT_SKY_COLORS.peak,
      set: colors.error ?? DEFAULT_SKY_COLORS.set,
    },
  }
}

/// A pass that was already under way when the list was worked out begins there, not where the satellite really rose: one of
/// IO-117's, an hour long, may have begun long before. Walking back finds the real rise and the real peak.
export function completePass(satellite: Satellite, observer: Observer, pass: Pass, now: number): Pass {
  if (!satellite.omm || pass.aos > now) return pass
  return wholePass(satrecFromOmm(satellite.omm), observer, pass)
}

const deg = (n: number): string => `${Math.round(n)}°`

const satelliteOf = (track: ReturnType<typeof skyTrack>, pass: Pass, colors: SkyColors, now: number, here?: SkyLook): { satellite?: PanelSceneLayer } => {
  const spot = liveSpot(track, pass, now, here)
  return spot ? { satellite: satelliteLayer(spot, colors) } : {}
}

/// The Map tab's map, with the moment picked on it marked and said under it.
function mapOf(
  satrec: NonNullable<ReturnType<typeof satrecFromOmm>>,
  observer: Observer,
  pass: Pass,
  now: number,
  theme: Theme,
  utc: boolean,
  options: { mapFull?: boolean; mapDwell?: boolean; mapAt?: { lat: number; lon: number } | null; mapCoverage?: CoverageMode },
): { map: PanelSceneControl; mapPick: string; mapCoverage: CoverageMode } {
  const picked = options.mapAt ? pickOnTrack(satrec, observer, pass, options.mapAt) : null
  return {
    map: passMap(satrec, observer, pass, now, theme.sky, theme.text, { full: options.mapFull === true, dwell: options.mapDwell === true, picked, coverage: options.mapCoverage ?? "off" }),
    mapCoverage: options.mapCoverage ?? "off",
    mapPick: picked ? pickedText(picked, clock(picked.at, pass.aos, utc, true)) : pickHint(options.mapDwell === true),
  }
}

export function buildDetail(
  satellite: Satellite,
  observer: Observer,
  listed: Pass,
  now: number,
  utc: boolean,
  tab: Tab,
  theme: Theme = DEFAULT_THEME,
  status: string[] = ["", ""],
  options: {
    countdown?: boolean
    compact?: boolean
    pane?: { width: number; height: number }
    skyPercent?: number
    mapFull?: boolean
    mapCoverage?: CoverageMode
    /// The app hears a pointer resting on the map (API 28).
    mapDwell?: boolean
    /// Where the operator tapped or rested on the map, to find the moment of the pass under it.
    mapAt?: { lat: number; lon: number } | null
    /// While Doppler tracking follows this pass: the frequency at the satellite it follows, and what its last step worked out,
    /// so that the readout gives the same figures as tracking does.
    tracking?: { tuned: number | null; reading: { down?: LiveShift; up?: LiveShift } | null }
  } = {},
): DetailModel {
  const pass = completePass(satellite, observer, listed, now)
  const at = (t: number) => clock(t, pass.aos, utc)
  const exact = (t: number) => clock(t, pass.aos, utc, true)
  const since = (t: number) => (options.countdown ? `  ${countdown(t, now)}` : "")

  const satrec = satellite.omm ? satrecFromOmm(satellite.omm) : null
  const track = satrec ? skyTrack(satrec, observer, pass) : []
  const underWay = now >= pass.aos && now <= pass.los
  // While it is overhead: exactly where it is, and what the Doppler shift is this instant.
  const here = underWay && satrec ? lookAt(satrec, observer, now) : null
  const live = underWay ? (options.tracking?.reading ?? liveDoppler(satellite, observer, now, satrec, options.tracking?.tuned)) : null
  const scrub = buildScrub(satellite, observer, pass, track, utc, theme.text, theme.sky.path, options.tracking?.tuned)
  const shown = [...readoutLayers(live, theme.text), ...positionLayers(here, theme.text)]
  const readout = scrub ? hideWhileScrubbing(shown, scrub.rest) : shown
  const radio = radioLines(satellite, observer, pass, now)
  while (radio.length < RADIO_LINES) radio.push("")
  const compassLetters = compassLayers(theme.text)

  return {
    title: `${satellite.name} · ${at(pass.aos)}–${at(pass.los)}`,
    tab,
    utc,
    times: [
      `Rise  ${exact(pass.aos)}  ${compass(pass.aosAzimuth)} ${deg(pass.aosAzimuth)}${since(pass.aos)}`,
      `Peak  ${exact(pass.maxElevationAt)}  ${deg(pass.maxElevation)} toward ${compass(pass.maxAzimuth)}${since(pass.maxElevationAt)}`,
      `Set   ${exact(pass.los)}  ${compass(pass.losAzimuth)} ${deg(pass.losAzimuth)}${since(pass.los)}`,
    ],
    status,
    radio,
    underWay,
    compact: options.compact === true,
    ...(options.pane ? { pane: options.pane } : {}),
    ...(options.skyPercent !== undefined ? { skyPercent: options.skyPercent } : {}),
    scrub,
    ...(tab === "map" && satrec ? mapOf(satrec, observer, pass, now, theme, utc, options) : {}),
    sky: {
      // The plot holds still; the satellite moving across it is a layer of its own, which live.ts moves between draws.
      svg: skySvg(track, pass, theme.sky),
      ...satelliteOf(track, pass, theme.sky, now, here ?? undefined),
      compass: compassLetters,
      // Written on the plot, so the plot says the key times itself and the lines under it can be few.
      labels: plotLabels(
        track,
        pass,
        { rise: exact(pass.aos), peak: deg(pass.maxElevation), set: exact(pass.los) },
        theme,
        now,
        compassLetters,
        here ?? undefined,
        readout.some((l) => !POSITION_IDS.includes(l.id)),
        scrub !== null,
      ),
      readout,
    },
  }
}
