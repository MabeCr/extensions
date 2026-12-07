// Copyright ©️ 2026 km4be
// SPDX-License-Identifier: MIT
//
// Voice Call Entry: a plain text field, beside the logging screen's own, that a
// phone keyboard's microphone can dictate into. The call field itself is built so
// that phones do not autofill it, which also keeps dictation out of it; this field
// is an ordinary one. What is said ("kilo mike four bravo echo") becomes the call
// (KM4BE), and on Enter, or the Fill button, goes into the contact being logged.

import { defineExtension, host } from "@ham2k/extension-sdk"
import type { HookContext, PanelContent, PanelDescriptor, PanelHook, PanelRenderArgs, PanelSceneEventResult } from "@ham2k/extension-sdk"

import manifest from "../manifest.json" with { type: "json" }
import { parseSpokenCall } from "./parse.ts"

const PANEL_KEY = "voice-call"
const HINT = "Tap the field, use the keyboard's mic, say the call, then Enter"

interface PaneState {
  text: string
  status: string
}

/// One state per placed pane, so two placements do not share a half-said call.
const panes = new Map<string, PaneState>()

function paneState(args: PanelRenderArgs): PaneState {
  const id = args.instanceId ?? "default"
  let state = panes.get(id)
  if (!state) {
    state = { text: "", status: HINT }
    panes.set(id, state)
  }
  return state
}

/// What the status line says about the words typed so far, before they are sent.
export function previewOf(text: string): string {
  if (!text.trim()) return HINT
  const { call, unknown } = parseSpokenCall(text)
  if (unknown.length) return `Heard ${call || "nothing yet"}; not a letter or digit: ${unknown.join(", ")}`
  return `Heard ${call}: Enter or Fill to use it`
}

/// Puts the call said into the contact being logged, and answers what the status line says.
async function fill(args: PanelRenderArgs, state: PaneState): Promise<void> {
  const { call, unknown } = parseSpokenCall(state.text)
  // Nothing to send: Fill tapped after Enter already sent it, or an empty field. The status says what happened last.
  if (!call && !unknown.length) return
  if (unknown.length) {
    state.status = `Not filled in. Not a letter or digit: ${unknown.join(", ")}. Fix the words, then Enter`
    return
  }
  try {
    const options = typeof args.operation?.uuid === "string" ? { operationUuid: args.operation.uuid } : {}
    const { accepted } = await host.updateDraft({ their: { call } }, options)
    if (accepted) {
      state.status = `Filled in ${call}`
      state.text = ""
    } else {
      state.status = `${call} not filled in: no new contact is open (an old one is being edited?)`
    }
  } catch (error) {
    state.status = `${call} not filled in: ${error instanceof Error ? error.message : String(error)}`
  }
}

function sceneFor(args: PanelRenderArgs, state: PaneState) {
  const width = Math.max(200, Math.round(args.environment?.width ?? 360))
  return {
    version: 1 as const,
    width,
    height: 96,
    values: {},
    strings: { spoken: state.text, status: state.status },
    layers: [],
    controls: [
      { id: "spoken", kind: "nativeTextField" as const, label: "Spoken callsign", value: "spoken", event: "spoken", continuous: true, placeholder: "Say the call…" },
      { id: "fill", kind: "nativeButton" as const, label: "Fill", icon: "account-voice", variant: "tonal" as const, event: "fill" },
      { id: "status", kind: "nativeText" as const, label: "Status", value: "status", style: "label" },
    ],
    layout: {
      column: [
        { row: [{ control: "spoken", flex: 1 }, { control: "fill" }], spacing: 8, crossAxisAlignment: "center" as const },
        { control: "status" },
      ],
      padding: 8,
      spacing: 6,
      crossAxisAlignment: "stretch" as const,
    },
  }
}

export const VoiceCallPanel: PanelHook = {
  async getPanels(_args: Record<string, never>, _ctx: HookContext): Promise<PanelDescriptor[]> {
    return [
      {
        key: PANEL_KEY,
        title: "KM4BE Voice Call Entry",
        description: "Dictate a callsign with the keyboard's microphone, in phonetics or letters, and fill in the call field",
        icon: "account-voice",
      },
    ]
  },

  async render(args: PanelRenderArgs, _ctx: HookContext): Promise<PanelContent> {
    const state = paneState(args)
    return { kind: "scene", scene: sceneFor(args, state) as never, title: "Voice Call" }
  },

  async onEvent(args, _ctx): Promise<PanelSceneEventResult> {
    const { event } = args
    const state = paneState(args)
    if (event.controlId === "spoken" && typeof event.text === "string") {
      state.text = event.text
      if (event.phase === "commit") await fill(args, state)
      else state.status = previewOf(state.text)
    } else if (event.action === "fill") {
      await fill(args, state)
    }
    return { values: {}, strings: { spoken: state.text, status: state.status } }
  },
}

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook("panel", { key: manifest.key, hook: VoiceCallPanel })
  },
})
