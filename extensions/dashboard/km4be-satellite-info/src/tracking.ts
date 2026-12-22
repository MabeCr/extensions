// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Doppler tracking: keeping the radio on a satellite's signal as the pass goes. Once a second the
// logging radio is tuned to where the downlink is heard right now, and, when the operator names a
// second receiver for it, that one to where the uplink has to be sent for the satellite to hear it.
//
// What is tracked is the frequency at the satellite, not one on the dial. It starts at the middle of
// the transponder; on a linear transponder, when the operator turns the dial, the frequency at the satellite they have moved to
// is worked back out from the dial and the shift, and kept from then on. So tuning across a linear
// transponder works as it does on the air: the station heard stays put while the shift moves under it.
// The uplink follows the downlink through the transponder: the same distance in from the band's
// bottom, or, on an inverting transponder, the same distance in from the other end.
//
// Before the satellite rises the radio is set to where the downlink will be at rise, and left there.
//
// Split (extension API 34): a single radio the operator has set to work split across bands, listening on the downlink's
// band and transmitting on the uplink's, can carry both. The app reads the radio's split and reports it as the logging set's
// `opStyle: "split"`, and while it is split it sends a frequency asked for on the transmit side's band to the transmitter and
// one on any other band to the dial (docs/design/cat.md § Split in the app's source). So the downlink is tuned as always and
// the uplink is just another tune of the same radio. The extension cannot read where the transmitter is, so the uplink is told
// again only when it has moved from where it was last sent. The app keeps one mode for both sides of a split, so an inverting
// transponder, LSB up and USB down, can only be worked split in CW; and a satellite with both links on one band cannot be split.

import type { PanelRadioResult, PanelRadioSet, PanelRadioState } from "@ham2k/extension-sdk"

import type { Link, Satellite } from "./data.ts"
import { dopplerPair, freqText, inverting, linksOf, middle } from "./doppler.ts"
import type { LiveShift } from "./doppler.ts"
import { downlinkDoppler, rangeRate, satrecFromOmm } from "./orbit.ts"
import type { Observer } from "./orbit.ts"

export { inverting, linksOf, uplinkFor } from "./doppler.ts"
import type { SatRec } from "./vendor/satellite.js/index.js"

/// The radio calls tracking makes, handed in so a test can stand in for the radio.
export interface RadioHost {
  readRadio(id?: string): Promise<PanelRadioState | null>
  setRadio(args: PanelRadioSet): Promise<PanelRadioResult>
}

/// How far the dial has to be from where tracking last put it before that is taken as the operator
/// tuning, and not as the radio rounding or still getting there.
export const RETUNE_HZ = 60
/// How far off the right frequency a radio is let drift before it is told again: well under what an
/// SSB ear notices, and few enough commands that a CAT link is never kept busy.
export const RESEND_HZ = 15
/// How long after the satellite sets tracking keeps going, so that the last of the signal is followed.
const AFTER_SET_MS = 10_000

export interface TrackedPass {
  satellite: Satellite
  observer: Observer
  aos: number
  los: number
}

/// What tracking is doing, for the pane to say.
export interface TrackingStatus {
  /// Whether tracking is on for this satellite and pass.
  on: boolean
  name?: string
  los?: number
  /// One line for the pane: where the radio is being kept, or why it is not.
  line: string
}

const hz = (mhz: number): number => Math.round(mhz * 1_000_000)
const mhzText = (h: number): string => freqText(h / 1_000_000)

/// The mode to put the downlink receiver in when tracking starts, if the radio has it: FM for an FM
/// satellite, USB for a linear one (CW is the operator's choice, and left alone), nothing for the rest.
export function startMode(satellite: Satellite, modes: string[] | undefined): string | undefined {
  const want = satellite.modulation === "fm" ? "FM" : satellite.modulation === "linear" ? "USB" : undefined
  return want && (modes ?? []).includes(want) ? want : undefined
}

/// The `uplinkRadio` value that puts the uplink on the logging radio itself, working split.
export const SPLIT_UPLINK = "@split"

