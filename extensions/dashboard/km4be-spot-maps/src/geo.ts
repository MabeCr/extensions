// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Where the map looks. The app draws the map (the extension API 25 map control) and pans and zooms it with no call back to the
// extension; what is worked out here is only where it opens: the operator's place, or the whole world, as a place for
// the middle of the view (`home`) and a zoom level (`zoom.initial`).
//
// A zoom level is the app's: 0 fits the whole world in the map, by its height or its breadth, whichever is tighter, and each level
// closer doubles the scale.

/// Where the view is: the place in its middle and its zoom level.
export interface Camera {
  lat: number
  lon: number
  zoom: number
}

export const MAX_ZOOM = 10
export const WORLD: Camera = { lat: 20, lon: 0, zoom: 0 }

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
