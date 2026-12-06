// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// POTA's activation export: ONE file for every park the operation activated.
//
// POTA's uploader reads MY_POTA_REF and POTA_REF as comma-separated lists, so
// an n-fer is one file whose records name every park, and a park-to-park
// contact with an n-fer is one record naming every park hunted. The SDK's
// `activityExportHook` offers a file per activated reference, which is still
// what the other reference programs want; POTA uses it only for the operator
// who picks old-style references (`REFS`, below).
//
// Each record's MY_POTA_REF comes from the operation in force when the contact
// was made — the core hands `adifFields` each contact's own segment — so an
// operation that moves to another park at a break still writes one file, with
// every contact claiming only the parks it was actually made at.

import { activityExportHook, adifForExport, exportFilename, exportTypeDefinition, host, operationForQso, segmentsWith, startMillisOf } from "@ham2k/extension-sdk"
import type { ExportOption, ExportOptionsRequest, ExportRequest, ExportResult, ExportTypeDefinition, HookContext, JSONValue } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"

const ACTIVATION_TYPE = 'potaActivation'
const EXPORT_TYPE = `${ACTIVATION_TYPE}-adif`

/// Which fields name the parks in POTA's own files. POTA reads MY_POTA_REF and
/// POTA_REF, which list every park; MY_SIG_INFO and SIG_INFO take one park
/// each, so with them a multi-park record names its first park twice over and
/// the others once. Offered on POTA's file type (`ExportTypeDefinition.
/// choices`, extension API 25).
const SIG_FIELDS = 'sigFields'
const SIG_FIELDS_DEFAULT = 'potaRef'
const SIG_FIELDS_BOTH = 'both'

function sigFieldsChoice(ctx: { locale?: string }) {
  const t = tFor(ctx)
  return {
    key: SIG_FIELDS,
    label: t('sigFieldsLabel'),
    description: t('sigFieldsDescription'),
    options: [
      { value: SIG_FIELDS_DEFAULT, label: t('sigFieldsPotaRef') },
      { value: SIG_FIELDS_BOTH, label: t('sigFieldsBoth') },
    ],
    default: SIG_FIELDS_DEFAULT,
  }
}

/// Whether a record carries SIG/SIG_INFO and MY_SIG/MY_SIG_INFO beside the
/// POTA_REF pair. Only POTA's own files follow the operator's pick: the full
/// ADIF export is the operator's own record, and a state-park contest's file
/// that includes POTA's fields is read by a sponsor that wants SIG_INFO.
///
/// No pick at all is an app older than extension API 25: an app that shows
/// the choice always sends one, the default included. That app never offered
/// the operator a way back to SIG_INFO, so its files keep writing both.
export function writesSigFields({ mainHandler, exportSettings }: { mainHandler?: boolean; exportSettings?: { choices?: Record<string, string> } }): boolean {
  if (!mainHandler) return true
  const pick = exportSettings?.choices?.[SIG_FIELDS]
  return pick === undefined || pick === SIG_FIELDS_BOTH
}

/// How POTA's own files name the parks of an n-fer and of a park-to-park
/// contact. Lists, the default, are one file for every park and one record
/// per contact. Old style is how POTA's uploader read files before it took
/// lists, for logging software and uploads that take one park per record: a
/// file per park, naming that park alone, and a record per hunted park.
const REFS = 'refs'
const REFS_LISTS = 'lists'
const REFS_OLD_STYLE = 'oldStyle'

/// [oldStyleBefore] is the settings-panel switch an older app showed: the
/// choice's default, so an operator who turned it on keeps old-style files
/// after the app updates, until they pick otherwise. The app saves only a
/// pick, and reads an unpicked choice as its default.
function refsChoice(ctx: { locale?: string }, oldStyleBefore: boolean) {
  const t = tFor(ctx)
  return {
    key: REFS,
    label: t('refsLabel'),
    description: t('refsDescription'),
    options: [
      { value: REFS_LISTS, label: t('refsLists') },
      { value: REFS_OLD_STYLE, label: t('refsOldStyle') },
    ],
    default: oldStyleBefore ? REFS_OLD_STYLE : REFS_LISTS,
  }
}

/// The extension API whose apps tell `suggestExportOptions` the export's
/// settings. Old style is a file per park, so the pick has to be known when
/// the files are listed: on an older app it is a switch on POTA's own
/// settings panel instead (`OLD_STYLE_SETTING`), which a hook can always read.
const EXPORT_SETTINGS_API = 33

/// The settings-panel switch standing in for the `REFS` choice on an app older
/// than `EXPORT_SETTINGS_API`.
export const OLD_STYLE_SETTING = 'oldStyleRefs'

/// Whether the app offers the `REFS` choice with the export's other settings
/// and tells the listing about it, for what has only `ctx` to go on: the
/// export types and the settings panel. `ctx.apiVersion` is API 33's: an older
/// app leaves it out. The listing and the writing go by what the request
/// carries instead (`picksOldStyle`).
export function exportChoiceWorks(ctx?: HookContext): boolean {
  return ((ctx as (HookContext & { apiVersion?: number }) | undefined)?.apiVersion ?? 0) >= EXPORT_SETTINGS_API
}

