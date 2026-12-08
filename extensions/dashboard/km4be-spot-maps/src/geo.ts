// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Where the map looks. The app draws the map (the extension API 25 map control) and pans and zooms it with no call back to the
// extension; what is worked out here is only where it opens: the operator's place, or a region that fills the map, as a place for
// the middle of the view (`home`) and a zoom level (`zoom.initial`).
//
// A zoom level is the app's: 0 fits the whole world in the map, by its height or its breadth, whichever is tighter, and each level
// closer doubles the scale. The map is Web Mercator, a square world at zoom 0, as wide as the tighter side of the map.

export interface Size {
  width: number
  height: number
}

/// Where the view is: the place in its middle and its zoom level.
export interface Camera {
  lat: number
  lon: number
  zoom: number
}

export const MAX_ZOOM = 10
export const WORLD: Camera = { lat: 20, lon: 0, zoom: 0 }

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
const RAD = Math.PI / 180

/// Web Mercator's height of a latitude, in radians of the equator, from the equator up.
export const mercatorY = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85.05, 85.05) * RAD) / 2))
/// The latitude at a Web Mercator height.
export const latitudeAt = (y: number): number => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD

export interface Region {
  value: string
  label: string
  /// The box that is to fill the map, in degrees.
  south: number
  north: number
  west: number
  east: number
}

export const REGIONS: Region[] = [
  { value: "world", label: "World", south: -58, north: 84, west: -180, east: 180 },
  { value: "usa", label: "Continental US", south: 24, north: 50, west: -126, east: -66 },
  { value: "north-america", label: "North America", south: 8, north: 72, west: -168, east: -52 },
  { value: "south-america", label: "South America", south: -56, north: 13, west: -82, east: -34 },
  { value: "europe", label: "Europe", south: 35, north: 71, west: -12, east: 42 },
  { value: "africa", label: "Africa", south: -35, north: 37, west: -18, east: 52 },
  { value: "asia", label: "Asia", south: -10, north: 75, west: 25, east: 150 },
  { value: "oceania", label: "Oceania", south: -48, north: 0, west: 110, east: 180 },
]

/// The view that fills the map with a region: as far in as the whole box still fits in both directions, its middle in the middle.
/// The world is the whole world, at zoom 0.
export function regionCamera(map: Size, value: string): Camera | undefined {
  const r = REGIONS.find((o) => o.value === value)
  if (!r) return undefined
  if (r.value === "world") return { ...WORLD }
  const w = Math.max(1, map.width)
  const h = Math.max(1, map.height)
  const side = Math.min(w, h)
  // The box's share of the world's width and height at zoom 0, where the world is a square `side` across.
  const across = (r.east - r.west) / 360
  const top = mercatorY(r.north)
  const bottom = mercatorY(r.south)
  const down = (top - bottom) / (2 * Math.PI)
  // A little room round the box, so that what is at its edge is not at the map's.
  const scale = Math.min(w / (across * side), h / (down * side)) * 0.92
  const zoom = clamp(Math.log2(scale), 0, MAX_ZOOM)
  return { lat: +latitudeAt((top + bottom) / 2).toFixed(3), lon: +((r.west + r.east) / 2).toFixed(3), zoom: +zoom.toFixed(2) }
}

/// The longitude of the middle of a Maidenhead square of four or six characters, or undefined when it is not one.
export function gridLongitude(grid: unknown): number | undefined {
  const m = typeof grid === "string" ? /^([A-R])[A-R](\d)\d(?:([A-X])[A-X])?/i.exec(grid.trim()) : null
  if (!m) return undefined
  const field = m[1].toUpperCase().charCodeAt(0) - 65
  const square = Number(m[2])
  // A field is 20 degrees across, a square 2, a subsquare a twenty-fourth of that: the middle of the smallest the grid names.
  const lon = -180 + field * 20 + square * 2
  return m[3] ? lon + (m[3].toUpperCase().charCodeAt(0) - 65) * (2 / 24) + 1 / 24 : lon + 1
}

/// The latitude of the middle of a Maidenhead square of four or six characters, or undefined when it is not one.
export function gridLatitude(grid: unknown): number | undefined {
  const m = typeof grid === "string" ? /^[A-R]([A-R])\d(\d)(?:[A-X]([A-X]))?/i.exec(grid.trim()) : null
  if (!m) return undefined
  const field = m[1].toUpperCase().charCodeAt(0) - 65
  const square = Number(m[2])
  // A field is 10 degrees tall, a square 1, a subsquare a twenty-fourth of that.
  const lat = -90 + field * 10 + square
  return m[3] ? lat + (m[3].toUpperCase().charCodeAt(0) - 65) * (1 / 24) + 1 / 48 : lat + 0.5
}

/// How far in the map opens where the operator is known: a country and its neighbors.
export const HOME_ZOOM = 4

/// Where the map opens: the operator's place in the middle, zoomed in, if the operation has a grid, or the whole world.
export function homeCamera(grid: unknown): Camera {
  const lat = gridLatitude(grid)
  const lon = gridLongitude(grid)
  return lat === undefined || lon === undefined ? { ...WORLD } : { lat: +lat.toFixed(3), lon: +lon.toFixed(3), zoom: HOME_ZOOM }
}

/// Where the operator is, for a marker, or undefined without a grid.
export function homePlace(grid: unknown): { lat: number; lon: number } | undefined {
  const lat = gridLatitude(grid)
  const lon = gridLongitude(grid)
  return lat === undefined || lon === undefined ? undefined : { lat: +lat.toFixed(3), lon: +lon.toFixed(3) }
}
