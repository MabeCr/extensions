// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT

import assert from "node:assert/strict"
import { test } from "node:test"

import type { PanelRadioResult, PanelRadioSet, PanelRadioState } from "@ham2k/extension-sdk"

import { buildCatalog, parseElements, parseList } from "./data.ts"
import type { Satellite } from "./data.ts"
import { ELEMENTS, LIST } from "./fixtures.ts"
import { downlinkDoppler, findPasses, rangeRate, satrecFromOmm, uplinkDoppler } from "./orbit.ts"
import { bandOf, DopplerTracker, inverting, RESEND_HZ, SPLIT_UPLINK, startMode, uplinkFor, uplinkNote, uplinkOptions } from "./tracking.ts"
import type { RadioHost } from "./tracking.ts"

const catalog = buildCatalog(parseList(LIST), parseElements(ELEMENTS), {})
const ao7 = catalog.find((s) => s.name === "AO-7")!
// AO-7's orbit with a U/v inverting transponder, which makes the shift large enough to see.
const bird: Satellite = {
  ...ao7,
  modulation: "linear",
  downlinks: [{ mode: "linear", lowerMHz: 145.9, upperMHz: 146.0 }],
  uplinks: [{ mode: "linear", lowerMHz: 435.1, upperMHz: 435.2 }],
  info: { ...ao7.info, inversion: "inverting" },
}
const satrec = satrecFromOmm(ao7.omm!)
const miami = { lat: 25.76, lon: -80.19 }
const pass = findPasses(satrec, miami, Date.parse("2026-10-07T00:00:00Z"), 24, 10).reduce((a, b) => (b.maxElevation > a.maxElevation ? b : a))
const tracked = { satellite: bird, observer: miami, aos: pass.aos, los: pass.los }

const rig = (id: string, extra: Partial<PanelRadioState> = {}): PanelRadioState =>
  ({ id, name: id === "main" ? "IC-9700" : "IC-9700", status: "connected", stale: false, problem: null, frequencyHz: 145_000_000, mode: "FM", powerWatts: 10, transmitting: false, meters: {}, canTune: true, modes: ["USB", "LSB", "CW", "FM"], ...extra }) as PanelRadioState

/// A logging radio, `main`, and its sub receiver; every tune lands at once.
function fakeRadios(radios: Record<string, PanelRadioState> = { main: rig("main"), sub: rig("sub", { channel: { key: "sub", label: "Sub" } }) }) {
  const sent: PanelRadioSet[] = []
  const host: RadioHost = {
    async readRadio(id?: string) {
      return radios[id ?? "main"] ?? null
    },
    async setRadio(args: PanelRadioSet): Promise<PanelRadioResult> {
      sent.push(args)
      const r = radios[args.selection ?? "main"]
      if (!r || r.status !== "connected") return { accepted: false, reason: "disconnected", state: null }
      if (args.frequencyHz !== undefined) r.frequencyHz = args.frequencyHz
      if (args.mode) r.mode = args.mode
      return { accepted: true, state: r }
    },
  }
  return { host, sent, radios }
}

const at = (t: number) => {
  const rate = rangeRate(satrec, miami, t)!
  return { down: (mhz: number) => Math.round(downlinkDoppler(mhz, rate) * 1e6), up: (mhz: number) => Math.round(uplinkDoppler(mhz, rate) * 1e6) }
}

test("before rise, the radio waits where the downlink will be heard at rise, in USB for a linear transponder", async () => {
  let now = pass.aos - 120_000
  const { host, sent, radios } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked)
  await tracker.tick()
  assert.equal(radios.main.frequencyHz, at(pass.aos).down(145.95))
  assert.equal(radios.main.mode, "USB")
  assert.match(tracker.status().line, /^Doppler ready for rise: ↓ 145\.95\d{3}$/)
  // Nothing changes before rise, so nothing more is sent.
  now += 30_000
  await tracker.tick()
  assert.equal(sent.length, 1)
})

