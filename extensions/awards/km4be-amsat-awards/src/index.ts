// KM4BE AMSAT Awards: the satellite awards an AMSAT chaser works toward,
// each kept as a chasing program (./awards.ts) so the app shows its
// checklist, its tallies, and a notice when a contact adds to it, and an
// AMSAT Awards panel (./panel.ts) showing every award's progress at once.
//
// Settings (Hunting → AMSAT Awards): a switch per award, read when the
// extension starts, and the home grid the Rover and VUCC/r awards leave out,
// read each time a checklist is summed.

import { defineExtension, host } from "@ham2k/extension-sdk"
import type { SettingsField } from "@ham2k/extension-sdk"

import { AWARDS, programFor } from "./awards.ts"
import { panelHook } from "./panel.ts"
import type { SummaryOptions } from "./awards.ts"

import manifest from "../manifest.json" with { type: "json" }

async function ownSettings(): Promise<Record<string, unknown>> {
  try {
    const all = (await host.getSettings()) as Record<string, unknown> | null
    const extensions = all?.extensions as Record<string, unknown> | undefined
    const group = extensions?.[`extension_${manifest.key}`]
    return group && typeof group === "object" ? (group as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

async function readOptions(): Promise<SummaryOptions> {
  const settings = await ownSettings()
  return typeof settings.homeGrid === "string" ? { homeGrid: settings.homeGrid } : {}
}

export const settingsFields: SettingsField[] = [
  {
    type: "field",
    fieldType: "text",
    key: "homeGrid",
    label: "Home grid",
    placeholder: "EM73",
    description: "Your home station's grid. Rover and VUCC/r count only grids away from it.",
    pattern: "^([A-Ra-r]{2}[0-9]{2}([A-Xa-x]{2})?)?$",
    patternError: "A grid square, like EM73 or EM73tu",
  } as SettingsField,
  ...AWARDS.map(
    (award) =>
      ({
        type: "field",
        fieldType: "checkbox",
        key: `award_${award.id}`,
        label: `${award.sponsor} ${award.label}`,
        description: `${award.description} Takes effect when the app next starts.`,
        value: award.defaultOn,
      }) as SettingsField,
  ),
]

defineExtension({
  ...manifest,
  async onActivation({ registerHook }) {
    registerHook("settingsPanel", {
      key: manifest.key,
      hook: { kind: "simple", title: "AMSAT Awards", icon: "satellite-variant", section: "hunting", sidebar: false, fields: settingsFields },
    })
    registerHook("panel", { key: manifest.key, hook: panelHook(ownSettings) })
    const settings = await ownSettings()
    for (const award of AWARDS) {
      const switched = settings[`award_${award.id}`]
      const on = typeof switched === "boolean" ? switched : award.defaultOn
      if (on && award.chasing !== false) registerHook("chasing", { hook: programFor(award, readOptions), key: `${manifest.key}_${award.id}` })
    }
  },
})
