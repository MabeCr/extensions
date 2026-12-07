// The AMSAT Awards panel: a pane you place in a view's layout that shows
// each award's progress, read from the whole log. Every operation's contacts
// are run through the same rules the chasing programs use (./awards.ts), the
// best claim per line kept, and each award's summary written as markdown
// with a bar: confirmed, worked but not confirmed, still to go.
//
// The whole log needs `ctx.listOperations` (extension API 25). An older app
// has none, and the panel shows the operation on screen instead, saying so.

import type { ClaimLevel, ClaimSlot, ClaimsTally, HookContext, JSONValue, PanelContent, PanelDescriptor, PanelHook, PanelRenderArgs } from "@ham2k/extension-sdk"

import { AWARDS, claimsForQso } from "./awards.ts"
import type { AwardDefinition, SummaryOptions } from "./awards.ts"
import { baseCall, isContact, obj, satelliteOf, str } from "./common.ts"
import { mapMarkdown } from "./maps.ts"

const PANEL_KEY = "progress"
const GRID_AWARDS = new Set(["gridmaster", "vucc"])
const RANK: Record<ClaimLevel, number> = { worked: 0, confirmed: 1, verified: 2 }

type Qso = Record<string, JSONValue>

/// Every contact in the log, or in the operation on screen when the app
/// cannot list operations. Deleted operations are left out by the app.
export async function readLog(
  operation: Record<string, JSONValue>,
  ctx: Pick<HookContext, "listOperations" | "getQsos">,
  wantWholeLog = false,
): Promise<{ qsos: Qso[]; wholeLog: boolean; operations: number }> {
  const uuid = str(operation.uuid)
  if (wantWholeLog && ctx.listOperations && ctx.getQsos) {
    try {
      const operations = await ctx.listOperations({ limit: 500 })
      const qsos: Qso[] = []
      for (const op of operations) qsos.push(...((await ctx.getQsos(op.uuid)) ?? []))
      return { qsos, wholeLog: true, operations: operations.length }
    } catch {
      // Fall through to the operation on screen.
    }
  }
  const qsos = uuid && ctx.getQsos ? ((await ctx.getQsos(uuid)) ?? []) : []
  return { qsos, wholeLog: false, operations: uuid ? 1 : 0 }
}

/// The filled lines of one award for one holder, the best level per line,
/// as the app keeps them for a chasing program.
export function slotsFor(award: AwardDefinition, qsos: Qso[], holder: string | undefined, lookupGrids = true): ClaimSlot[] {
  const best = new Map<string, ClaimSlot>()
  for (const qso of qsos) {
    for (const claim of claimsForQso(award, qso)) {
      if (holder && claim.holder !== holder) continue
      // A grid from a lookup is the station's home, not always where a
      // satellite operator was; counted unless the placement says not to.
      if (claim.guess && GRID_AWARDS.has(award.id) && !lookupGrids) continue
      const key = `${claim.ref}\u0000${claim.band}\u0000${claim.mode}`
      const had = best.get(key)
      if (!had || RANK[claim.level] > RANK[had.level]) {
        best.set(key, { ref: claim.ref, band: claim.band, mode: claim.mode, level: claim.level, ...(claim.label ? { label: claim.label } : {}) })
      }
    }
  }
  return [...best.values()]
}

/// The grids an award counts only because a callsign lookup suggested them:
/// no contact holding the grid had it typed in.
export function lookupOnlyGrids(award: AwardDefinition, qsos: Qso[], holder: string | undefined): string[] {
  if (!GRID_AWARDS.has(award.id)) return []
  const typed = new Set<string>()
  const guessed = new Set<string>()
  for (const qso of qsos) {
    for (const claim of claimsForQso(award, qso)) {
      if (holder && claim.holder !== holder) continue
      ;(claim.guess ? guessed : typed).add(claim.ref)
    }
  }
  return [...guessed].filter((grid) => !typed.has(grid)).sort()
}

/// A bar of 20 cells: confirmed ■, worked but not confirmed ▣, still to go □.
export function bar(confirmed: number, worked: number, goal: number, cells = 20): string {
  if (goal <= 0) return ""
  const full = Math.min(cells, Math.round((Math.min(confirmed, goal) / goal) * cells))
  const half = Math.min(cells - full, Math.round((Math.min(worked, goal) / goal) * cells) - full)
  return `${"■".repeat(full)}${"▣".repeat(Math.max(0, half))}${"□".repeat(cells - full - Math.max(0, half))}`
}