test("during the pass the downlink follows the shift, and the mode is set only once", async () => {
  let now = pass.aos + 60_000
  const { host, sent, radios } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked)
  for (const t of [now, now + 20_000, now + 40_000, pass.maxElevationAt, pass.los - 30_000]) {
    now = t
    await tracker.tick()
    // Within what is let drift before the radio is told again.
    assert.ok(Math.abs(radios.main.frequencyHz! - at(t).down(145.95)) < RESEND_HZ, new Date(t).toISOString())
  }
  assert.equal(sent.filter((s) => s.mode).length, 1)
  assert.ok(sent.every((s) => s.id === "main" && s.selection === undefined), "the downlink follows whichever radio is the logging one")
  assert.match(tracker.status().line, /^Doppler tracking: ↓ /)
})

test("turning the dial moves the frequency followed at the satellite, as tuning across a transponder does", async () => {
  let now = pass.aos + 60_000
  const { host, radios } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked)
  await tracker.tick()
  // The operator tunes 3 kHz up.
  radios.main.frequencyHz! += 3_000
  const atSatellite = radios.main.frequencyHz! / 1e6 / downlinkDoppler(1, rangeRate(satrec, miami, now + 1000)!)
  now += 1000
  await tracker.tick()
  now += 30_000
  await tracker.tick()
  assert.ok(Math.abs(radios.main.frequencyHz! - at(now).down(atSatellite)) < RESEND_HZ, `${radios.main.frequencyHz} vs ${at(now).down(atSatellite)}`)
  assert.ok(Math.abs(atSatellite - 145.953) < 0.0005, "about 3 kHz above the middle, at the satellite")
})

test("a radio already close enough is not told again", async () => {
  const now = pass.aos + 60_000
  const { host, sent, radios } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked)
  await tracker.tick()
  radios.main.frequencyHz! += RESEND_HZ - 5
  await tracker.tick()
  assert.equal(sent.length, 1)
})

test("with an uplink receiver named, the uplink goes there, through the inverting transponder, corrected the other way", async () => {
  let now = pass.aos + 60_000
  const { host, sent, radios } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked, "sub")
  await tracker.tick()
  // The downlink's middle is 145.95, so the uplink's middle too: 435.15.
  assert.equal(radios.sub.frequencyHz, at(now).up(435.15))
  assert.ok(sent.some((s) => s.id === "sub" && s.selection === "sub"))
  assert.match(tracker.status().line, /↑ 435\.1\d{4}/)
  // Tuning the downlink 10 kHz up takes the uplink 10 kHz down.
  radios.main.frequencyHz! += 10_000
  now += 1000
  await tracker.tick()
  const atSatellite = radios.main.frequencyHz! / 1e6 / downlinkDoppler(1, rangeRate(satrec, miami, now)!)
  assert.ok(Math.abs(radios.sub.frequencyHz! - at(now).up(435.2 - (atSatellite - 145.9))) < RESEND_HZ)
})

test("tracking stops on its own after the satellite sets, and says so", async () => {
  let now = pass.los - 1000
  const { host } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked)
  await tracker.tick()
  assert.ok(tracker.isTracking("AO-7", pass.los))
  now = pass.los + 11_000
  await tracker.tick()
  assert.equal(tracker.active, false)
  assert.match(tracker.status().line, /stopped: AO-7 has set/)
})

test("with no radio connected, nothing is sent and the line says why", async () => {
  const { host, sent } = fakeRadios({ main: rig("main", { status: "disconnected" }) })
  const tracker = new DopplerTracker(host, () => pass.aos + 60_000)
  tracker.start(tracked)
  await tracker.tick()
  assert.equal(sent.length, 0)
  assert.equal(tracker.status().line, "Doppler tracking: no radio connected.")
})

test("a satellite with no downlink, or no orbit, cannot be tracked", async () => {
  const { host } = fakeRadios()
  const tracker = new DopplerTracker(host, () => pass.aos)
  tracker.start({ ...tracked, satellite: { ...bird, downlinks: [] } })
  await tracker.tick()
  assert.equal(tracker.active, false)
  assert.match(tracker.status().line, /no downlink/)
})