/// The band a satellite link is on, as the app names it, to tell whether two links can be the two sides of a split.
export function bandOf(mhz: number): string | null {
  const bands: [string, number, number][] = [
    ["10m", 28, 29.7], ["6m", 50, 54], ["2m", 144, 148], ["1.25m", 219, 225], ["70cm", 420, 450], ["33cm", 902, 928],
    ["23cm", 1240, 1300], ["13cm", 2300, 2450], ["9cm", 3300, 3500], ["6cm", 5650, 5925], ["3cm", 10000, 10500],
  ]
  return bands.find(([, low, high]) => mhz >= low && mhz <= high)?.[0] ?? null
}

/// Whether a satellite's two links share a band, so that one radio working split could not tell them apart.
export const oneBand = (down: Link, up: Link): boolean => {
  const band = bandOf(middle(down))
  return band === null || band === bandOf(middle(up))
}

/// Why the uplink cannot go on the logging radio working split, or "" when it can: the links must be on two bands, the radio
/// must say it is split, and an inverting transponder needs CW, since the app keeps one mode on both sides.
export function splitProblem(satellite: Satellite, down: Link, up: Link, radio: PanelRadioState): string {
  if (oneBand(down, up)) return "the uplink and downlink are on one band, so one radio cannot split them"
  if (radio.opStyle !== "split") return "the radio is not working split: set split on the radio, listening on the downlink's band with its other VFO on the uplink's"
  if (inverting(satellite) && String(radio.mode ?? "").toUpperCase() !== "CW") return "an inverting transponder needs LSB up and USB down, and a split keeps one mode for both: work it in CW, or use a second radio for the uplink"
  return ""
}

/// Words for a radio's refusal, for the status line.
const REFUSED: Record<string, string> = {
  disconnected: "the radio is not connected",
  transmitting: "waiting while you transmit",
  invalid: "the radio would not take that frequency",
  unsupported: "the radio cannot be tuned from here",
  changed: "the logging radio changed",
}

export class DopplerTracker {
  private pass: TrackedPass | null = null
  private satrec: SatRec | null = null
  private uplinkRadio: string | null = null
  /// The frequency at the satellite being followed, in MHz; set at the first tick.
  private downAtSatellite: number | null = null
  /// Where tracking last put each radio, to tell the operator's tuning from its own.
  private sentDown: number | null = null
  /// Where the uplink was last sent on a split radio, whose transmit frequency cannot be read back.
  private sentUp: number | null = null
  /// What the last step worked out, for the sky plot's readout to show the same figures.
  private last: { down?: LiveShift; up?: LiveShift } | null = null
  private moded = false
  private busy = false
  private line = ""

  private readonly radio: RadioHost
  private readonly clock: () => number

  constructor(radio: RadioHost, clock: () => number = Date.now) {
    this.radio = radio
    this.clock = clock
  }

  /// Starts following `pass`, the downlink on the logging radio and, with `uplinkRadio`, the uplink on that one.
  start(pass: TrackedPass, uplinkRadio: string | null = null): void {
    this.pass = pass
    this.satrec = pass.satellite.omm ? satrecFromOmm(pass.satellite.omm) : null
    this.uplinkRadio = uplinkRadio || null
    this.downAtSatellite = null
    this.sentDown = null
    this.sentUp = null
    this.last = null
    this.moded = false
    this.line = "Doppler tracking: starting…"
  }

  /// Names the receiver the uplink goes to, or none, without starting over.
  setUplinkRadio(id: string | null): void {
    this.uplinkRadio = id || null
    this.sentUp = null
  }

  stop(why = ""): void {
    this.pass = null
    this.satrec = null
    this.last = null
    this.line = why
  }

  /// Whether tracking is on for this satellite's pass ending at `los` (within two minutes, as passes are matched elsewhere).
  isTracking(name: string, los: number): boolean {
    return this.pass !== null && this.pass.satellite.name === name && Math.abs(this.pass.los - los) < 120_000
  }

  get active(): boolean {
    return this.pass !== null
  }

  get uplink(): string | null {
    return this.uplinkRadio
  }

  /// The frequency at the satellite being followed, in MHz, while tracking this pass; null before the first step or when not.
  tunedFor(name: string, los: number): number | null {
    return this.isTracking(name, los) ? this.downAtSatellite : null
  }

