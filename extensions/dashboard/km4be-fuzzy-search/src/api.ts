// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Which extension API the app speaks, so that one build turns a newer feature on only where the app can honor it. The
// app says so in `ctx.apiVersion` from API 33 on; an older app leaves it out, and then all that is known is that it runs
// this bundle, so it speaks at least the manifest's level.

import manifest from "../manifest.json" with { type: "json" }

/// The API level of the app running this bundle: what it says, or the manifest's own level where it says nothing.
export const appApi = (ctx: { apiVersion?: number } | undefined, floor: number = manifest.api): number =>
  typeof ctx?.apiVersion === "number" && Number.isFinite(ctx.apiVersion) ? Math.max(floor, ctx.apiVersion) : floor

/// Whether the app speaks `level` or newer.
export const supports = (ctx: { apiVersion?: number } | undefined, level: number, floor: number = manifest.api): boolean => appApi(ctx, floor) >= level

// Nothing in this extension needs more than its manifest's level yet. A feature that does checks `supports(ctx, level)`
// first, so this one build still installs and runs on an older app.