/// The settings-panel switch, as stored. A failed read fails what asked,
/// naming the switch: reading it as off would quietly write the files of lists
/// for an operator who turned old style on.
export async function oldStyleSetting(key: string): Promise<boolean> {
  let settings: Record<string, JSONValue>
  try {
    settings = (await host.getSettings()) as Record<string, JSONValue>
  } catch (e) {
    throw new Error(`${key}: could not read the old-style ADIF references switch: ${e}`)
  }
  const extensions = settings?.extensions as Record<string, JSONValue> | undefined
  const mine = extensions?.[`extension_${key}`] as Record<string, JSONValue> | undefined
  return mine?.[OLD_STYLE_SETTING] === true
}

/// The settings-panel switch as the `REFS` default, or off when it can't be
/// read. The app lists every program's export types together, and one that
/// fails fails them all: a failed read costs only an operator who turned the
/// switch on with an older app and never picked since, who gets lists.
async function oldStyleBeforeOrNot(key: string): Promise<boolean> {
  try {
    return await oldStyleSetting(key)
  } catch (e) {
    host.log(`${e}; the export choice defaults to lists`)
    return false
  }
}

/// The operator's pick, wherever this app keeps it: the export's `REFS`
/// choice when [choiceSent] (an app that shows a choice always sends its pick,
/// the default included), else the settings-panel switch an older app shows.
/// A caller outside the app's export pipeline sends no settings either, and so
/// reads the switch, which an app at API 33 no longer shows: nothing it lists
/// is an upload.
async function picksOldStyle(key: string, exportSettings: { choices?: Record<string, string> } | undefined, choiceSent: boolean): Promise<boolean> {
  if (choiceSent) return exportSettings?.choices?.[REFS] === REFS_OLD_STYLE
  return oldStyleSetting(key)
}

/// Set on the operation, and every segment's, that a park's old-style file
/// hands the ADIF writer: POTA's `adifFields` hook reads it to write a record
/// per hunted park. On the operation rather than in the export settings, which
/// an app older than extension API 25 never passes to that hook.
export const OLD_STYLE_MARK = 'potaOldStyleRefs'

function markedOldStyle(operation: Record<string, JSONValue>): Record<string, JSONValue> {
  return { ...operation, [OLD_STYLE_MARK]: true }
}

/// The parks the contacts were made at, each by its own segment's operation.
function parksWorked(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[], segments: ExportRequest['segments']): Set<string> {
  return new Set(qsos.filter((qso) => !qso.deleted).flatMap((qso) => parksOf(operationForQso(operation, qso, segments)).map((p) => p.ref)))
}

interface Park {
  ref: string
  name?: string
}

function parksOf(operation: Record<string, JSONValue>): Park[] {
  const refs = (operation.refs as Record<string, JSONValue>[] | undefined) ?? []
  const parks: Park[] = []
  for (const r of refs) {
    if (r?.type !== ACTIVATION_TYPE || typeof r.ref !== 'string' || r.ref.length === 0) continue
    if (parks.some((p) => p.ref === r.ref)) continue
    parks.push({ ref: r.ref, name: typeof r.name === 'string' ? r.name : undefined })
  }
  return parks
}

/// Shared by the option and the generated result: the panel shows one and the
/// core writes the other, and the two must not disagree in front of the
/// operator.
function filenameFor(operation: Record<string, JSONValue>, qsos: Record<string, JSONValue>[], parks: Park[], compact?: boolean): string {
  return exportFilename({
    stationCall: operation.stationCall,
    ref: parks.map((p) => p.ref).join(','),
    startAtMillis: startMillisOf(operation, qsos),
    extension: 'adi',
    compact,
  })
}