test("transponders: inverting only when the list says so outright, and the uplink keeps its place in the band", () => {
  assert.equal(inverting(bird), true)
  assert.equal(inverting({ ...bird, info: { inversion: "Mode A non-inverting, Mode B inverting" } }), false)
  assert.equal(inverting({ ...bird, modulation: "fm" }), false)
  const [down, up] = [bird.downlinks[0], bird.uplinks[0]]
  assert.ok(Math.abs(uplinkFor(bird, down, up, 145.91) - 435.19) < 1e-9)
  assert.ok(Math.abs(uplinkFor({ ...bird, info: {} }, down, up, 145.91) - 435.11) < 1e-9)
  assert.ok(Math.abs(uplinkFor({ ...bird, modulation: "fm" }, down, up, 145.91) - 435.15) < 1e-9)
  assert.equal(startMode({ ...bird, modulation: "fm" }, ["USB", "FM"]), "FM")
  assert.equal(startMode(bird, ["FM"]), undefined)
})

test("the uplink can go to any radio but the logging one, by its name and receiver", () => {
  const options = uplinkOptions([rig("main"), rig("sub", { name: "IC-9700", channel: { key: "sub", label: "Sub" } }), rig("ft818", { name: "FT-818" })], rig("main"))
  assert.deepEqual(options, [
    { label: "No uplink radio", value: "" },
    { label: "IC-9700 Sub", value: "sub" },
    { label: "FT-818", value: "ft818" },
  ])
})

test("with the logging radio the only one, the page says the uplink is tuned by hand; with another, it says nothing", () => {
  const ic705 = rig("705", { name: "IC-705" })
  assert.match(uplinkNote([ic705], ic705), /^IC-705 is listening on the downlink, so it can't also track the uplink automatically\. If it can work split across bands, set split on the radio/)
  assert.deepEqual(uplinkOptions([ic705], ic705), [{ label: "No uplink radio", value: "" }])
  assert.equal(uplinkNote([rig("main"), rig("sub", { channel: { key: "sub", label: "Sub" } })], rig("main")), "")
  assert.equal(uplinkNote([], null), "", "no radio at all is the tracking line's to say")
})

// Split (extension API 34). A radio working split as the app runs one: while it is split, a frequency asked for on the
// transmitter's band moves the transmitter, any other moves the dial; a dial moved off its band ends the split.
function splitRadio(extra: Partial<PanelRadioState> = {}) {
  const radio = rig("705", { name: "IC-705", opStyle: "split", frequencyHz: 145_950_000, mode: "USB", ...extra })
  const state = { radio, txHz: 435_150_000 as number | null }
  const sent: PanelRadioSet[] = []
  const host: RadioHost = {
    async readRadio(id?: string) {
      return id === undefined || id === "705" ? radio : null
    },
    async setRadio(args: PanelRadioSet): Promise<PanelRadioResult> {
      sent.push(args)
      const f = args.frequencyHz
      if (f !== undefined) {
        if (radio.opStyle === "split" && state.txHz !== null && bandOf(f / 1e6) === bandOf(state.txHz / 1e6)) state.txHz = f
        else {
          if (bandOf(f / 1e6) !== bandOf(radio.frequencyHz! / 1e6)) (radio.opStyle = "normal"), (state.txHz = null)
          radio.frequencyHz = f
        }
      }
      if (args.mode) radio.mode = args.mode
      return { accepted: true, state: radio }
    },
  }
  return { host, sent, state }
}

test("a radio working split carries both sides: the downlink on its dial and the uplink on its transmitter", async () => {
  let now = pass.aos + 60_000
  const { host, sent, state } = splitRadio({ mode: "CW" })
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked, SPLIT_UPLINK)
  for (const t of [now, now + 20_000, pass.maxElevationAt, pass.los - 30_000]) {
    now = t
    await tracker.tick()
    assert.ok(Math.abs(state.radio.frequencyHz! - at(t).down(145.95)) < RESEND_HZ, "the dial follows the downlink")
    assert.ok(Math.abs(state.txHz! - at(t).up(435.15)) < RESEND_HZ, "the transmitter follows the uplink")
  }
  assert.equal(state.radio.opStyle, "split", "the split is never ended")
  assert.ok(sent.every((s) => s.id === "705" && s.selection === undefined))
  assert.match(tracker.status().line, /^Doppler tracking: ↓ 145\.9\d+ · ↑ 435\.1\d+ split$/)
})