  /// The downlink and uplink the last step worked out for this pass, the figures its status line gives; null when not tracking it.
  readingFor(name: string, los: number): { down?: LiveShift; up?: LiveShift } | null {
    return this.isTracking(name, los) ? this.last : null
  }

  status(): TrackingStatus {
    return this.pass ? { on: true, name: this.pass.satellite.name, los: this.pass.los, line: this.line } : { on: false, line: this.line }
  }

  /// One step: where the radios should be now, and telling them if they are not there. Never two at once.
  async tick(): Promise<void> {
    if (!this.pass || this.busy) return
    this.busy = true
    try {
      await this.step(this.pass)
    } finally {
      this.busy = false
    }
  }

  private async step(pass: TrackedPass): Promise<void> {
    const now = this.clock()
    if (now > pass.los + AFTER_SET_MS) {
      this.stop(`Doppler tracking stopped: ${pass.satellite.name} has set.`)
      return
    }
    const { down, up } = linksOf(pass.satellite)
    if (!this.satrec || !down) {
      this.stop(`Doppler tracking is not possible: ${this.satrec ? "no downlink frequency is known" : "there is no orbit"} for ${pass.satellite.name}.`)
      return
    }
    // Before rise, the shift at rise: the radio waits where the satellite will first be heard.
    const rate = rangeRate(this.satrec, pass.observer, Math.max(now, pass.aos))
    if (rate === null) return
    const radio = await this.radio.readRadio()
    if (!radio?.id || radio.status !== "connected") {
      this.line = "Doppler tracking: no radio connected."
      return
    }

    // The operator has turned the dial on a linear transponder: follow the frequency at the satellite they moved to. An FM
    // repeater (or any other kind) is one channel, so there is nothing to tune across: it stays on the middle, and a turn of
    // the dial is put back.
    const dial = radio.frequencyHz
    if (this.downAtSatellite === null || pass.satellite.modulation !== "linear") this.downAtSatellite = middle(down)
    else if (this.sentDown !== null && dial !== null && Math.abs(dial - this.sentDown) > RETUNE_HZ) {
      this.downAtSatellite = dial / 1_000_000 / downlinkDoppler(1, rate)
    }

    // One calculation for both links, the same one the sky plot's readout uses.
    const pair = dopplerPair(pass.satellite, rate, this.downAtSatellite)
    this.last = pair
    const downHz = hz(pair.down!.mhz)
    const problems: string[] = []
    const split = this.uplinkRadio === SPLIT_UPLINK && up ? splitProblem(pass.satellite, down, up, radio) : null
    // A radio split on one band would take the downlink as a move of its transmitter: leave it alone.
    if (split !== null && up && radio.opStyle === "split" && oneBand(down, up)) {
      this.line = `Doppler tracking paused: ${split}.`
      return
    }
    if (dial === null || Math.abs(dial - downHz) >= RESEND_HZ || (!this.moded && startMode(pass.satellite, radio.modes))) {
      // Working a linear satellite split in CW, the one way an inverting transponder can be split, the CW is kept.
      const keepCw = this.uplinkRadio === SPLIT_UPLINK && pass.satellite.modulation === "linear" && String(radio.mode ?? "").toUpperCase() === "CW"
      const mode = this.moded || keepCw ? undefined : startMode(pass.satellite, radio.modes)
      const result = await this.radio.setRadio({ id: radio.id, frequencyHz: downHz, ...(mode && mode !== radio.mode ? { mode } : {}) })
      if (result.accepted) {
        this.sentDown = downHz
        this.moded = true
      } else if (result.reason && REFUSED[result.reason]) problems.push(REFUSED[result.reason])
    } else this.sentDown = dial

    let upHz: number | null = null
    let upName = ""
    if (this.uplinkRadio === SPLIT_UPLINK && up) {
      upHz = hz(pair.up!.mhz)
      if (split) {
        problems.push(split)
        upHz = null
        this.sentUp = null
      } else if (this.sentUp === null || Math.abs(this.sentUp - upHz) >= RESEND_HZ) {
        // Sent like the downlink, to the same radio: on the uplink's band, the app puts it on the transmitter.
        const result = await this.radio.setRadio({ id: radio.id, frequencyHz: upHz })
        if (result.accepted) this.sentUp = upHz
        else {
          this.sentUp = null
          if (result.reason && REFUSED[result.reason]) problems.push(`uplink: ${REFUSED[result.reason]}`)
        }
      }
    } else if (this.uplinkRadio && up) {
      upHz = hz(pair.up!.mhz)
      const other = await this.radio.readRadio(this.uplinkRadio)
      upName = other?.channel?.label ?? other?.name ?? "the uplink radio"
      if (!other?.id || other.status !== "connected") problems.push(`${upName} is not connected`)
      else if (other.frequencyHz === null || Math.abs(other.frequencyHz - upHz) >= RESEND_HZ) {
        const result = await this.radio.setRadio({ id: other.id, selection: other.id, frequencyHz: upHz })
        if (!result.accepted && result.reason && REFUSED[result.reason]) problems.push(`${upName}: ${REFUSED[result.reason]}`)
      }
    }

    const where = `↓ ${mhzText(downHz)}${upHz !== null ? ` · ↑ ${mhzText(upHz)}${this.uplinkRadio === SPLIT_UPLINK ? " split" : ""}` : ""}`
    const when = now < pass.aos ? "ready for rise" : "tracking"
    this.line = `Doppler ${when}: ${where}${problems.length ? ` (${problems.join("; ")})` : ""}`
  }
}