/// [key] is the extension's own key: the file is that extension's log, so it
/// is the `mainHandler` the core asks for program fields, and the prefix of
/// the option's exportKey.
export function potaExportHook({ key, includeFieldsFrom }: { key: string; includeFieldsFrom?: string[] }) {
  const exportKey = `${key}-adif`
  // Old-style references' files, one per park: the SDK's per-reference export,
  // keyed `${exportKey}:<park>`, under POTA's own type and main handler.
  const perPark = activityExportHook({ key, label: 'POTA', activationType: ACTIVATION_TYPE, icon: 'pine-tree', includeFieldsFrom })

  return {
    async getExportTypes(_args?: unknown, ctx?: HookContext): Promise<ExportTypeDefinition[]> {
      return [
        {
          ...exportTypeDefinition(ACTIVATION_TYPE, 'adif', 'POTA'),
          templateCategory: 'reference',
          templateSample: { log: { ref: 'US-1234', refName: 'Example Park' }, operation: { refs: [{ type: ACTIVATION_TYPE, ref: 'US-1234' }] } },
          // Only where the listing hears of the pick; elsewhere it is a switch
          // on POTA's settings panel.
          choices: exportChoiceWorks(ctx) ? [sigFieldsChoice(ctx ?? {}), refsChoice(ctx ?? {}, await oldStyleBeforeOrNot(key))] : [sigFieldsChoice(ctx ?? {})],
        } as ExportTypeDefinition,
      ]
    },

    async suggestExportOptions(args: ExportOptionsRequest & { exportSettingsByType?: Record<string, { choices?: Record<string, string> }> }, ctx: HookContext): Promise<ExportOption[]> {
      const { operation, qsos, segments, compactFilenames } = args
      // The core lists every park any segment carries on `operation.refs`, so
      // a park moved away from at a break is still here.
      const parks = parksOf(operation)
      if (parks.length === 0) return []
      const t = tFor(ctx)

      // Settings while listing are extension API 33's.
      if (await picksOldStyle(key, args.exportSettingsByType?.[EXPORT_TYPE], args.exportSettingsByType !== undefined)) {
        // A file per park, holding the contacts of the segments at that park;
        // none for a park with no contacts, which would upload an empty log
        // for a park never activated.
        const worked = parksWorked(operation, qsos ?? [], segments)
        const options = await perPark.suggestExportOptions(args, ctx)
        return options.filter((option) => worked.has(option.ref ?? '')).map((option) => ({ ...option, instructions: t('uploadInstructionsOne') }))
      }

      const refs = parks.map((p) => p.ref)
      const option: ExportOption & { instructions: string } = {
        exportType: EXPORT_TYPE,
        exportKey,
        format: 'adif',
        label: t('adifForParks', { parks: refs.join(', ') }),
        templateData: { ref: refs.join(','), refName: parks.map((p) => p.name ?? '').filter(Boolean).join(', '), activity: 'POTA' },
        filename: filenameFor(operation, qsos ?? [], parks, compactFilenames),
        instructions: parks.length > 1 ? t('uploadInstructionsMany') : t('uploadInstructionsOne'),
        icon: 'pine-tree',
        selectedByDefault: true,
        // No `ref`, and `templateData.ref` is the joined list, which names no
        // single park: the core slices by `ref`, else by `templateData.ref`,
        // and only a value matching no park widens the slice to every
        // activated park. Setting either to one park writes a file labelled
        // for every park that holds that one park's contacts.
        refType: ACTIVATION_TYPE,
      }
      return [option]
    },

    async generateExport(args: ExportRequest, ctx: HookContext): Promise<ExportResult> {
      // A park's own file, offered only with old-style references: a panel
      // listed before the operator switched back to lists still holds its key,
      // and a file written for it would be a second upload of that park.
      const choiceSent = args.exportSettings?.choices?.[REFS] !== undefined
      if (args.exportType === EXPORT_TYPE && args.exportKey?.startsWith(`${exportKey}:`)) {
        if (!(await picksOldStyle(key, args.exportSettings, choiceSent))) throw new Error(tFor(ctx)('staleExports'))
        // The contacts the app hands over are this park's, unless they were
        // deleted since the listing: then they are none, or every other park's,
        // and the file would be empty, or claim them for this park.
        if (!parksWorked(args.operation, args.qsos ?? [], args.segments).has(args.exportKey.slice(exportKey.length + 1))) {
          throw new Error(tFor(ctx)('staleExports'))
        }
        return perPark.generateExport({ ...args, operation: markedOldStyle(args.operation), segments: segmentsWith(args.segments, markedOldStyle) }, ctx)
      }
      // Answer ONLY for the options offered above: answering for another export
      // makes the ADIF delegation below recurse into itself.
      if (args.exportType !== EXPORT_TYPE || args.exportKey !== exportKey) {
        throw new Error(`${key}: unknown export type/key '${args.exportType}' / '${args.exportKey}'`)
      }
      // The one file for every park, listed before the pick became old style:
      // an operator who wants a park per record would upload lists.
      if (await picksOldStyle(key, args.exportSettings, choiceSent)) throw new Error(tFor(ctx)('staleExports'))
      // Parks removed between listing and writing leave nothing to name the
      // file for. This checks the operation only: a contact whose segment
      // carries no park still reaches the file, without MY_POTA_REF.
      const parks = parksOf(args.operation)
      if (parks.length === 0) throw new Error(`${key}: operation has no POTA activation`)

      const content = await adifForExport({
        operation: args.operation,
        qsos: args.qsos,
        segments: args.segments,
        includePrivateData: args.includePrivateData,
        includeLookupData: args.includeLookupData,
        exportSettings: args.exportSettings,
        exportData: args.exportData,
        exportTitle: args.exportTitle,
        mainHandler: key,
        includeFieldsFrom,
      })
      return { filename: filenameFor(args.operation, args.qsos, parks, args.compactFilenames), mimeType: 'text/plain', content }
    },
  }
}