test("the split uplink, which cannot be read back, is sent again only once it has moved", async () => {
  const now = pass.aos + 60_000
  const { host, sent } = splitRadio({ mode: "CW" })
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked, SPLIT_UPLINK)
  await tracker.tick()
  const first = sent.length
  await tracker.tick()
  assert.equal(sent.length, first, "same moment, nothing new to send")
})

test("a radio that is not split is never sent the uplink, and the line says how to set split up", async () => {
  const now = pass.aos + 60_000
  const { host, sent, state } = splitRadio({ opStyle: "normal", mode: "CW" })
  state.txHz = null
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked, SPLIT_UPLINK)
  await tracker.tick()
  assert.ok(sent.every((s) => bandOf(s.frequencyHz! / 1e6) === "2m"), "only the downlink went out")
  assert.match(tracker.status().line, /the radio is not working split: set split on the radio/)
})

test("an inverting transponder is not split in USB, since a split keeps one mode on both sides", async () => {
  const now = pass.aos + 60_000
  const { host, sent } = splitRadio({ mode: "USB" })
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked, SPLIT_UPLINK)
  await tracker.tick()
  assert.ok(sent.every((s) => bandOf(s.frequencyHz! / 1e6) === "2m"))
  assert.match(tracker.status().line, /inverting transponder needs LSB up and USB down/)
})

test("an FM satellite is split in FM, the uplink at its middle", async () => {
  const now = pass.aos + 60_000
  const fm: Satellite = { ...bird, modulation: "fm", downlinks: [{ mode: "fm", lowerMHz: 436.888, upperMHz: 436.888 }], uplinks: [{ mode: "fm", lowerMHz: 145.925, upperMHz: 145.925 }], info: { ...bird.info, inversion: "" } }
  const { host, state } = splitRadio({ frequencyHz: 436_888_000, mode: "FM" })
  state.txHz = 145_925_000
  const tracker = new DopplerTracker(host, () => now)
  tracker.start({ ...tracked, satellite: fm }, SPLIT_UPLINK)
  await tracker.tick()
  assert.ok(Math.abs(state.radio.frequencyHz! - at(now).down(436.888)) < RESEND_HZ)
  assert.ok(Math.abs(state.txHz! - at(now).up(145.925)) < RESEND_HZ)
  assert.equal(state.radio.opStyle, "split")
})

test("a satellite with both links on one band pauses a split radio rather than move its transmitter with the downlink", async () => {
  const now = pass.aos + 60_000
  const vv: Satellite = { ...bird, modulation: "fm", downlinks: [{ mode: "fm", lowerMHz: 145.8, upperMHz: 145.8 }], uplinks: [{ mode: "fm", lowerMHz: 145.99, upperMHz: 145.99 }] }
  const { host, sent } = splitRadio({ mode: "FM" })
  const tracker = new DopplerTracker(host, () => now)
  tracker.start({ ...tracked, satellite: vv }, SPLIT_UPLINK)
  await tracker.tick()
  assert.equal(sent.length, 0)
  assert.match(tracker.status().line, /^Doppler tracking paused: the uplink and downlink are on one band/)
})