/// What a pass's page shows of tracking: whether it is on for this pass, what it is doing, and the
/// receivers the uplink can go to (none first).
export interface TrackingView {
  on: boolean
  line: string
  uplink: string
  uplinkOptions: { label: string; value: string }[]
  /// Why the uplink cannot be chosen, when the logging radio is the only one; empty otherwise.
  uplinkNote?: string
  /// The rotator, pointed at this pass or not, and which.
  rotorOn?: boolean
  rotorLine?: string
  rotator?: string
  rotatorOptions?: { label: string; value: string }[]
  /// The satellite put on the contacts of this pass, or not.
  fillOn?: boolean
  fillLine?: string
  /// The Now Logging indicator, empty while nothing is being logged; and whether this pass is too far gone to log.
  logLine?: string
  logOver?: boolean
}

const radioName = (r: PanelRadioState): string => [r.name, r.channel?.label].filter(Boolean).join(" ")

/// The receivers the uplink can be sent on: every radio the app has other than the logging one, each by its name and,
/// on a radio with two, which receiver it is; and the logging radio itself while it works split, or while it is the
/// choice already, so that the choice does not vanish when the split drops for a moment.
export function uplinkOptions(radios: PanelRadioState[], logging: PanelRadioState | null, chosen = ""): { label: string; value: string }[] {
  const others = radios.filter((r) => r.id && r.id !== logging?.id)
  const split = logging?.id && (logging.opStyle === "split" || chosen === SPLIT_UPLINK)
  return [
    { label: "No uplink radio", value: "" },
    ...(logging && split ? [{ label: `${radioName(logging) || "The logging radio"} (split)`, value: SPLIT_UPLINK }] : []),
    ...others.map((r) => ({ label: radioName(r) || String(r.id), value: String(r.id) })),
  ]
}

/// What to say when the logging radio is the only one: it stays on the downlink, so it cannot be chosen for the uplink
/// as well (one radio, such as an IC-705, has one frequency at a time here), and the uplink is tuned by hand.
/// While it works split it can, and the note says how the split has to be set.
export function uplinkNote(radios: PanelRadioState[], logging: PanelRadioState | null): string {
  if (!logging?.id || radios.some((r) => r.id && r.id !== logging.id)) return ""
  const name = radioName(logging) || "The logging radio"
  if (logging.opStyle === "split") return `${name} is working split, so it can carry the uplink too: choose ${name} (split). It must listen on the downlink's band, with its other VFO on the uplink's.`
  return `${name} is listening on the downlink, so it can't also track the uplink automatically. If it can work split across bands, set split on the radio, listening on the downlink's band with its other VFO on the uplink's, and it can be chosen here. Otherwise tune the uplink by hand, or add a second radio.`
}
