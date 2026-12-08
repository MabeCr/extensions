// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// For tests only: some of the rules the app holds a scene to, which refuses the whole scene, with an error naming a control, when
// one is broken. They are in the SDK's docs (scenes.md) or learned from the app's refusals; this file is where they are kept so that
// every page the extension can draw is held to them, not only the ones a test happened to look at.
//
// Not imported by the extension, so it is not in the bundle.

interface Option {
  label?: unknown
  value?: unknown
}
interface Control {
  id: string
  kind: string
  label?: unknown
  value?: string
  options?: Option[]
  after?: string
  disabled?: boolean
  x?: number
  y?: number
  width?: number
  height?: number
  markers?: { id?: unknown; lat?: unknown; lon?: unknown; style?: unknown }[]
  styles?: Record<string, unknown>
  zoom?: { min?: number; max?: number; initial?: unknown }
  home?: { lat?: unknown; lon?: unknown }
}
interface Layer {
  id: string
}
interface LayoutNode {
  control?: string
  row?: LayoutNode[]
  column?: LayoutNode[]
  wrap?: LayoutNode[]
  grid?: LayoutNode[]
  span?: [number, number]
  unit?: [number, number]
  columns?: number
  scene?: boolean
}
export interface SceneLike {
  values?: Record<string, number>
  strings?: Record<string, string>
  layers?: Layer[]
  controls?: Control[]
  layout?: LayoutNode
}

const CHOICES = new Set(["nativeDropdown", "nativeRadio", "nativeSegmented"])
const NO_VALUE = new Set(["nativeButton", "button", "zoom", "nativeText"])

const controlsOf = (nodes: LayoutNode[] | undefined): string[] =>
  (nodes ?? []).flatMap((n) => [...(n.control ? [n.control] : []), ...controlsOf(n.row), ...controlsOf(n.column), ...controlsOf(n.wrap), ...controlsOf(n.grid)])