test("the logging radio is offered for the uplink while it works split, and stays offered once chosen", () => {
  const ic705 = rig("705", { name: "IC-705", opStyle: "split" })
  assert.deepEqual(uplinkOptions([ic705], ic705), [{ label: "No uplink radio", value: "" }, { label: "IC-705 (split)", value: SPLIT_UPLINK }])
  assert.match(uplinkNote([ic705], ic705), /^IC-705 is working split, so it can carry the uplink too: choose IC-705 \(split\)/)
  const unsplit = rig("705", { name: "IC-705", opStyle: "normal" })
  assert.deepEqual(uplinkOptions([unsplit], unsplit, SPLIT_UPLINK).map((o) => o.value), ["", SPLIT_UPLINK])
  assert.deepEqual(uplinkOptions([unsplit], unsplit).map((o) => o.value), [""])
})

test("the sky plot's readout and tracking give the same frequencies, also after the operator tunes across the transponder", async () => {
  const { liveDoppler } = await import("./radio.ts")
  const { readoutLayers } = await import("./detail.ts")
  let now = pass.aos + 120_000
  const { host, radios } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start(tracked, "sub")
  await tracker.tick()
  // The operator turns the dial 20 kHz up the downlink, and tracking follows that station from then on.
  radios.main.frequencyHz = (radios.main.frequencyHz as number) + 20_000
  now += 1000
  await tracker.tick()
  now += 1000
  await tracker.tick()
  const reading = tracker.readingFor(bird.name, pass.los)!
  const line = tracker.status().line
  const texts = Object.fromEntries(readoutLayers(reading, "#000").map((l) => [l.id, l.text.literal]))
  // The readout's frequencies are the status line's, to the digit.
  assert.ok(line.includes(texts.dnFreq), `${line} has ${texts.dnFreq}`)
  assert.ok(line.includes(texts.upFreq), `${line} has ${texts.upFreq}`)
  // And the radios are there, within what tracking lets them drift before telling them again.
  assert.ok(Math.abs(reading.down!.mhz * 1e6 - (radios.main.frequencyHz as number)) < RESEND_HZ)
  assert.ok(Math.abs(reading.up!.mhz * 1e6 - (radios.sub.frequencyHz as number)) < RESEND_HZ)
  // Worked out afresh at the same moment for the frequency tracking follows, the readout is the same too.
  const fresh = liveDoppler(bird, miami, now, satrec, tracker.tunedFor(bird.name, pass.los))!
  assert.ok(Math.abs(fresh.down!.mhz - reading.down!.mhz) < 1e-9)
  assert.ok(Math.abs(fresh.up!.mhz - reading.up!.mhz) < 1e-9)
  // Tuned 20 kHz up an inverting transponder: the uplink is 20 kHz down from its middle, at the satellite.
  assert.ok(Math.abs(tracker.tunedFor(bird.name, pass.los)! - 145.97) < 0.0002)
  assert.ok(Math.abs(fresh.up!.mhz - fresh.up!.kHz / 1000 - 435.13) < 0.0002)
  tracker.stop()
  assert.equal(tracker.readingFor(bird.name, pass.los), null)
})

test("on an FM satellite, turning the dial does not move what is tracked: it stays on the repeater's channel", async () => {
  const fm: Satellite = { ...bird, modulation: "fm", downlinks: [{ mode: "fm", lowerMHz: 436.795, upperMHz: 436.795 }], uplinks: [{ mode: "fm", lowerMHz: 145.85, upperMHz: 145.85 }], info: { ...ao7.info } }
  let now = pass.aos + 120_000
  const { host, radios } = fakeRadios()
  const tracker = new DopplerTracker(host, () => now)
  tracker.start({ ...tracked, satellite: fm }, "sub")
  await tracker.tick()
  radios.main.frequencyHz = (radios.main.frequencyHz as number) + 5_000
  now += 1000
  await tracker.tick()
  assert.equal(tracker.tunedFor(fm.name, pass.los), 436.795)
  assert.ok(Math.abs((radios.main.frequencyHz as number) - at(now).down(436.795)) < RESEND_HZ, "the dial is put back on the channel")
  assert.ok(Math.abs((radios.sub.frequencyHz as number) - at(now).up(145.85)) < RESEND_HZ)
})