/// One line per award, every award whether it is switched on or not: a
/// short bar toward the award itself, confirmed of what it takes, and a
/// check once it is earned.
export interface QuickLine {
  award: AwardDefinition
  confirmed: number
  worked: number
  done: boolean
}

export function quickLines(qsos: Qso[], holder: string | undefined, options: SummaryOptions, lookupGrids = true): QuickLine[] {
  return AWARDS.map((award) => {
    const main = Object.values(award.summarize(slotsFor(award, qsos, holder, lookupGrids), options))[0]
    const confirmed = num(main?.confirmed) ?? 0
    const worked = num(main?.total) ?? 0
    return { award, confirmed, worked, done: confirmed >= award.goal }
  })
}

export function quickMarkdown(lines: QuickLine[]): string {
  const fmt = (value: number) => value.toLocaleString("en-US")
  const done = lines.filter((line) => line.done).length
  return [
    `**Quick progress** · ${done} of ${lines.length} awards earned`,
    ...lines.map(({ award, confirmed, worked, done }) => {
      const mark = done ? "✅" : worked > 0 ? "◻️" : "▫️"
      const awaiting = worked > confirmed ? ` (+${fmt(worked - confirmed)} worked)` : ""
      return `${mark} \`${bar(confirmed, worked, award.goal, 10)}\` **${award.label.replace(/^AMSAT /, "")}** ${fmt(confirmed)}/${fmt(award.goal)}${awaiting}`
    }),
  ].join("  \n")
}