/// What is wrong with a scene, one sentence each; none when it is as the app wants it.
export function violations(scene: SceneLike): string[] {
  const out: string[] = []
  const values = scene.values ?? {}
  const strings = scene.strings ?? {}
  const controls = scene.controls ?? []
  const layers = scene.layers ?? []

  if (controls.length > 256) out.push(`${controls.length} controls: a scene holds 256`)
  if (layers.length > 512) out.push(`${layers.length} layers: a scene holds 512`)
  if (Object.keys(strings).length > 256) out.push("more than 256 strings")
  if (Object.keys(values).length > 256) out.push("more than 256 values")
  for (const [k, v] of Object.entries(strings)) if (v.length > 4096) out.push(`the string ${k} is over 4096 characters`)
  for (const k of Object.keys(strings)) if (k in values) out.push(`${k} is in values and in strings`)

  const seen = new Set<string>()
  for (const c of controls) {
    if (seen.has(c.id)) out.push(`two controls are named ${c.id}`)
    seen.add(c.id)
    if (typeof c.label !== "string" || !c.label.trim()) out.push(`${c.id} has no label`)

    if (CHOICES.has(c.kind)) {
      const options = c.options ?? []
      // The app refused a dropdown with no options ("Invalid scene control").
      if (options.length === 0) out.push(`${c.id}: a ${c.kind} has no options`)
      if (options.length > 64) out.push(`${c.id}: ${options.length} options, at most 64`)
      const optionValues = options.map((o) => o.value)
      if (new Set(optionValues).size !== optionValues.length) out.push(`${c.id}: two options have the same value`)
      for (const o of options) if (typeof o.value !== "string" || typeof o.label !== "string") out.push(`${c.id}: an option has no label or value`)
      const chosen = c.value !== undefined ? strings[c.value] : undefined
      if (c.value === undefined || chosen === undefined) out.push(`${c.id}: no string holds its choice`)
      else if (chosen !== "" && !optionValues.includes(chosen)) out.push(`${c.id}: its choice "${chosen}" is not one of its options`)
    } else if (c.value !== undefined && !NO_VALUE.has(c.kind) && !(c.value in values) && !(c.value in strings)) {
      out.push(`${c.id}: it is bound to ${c.value}, which the scene does not have`)
    }
    if (c.after !== undefined && !layers.some((l) => l.id === c.after)) out.push(`${c.id}: placed after ${c.after}, which is not a layer`)
  }

  const layerIds = new Set<string>()
  for (const l of layers) {
    if (layerIds.has(l.id)) out.push(`two layers are named ${l.id}`)
    layerIds.add(l.id)
  }

  // In a laid-out scene, every control that has no rect is in the layout exactly once, and none that is not there has none.
  if (scene.layout) {
    const placed = controlsOf([scene.layout])
    // A grid needs its slot size, and every child fits its columns and takes no more slots than the app allows a scene's grids.
    const grid = scene.layout.grid
    if (grid) {
      const [w, h] = scene.layout.unit ?? [0, 0]
      if (!(w > 0 && h > 0)) out.push("the outermost grid has no unit")
      let slots = 0
      for (const child of grid) {
        const [across, down] = child.span ?? [1, 1]
        if (scene.layout.columns !== undefined && across > scene.layout.columns) out.push(`a grid child spans ${across} columns of ${scene.layout.columns}`)
        if (across > 256 || down > 256) out.push(`a grid child spans ${across} by ${down}, at most 256`)
        slots += across * down
      }
      if (slots > 16_384) out.push(`${slots} slots in a grid, at most 16,384`)
    }
    for (const c of controls) {
      const rect = c.x !== undefined && c.y !== undefined && c.width !== undefined && c.height !== undefined
      const times = placed.filter((id) => id === c.id).length
      if (!rect && times !== 1) out.push(`${c.id}: it has no rect and is in the layout ${times} times`)
      if (rect && times > 0) out.push(`${c.id}: it has a rect and is in the layout`)
    }
    for (const id of placed) if (!controls.some((c) => c.id === id)) out.push(`the layout has ${id}, which is no control`)
  }
  // A map control (API 25): at most 4,096 markers, each named once and on the Earth, a style that is one of its own, and a zoom
  // that opens inside its own range.
  for (const c of controls.filter((o) => o.kind === "map")) {
    const markers = c.markers ?? []
    if (markers.length > 4096) out.push(`${c.id}: ${markers.length} markers, at most 4,096`)
    const ids = new Set<unknown>()
    for (const m of markers) {
      if (typeof m.id !== "string" || !m.id) out.push(`${c.id}: a marker has no id`)
      if (ids.has(m.id)) out.push(`${c.id}: two markers are named ${String(m.id)}`)
      ids.add(m.id)
      const onEarth = typeof m.lat === "number" && typeof m.lon === "number" && Math.abs(m.lat) <= 90 && Math.abs(m.lon) <= 180
      if (!onEarth) out.push(`${c.id}: the marker ${String(m.id)} is not on the Earth`)
      if (m.style !== undefined && !(typeof m.style === "string" && c.styles && m.style in c.styles)) out.push(`${c.id}: the marker ${String(m.id)} takes the style ${String(m.style)}, which the map has not got`)
    }
    if (c.styles && Object.keys(c.styles).length > 64) out.push(`${c.id}: ${Object.keys(c.styles).length} styles, at most 64`)
    const z = c.zoom
    if (z) {
      const min = z.min ?? 0
      const max = z.max ?? 10
      if (!(min >= 0 && max <= 16 && min <= max)) out.push(`${c.id}: a zoom from ${min} to ${max}`)
      if (typeof z.initial === "number" && !(z.initial >= min && z.initial <= max)) out.push(`${c.id}: it opens at zoom ${z.initial}, outside ${min} to ${max}`)
    }
    if (c.home && !(typeof c.home.lat === "number" && typeof c.home.lon === "number" && Math.abs(c.home.lat) <= 90 && Math.abs(c.home.lon) <= 180)) out.push(`${c.id}: its home is not on the Earth`)
  }
  return out
}