function num(value: JSONValue | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function tallyMarkdown(t: ClaimsTally): string {
  const lines = [`**${t.label}**`]
  const goal = num(t.goal)
  const confirmed = num(t.confirmed) ?? 0
  if (goal) lines.push(`\`${bar(confirmed, num(t.total) ?? 0, goal)}\``)
  if (typeof t.summary === "string" && t.summary) lines.push(t.summary)
  if (typeof t.longSummary === "string" && t.longSummary) lines.push(...t.longSummary.split("\n").map((line) => `_${line}_`))
  return lines.join("  \n")
}

export function awardMarkdown(award: AwardDefinition, slots: ClaimSlot[], options: SummaryOptions): string {
  const tallies = award.summarize(slots, options)
  return [`### ${award.sponsor} ${award.label}`, ...Object.values(tallies).map(tallyMarkdown)].join("\n\n")
}

/// Which awards the panel shows: the ones this placement picked (0.2.0's
/// single `award` too), else every award switched on in Settings.
export function awardsToShow(config: Record<string, JSONValue>, enabled: (award: AwardDefinition) => boolean): AwardDefinition[] {
  const picked = Array.isArray(config.awards) ? config.awards.filter((id): id is string => typeof id === "string") : []
  if (picked.length) return AWARDS.filter((award) => picked.includes(award.id))
  const single = str(config.award)
  if (single && single !== "all") return AWARDS.filter((award) => award.id === single)
  return AWARDS.filter(enabled)
}

export function panelHook(readSettings: () => Promise<Record<string, unknown>>): PanelHook {
  return {
    async getPanels(): Promise<PanelDescriptor[]> {
      return [
        {
          key: PANEL_KEY,
          title: "AMSAT Awards",
          description: "Your progress on each satellite award, from your whole log: confirmed, worked, and what is still needed.",
          icon: "satellite-variant",
          on: ["qsoLogged", "operation"],
          multiple: true,
          form: [
            {
              type: "field",
              key: "awards",
              fieldType: "multiselect",
              label: "Awards to show",
              description: "Pick the awards you are working on. None picked shows every award switched on in Settings, Hunting, AMSAT Awards. Pick one to see its map.",
              options: AWARDS.map((award) => ({ label: `${award.sponsor} ${award.label}`, value: award.id })),
            },
            {
              type: "field",
              key: "wholeLog",
              fieldType: "checkbox",
              label: "Count every operation",
              description: "Off: only the operation you have open counts, which is quick. On: your whole log counts, as the awards do (needs a recent app).",
            },
            {
              type: "field",
              key: "view",
              fieldType: "select",
              label: "View",
              description: "Details shows the awards picked above. Quick progress shows one line for every award, switched on or not, with a check on each one you have earned.",
              options: [
                { label: "Details", value: "details" },
                { label: "Quick progress", value: "quick" },
                { label: "Quick progress, then details", value: "both" },
              ],
            },
            {
              type: "field",
              key: "lookupGrids",
              fieldType: "checkbox",
              label: "Count lookup grids",
              value: true,
              description: "When a contact has no grid typed in, count the grid the callsign lookup suggested (the station's home grid). Satellite operators often travel, so the grid they send is the one that counts.",
            },
            { type: "field", key: "hideMap", fieldType: "checkbox", label: "Hide the map", description: "A single award shows a map of what you have crossed off. Switch this on to leave it out." },
          ],
        },
      ]
    },

    async render({ operation, config }: PanelRenderArgs, ctx: HookContext): Promise<PanelContent> {
      const settings = await readSettings()
      const options: SummaryOptions = typeof settings.homeGrid === "string" ? { homeGrid: settings.homeGrid } : {}
      const enabled = (award: AwardDefinition) => (typeof settings[`award_${award.id}`] === "boolean" ? (settings[`award_${award.id}`] as boolean) : award.defaultOn)
      const awards = awardsToShow(config ?? {}, enabled)

      const { qsos, wholeLog, operations } = await readLog(operation, ctx, config?.wholeLog === true)
      const stationCall = str(operation.stationCall) ?? str(operation.operatorCall)
      const holder = stationCall ? baseCall(stationCall) : undefined

      const view = str(config?.view) ?? "details"
      const lookupGrids = config?.lookupGrids !== false
      const quick = view === "quick" || view === "both" ? quickMarkdown(quickLines(qsos, holder, options, lookupGrids)) : undefined
      const single = view !== "quick" && awards.length === 1 ? awards[0] : undefined
      const showMap = !!single?.map && config?.hideMap !== true
      const sections = (view === "quick" ? [] : awards).map((award) => {
        const slots = slotsFor(award, qsos, holder, lookupGrids)
        const fromLookup = lookupGrids ? lookupOnlyGrids(award, qsos, holder) : []
        const note = fromLookup.length
          ? `\n\n_${fromLookup.length === 1 ? "One grid here comes" : `${fromLookup.length} grids here come`} from callsign lookups, the station's home grid, because no grid was typed on the contact: ${fromLookup.join(", ")}. Type the grid the station sent to be sure; turn off "Count lookup grids" in this panel's settings to leave them out._`
          : ""
        const text = awardMarkdown(award, slots, options) + note
        return showMap && award.map ? `${text}\n\n${mapMarkdown(award.map, slots, options)}` : text
      })
      const satelliteContacts = qsos.filter((qso) => isContact(qso) && satelliteOf(qso) && (!holder || baseCall(str(obj(qso.our).call) ?? "") === holder)).length
      const scope = wholeLog
        ? `${satelliteContacts.toLocaleString("en-US")} satellite contacts${holder ? ` as ${holder}` : ""} across ${operations.toLocaleString("en-US")} operations.`
        : config?.wholeLog === true
          ? `${satelliteContacts.toLocaleString("en-US")} satellite contacts in this operation only: this version of the app cannot read your whole log for a panel.`
          : `${satelliteContacts.toLocaleString("en-US")} satellite contacts in this operation. Switch on "Count every operation" in this panel's settings to count your whole log.`
      const legend = showMap ? "■ confirmed (green) · ▣ worked, awaiting QSL (amber) · □ to go (grey)" : "■ confirmed · ▣ worked, awaiting QSL · □ to go"
      const empty = view === "quick" ? [] : ["No awards to show. Pick some with the gear on this panel, or switch them on in Settings, Hunting, AMSAT Awards."]
      const content = [`_${scope}_  \n_${legend}_`, ...(quick ? [quick] : []), ...(sections.length ? sections : empty)].join("\n\n---\n\n")
      const title = view === "quick" ? "Award Progress" : single?.label
      return { kind: "markdown", content, ...(title ? { title } : {}) }
    },
  }
}
