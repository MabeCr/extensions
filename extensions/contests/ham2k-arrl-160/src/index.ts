// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// ARRL 160-Meter Contest — new here; app-polo never had it.
//
// Forty-two hours of CW on Top Band, the first full weekend of December. The
// exchange is asymmetric, as in ARRL DX: a W/VE station sends a report and
// its ARRL/RAC section, a DX station only a report. So what is copied is a
// section from a W/VE station and nothing from a DX one, and the section
// field shows only where there is one to copy. The sections are the
// multipliers, and for a W/VE station the DXCC entities too (see scorer.ts).

import { exportTypeDefinition } from "@ham2k/extension-sdk"
import { qsonToCabrillo } from "@ham2k/lib-qson-cabrillo"
import { rulesNotes, withRules } from "@ham2k/lib-contest-rules"
import { cabrilloClub, cabrilloOperators, clubField } from "@ham2k/lib-contest-station"
import { adifForExport, defineExtension, exportFilename, host, startMillisOf } from "@ham2k/extension-sdk"
import type {
  ActivitySuggestion,
  AnnotatedCallInfo,
  DataFileDefinition,
  ExportOption,
  ExportOptionsRequest,
  ExportRequest,
  ExportResult,
  HookContext,
  JSONValue,
  LoggingControlDescriptor,
  LookupResult,
  Ref,
  RefLink,
  SuggestArgs,
} from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { nextContestDate, relevanceFor } from "./schedule.ts"
import { contestTitle, scoringHook, weAreWve } from "./scorer.ts"
import { TYPE } from "./type.ts"
import { ALL_SECTIONS } from "./sections.ts"
import { isMobileAtSeaOrAir, isWVE, normalizeRegion, normalizeSection, preferredSections, stateForSection } from "./exchange.ts"
import { HISTORY_URL, historyLookup, loadHistory, parseHistory, removeHistory, suggestedSection } from "./history.ts"
import { ENTRY_CLASSES, cabrilloCategories, contestRules } from "./entry.ts"
import { keyerSets } from "./keyer.ts"

import manifest from "../manifest.json" with { type: "json" }

/// What a search has to contain to offer the contest. Matched as "does the
/// alias contain what was typed", so "arrl" or "160" finds it.
const ALIASES = ['ARRL 160', 'ARRL 160M', 'ARRL 160-METER', 'ARRL 160 METER', 'ARRL160', '160 METER', '160-METER', 'TOP BAND']

/// Every section as a selectable option, with its name — what the operator
/// searches. Built once: the list is static.
const SECTION_OPTIONS = Object.keys(ALL_SECTIONS)
  .sort()
  .map((code) => ({ code, name: ALL_SECTIONS[code] }))

function refOfType(container: Record<string, JSONValue>, type: string): Record<string, JSONValue> | undefined {
  return (((container.refs as Record<string, JSONValue>[] | undefined) ?? [])).find((r) => r?.type === type)
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/// A section as it should be shown and exported: the valid one, or else what
/// was typed — a value that isn't one is still what the operator sent or
/// copied, and dropping it would make the exchange look complete.
function asTyped(value: JSONValue | undefined): string {
  return normalizeSection(value) || String(value ?? '').replace(/\s+/g, '').toUpperCase()
}

/// What we send after the report: our section as a W/VE station, nothing as a
/// DX one.
function ourSection(operation: Record<string, JSONValue>, ref: Record<string, JSONValue> | undefined): string {
  return weAreWve(operation, ref) ? asTyped(ref?.section) : ''
}

function theirCall(qso: Record<string, JSONValue>): string {
  return str(((qso.their as Record<string, JSONValue>) ?? {}).call)
}

/// Their section as received on [qso], or '' — always '' from a station that
/// sends none: one left on the contact from before its call was corrected to
/// a DX one is not what that station sent.
function theirSection(qso: Record<string, JSONValue>): string {
  return isWVE(theirCall(qso)) ? asTyped(refOfType(qso, TYPE)?.theirSection) : ''
}

/// What they sent after the report: a W/VE station's section, a maritime or
/// aeronautical mobile's ITU region, nothing from any other DX station.
function theirExchange(qso: Record<string, JSONValue>): string {
  if (!isMobileAtSeaOrAir(theirCall(qso))) return theirSection(qso)
  const region = refOfType(qso, TYPE)?.theirRegion
  return normalizeRegion(region) || String(region ?? '').trim()
}

/// The operator's own section, from their profile, for the setup form's
/// `value`. STICKY ON FAILURE, as in `arrl-ss`: the form re-applies a field's
/// `value` when a re-fetched definition disagrees with the previous one, so a
/// host that answers once and then cannot must not blank the section in front
/// of the operator. Empty until the first successful read.
let lastKnownSection = ''

async function ourSectionDefault(): Promise<string> {
  try {
    const settings = (await host.getSettings()) as Record<string, JSONValue> | undefined
    lastKnownSection = normalizeSection(settings?.operatorSection)
  } catch (e) {
    console.warn(`[arrl-160] profile settings unavailable, keeping the last section read:`, e)
  }
  return lastKnownSection
}

/// The operator's name and email from their profile, for the Cabrillo header.
/// Both optional and free-form in the profile, so each may be ''. A host that
/// cannot answer costs these lines, never the log itself.
async function profileDetails(): Promise<{ name: string; email: string }> {
  try {
    const settings = (await host.getSettings()) as Record<string, JSONValue> | undefined
    const line = (value: JSONValue | undefined) => str(value).replace(/\s+/g, ' ').trim()
    return { name: line(settings?.operatorName), email: line(settings?.operatorEmail) }
  } catch (e) {
    console.warn(`[arrl-160] profile settings unavailable, exporting without name and email:`, e)
    return { name: '', email: '' }
  }
}

const ActivityHook = {
  /// Offered in the activity search by NAME and by NEARNESS.
  ///
  /// Nothing is offered to an operation that already runs the contest: the
  /// picker's duplicate guard only fires for a suggestion with a `ref`, so a
  /// tapped suggestion would REPLACE the configured ref and lose its setup.
  async suggest({ operation, searchTerm }: SuggestArgs, ctx: HookContext): Promise<ActivitySuggestion[]> {
    if (refOfType(operation ?? {}, TYPE)) return []
    const t = tFor(ctx)
    const term = (searchTerm ?? '').trim().toUpperCase()
    if (term && !ALIASES.some((alias) => alias.includes(term))) return []

    const now = Date.now()
    return [{
      type: TYPE,
      // A suggestion is persisted VERBATIM and never runs through
      // `decorateRef`, so everything the operation row reads has to be here,
      // and the labels must match what `decorateRef` composes.
      program: 'Contest',
      name: `${t('activityDescription')} • ${nextContestDate(now)}`,
      label: contestTitle(),
      shortLabel: contestTitle(),
      relevance: relevanceFor(now),
      // What setup would seed, so a contest added from the search and never
      // set up keys the same exchange it scores and exports.
      stationType: weAreWve(operation ?? {}) ? 'wve' : 'dx',
    }]
  },

  async operationControls(
    args: { operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    const t = tFor(ctx)
    const profileSection = await ourSectionDefault()
    return [
      {
        key: `${TYPE}/setup`,
        label: t('activityLabel'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 10,
        input: {
          kind: 'form',
          refType: TYPE,
          form: {
            title: t('setupLabel'),
            elements: [
              {
                type: 'field',
                fieldType: 'radio',
                key: 'stationType',
                label: t('stationTypeLabel'),
                // Seeds a new setup from our own callsign; the operator only
                // has to touch it when operating from somewhere unexpected.
                value: weAreWve(args.operation) ? 'wve' : 'dx',
                options: [
                  { value: 'wve', label: t('stationTypeWve') },
                  { value: 'dx', label: t('stationTypeDx') },
                ],
              },
              // A DX station sends no section.
              {
                type: 'field',
                fieldType: 'text',
                key: 'section',
                label: t('ourSectionLabel'),
                placeholder: t('ourSectionPlaceholder'),
                uppercase: true,
                value: profileSection,
                visibleWhen: { field: 'stationType', equals: 'wve' },
              },
              {
                type: 'field',
                fieldType: 'select',
                key: 'entry',
                label: t('entryLabel'),
                value: '',
                options: [
                  { value: '', label: t('notDeclared') },
                  ...ENTRY_CLASSES.map((value) => ({ value, label: t(`entry_${value}`) })),
                ],
              },
              // What the rules allow, following the entry above.
              ...rulesNotes(ctx, 'entry', ENTRY_CLASSES, contestRules),
              await clubField(ctx, TYPE),
            ],
          },
        },
      },
    ]
  },

  /// Their section, where they send one: from every W/VE station, and so from
  /// every station a DX entrant works. A DX station sends only a report, so
  /// the field goes away once the call says the station is DX — but for a
  /// maritime or aeronautical mobile, which sends its ITU region (4.3).
  async loggingControls(
    args: { operation: Record<string, JSONValue>; qso?: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    // Off-contest, contribute nothing. The core already refuses a primary field
    // to an activity the operation isn't running; this saves the work.
    const opRef = refOfType(args.operation, TYPE)
    if (!opRef) return []

    const their = (args.qso?.their as Record<string, JSONValue>) ?? {}
    const call = str(their.call).trim()
    const t = tFor(ctx)
    if (call && isMobileAtSeaOrAir(call)) {
      return [{
        key: `${TYPE}/theirRegion`,
        label: t('regionLabel'),
        shortLabel: t('regionLabelShort'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 10,
        input: { kind: 'text', refType: TYPE, field: 'theirRegion', numeric: true, maxLength: 1, pattern: '[123]' },
      }] as LoggingControlDescriptor[]
    }
    if (call && !isWVE(call)) return []

    // The section this station sent before, written in as a guess: the core
    // fills a field with it only while the field is empty or still holds an
    // earlier guess, so what the operator copies always stands.
    const suggested = await suggestedSection(ctx, args.operation, args.qso)
    const preferred = preferredSections(their)
    return [
      {
        key: `${TYPE}/theirSection`,
        label: t('sectionLabel'),
        shortLabel: t('sectionLabelShort'),
        icon: manifest.icon,
        color: manifest.accentColor,
        order: 10,
        input: {
          kind: 'options',
          refType: TYPE,
          field: 'theirSection',
          options: SECTION_OPTIONS,
          preferredCodes: suggested ? [suggested, ...preferred.filter((code) => code !== suggested)] : preferred,
          uppercase: true,
          minCharsForSuggestions: 1,
          chars: { min: 3, ideal: 4, max: 4 },
          ...(suggested ? { suggestedValue: suggested } : {}),
        },
      },
    ] as LoggingControlDescriptor[]
  },

  /// Mirrors their section, which this contest keeps on its own ref, into the
  /// generic `their.exchange`, and the state and ARRL section it names into
  /// `their.state` and `their.arrlSection`, where the QSO row, ADIF's STATE and
  /// ARRL_SECT, Worked All States and the map read them.
  ///
  /// Only ever a projection: the ref stays the source of truth. It projects
  /// whenever the section is present, blank included, so clearing it on an
  /// edit clears the row too.
  async processQsoBeforeSave(
    args: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    _ctx: HookContext,
  ): Promise<Record<string, JSONValue> | null> {
    if (!refOfType(args.operation, TYPE)) return null
    const qsoRef = refOfType(args.qso, TYPE)
    if (!qsoRef || !('theirSection' in qsoRef || 'theirRegion' in qsoRef)) return null
    const their = (args.qso.their as Record<string, JSONValue> | undefined) ?? {}
    // A DX station's section is none, whatever the ref still holds from
    // before its call was corrected: it claims no state and no section.
    if (!isWVE(str(their.call))) {
      return { their: { exchange: theirExchange(args.qso), ...(their.arrlSection ? { arrlSection: '' } : {}) } }
    }
    const section = normalizeSection(qsoRef.theirSection)
    const patch: Record<string, JSONValue> = { exchange: theirSection(args.qso) }
    // A station's own word on where it is, ahead of whatever a lookup
    // guessed. A section that names no single state leaves the State alone.
    const state = stateForSection(section, str(their.call), str(their.state).toUpperCase())
    if (state && state !== str(their.state)) patch.state = state
    // A section that is none saves an empty one: stored, it keeps the ADIF
    // from falling back to the lookup's guess, a section never received.
    if (their.arrlSection !== section) patch.arrlSection = section
    return { their: patch }
  },
}

const RefHandler = {
  async validateRef({ ref }: { ref: Ref }, _ctx: HookContext) {
    return { valid: true, normalized: (ref.ref ?? '').trim() }
  },

  async decorateRef({ ref }: { ref: Ref }, ctx: HookContext): Promise<Ref> {
    const t = tFor(ctx)
    const r = ref as Record<string, JSONValue>
    const configured = str(r.stationType)
    const sent = configured === 'dx' ? t('sendsReportOnly') : asTyped(r.section)
    const decorated = { ...ref, program: 'Contest', label: contestTitle(), shortLabel: contestTitle(), name: sent || t('notConfigured') }
    return withRules(decorated, contestRules(r.entry))
  },

  /// "KI2D for ARRL 160" with "ENY" beneath it: what we send is the one thing
  /// an operator re-reads constantly during a contest.
  async suggestOperationTitle({ ref, operation }: { ref: Ref; operation: Record<string, JSONValue> }, _ctx: HookContext) {
    const sent = ourSection(operation ?? {}, ref as Record<string, JSONValue>)
    return { for: contestTitle(), subtitle: sent || undefined }
  },

  /// The contest's published rules.
  async linkForRef(_args: { ref: Ref }, _ctx: HookContext): Promise<RefLink | null> {
    return { url: 'https://www.arrl.org/160-meter', label: 'ARRL 160-Meter Contest' }
  },
}

/// The CONTEST line and ADIF CONTEST_ID.
const CONTEST_ID = 'ARRL-160'

const AdifFieldsHook = {
  async fieldsForOneQSO(
    { qso, operation }: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    _ctx: HookContext,
  ): Promise<{ name: string; value: string }[]> {
    const opRef = refOfType(operation, TYPE)
    if (!opRef) return []
    const fields: { name: string; value: string }[] = [{ name: 'CONTEST_ID', value: CONTEST_ID }]
    const add = (name: string, value: string) => {
      if (value) fields.push({ name, value })
    }
    add('ARRL_SECT', normalizeSection(theirSection(qso)))
    add('STX_STRING', ourSection(operation, opRef))
    add('SRX_STRING', theirExchange(qso))
    return fields
  },
}

function filenameFor(
  operation: Record<string, JSONValue>,
  qsos: Record<string, JSONValue>[],
  extension: string,
  compact?: boolean,
): string {
  return exportFilename({
    stationCall: operation.stationCall,
    activity: CONTEST_ID,
    startAtMillis: startMillisOf(operation, qsos),
    extension,
    compact,
  })
}

/// The report as sent or received: whatever was logged, else 599.
function reportFor(qso: Record<string, JSONValue>, side: 'our' | 'their'): string {
  const sideData = (qso[side] as Record<string, JSONValue>) ?? {}
  return str(sideData.sent) || '599'
}

const ExportHook = {
  async getExportTypes() {
    return [exportTypeDefinition(TYPE, 'adif', manifest.shortName), exportTypeDefinition(TYPE, 'cabrillo', manifest.shortName)]
  },

  async suggestExportOptions(args: ExportOptionsRequest, ctx: HookContext): Promise<ExportOption[]> {
    if (!refOfType(args.operation, TYPE)) return []
    const t = tFor(ctx)
    const named = (extension: string) => filenameFor(args.operation, args.qsos ?? [], extension, args.compactFilenames)
    return [
      {
        exportType: `${TYPE}-adif`,
        templateData: { activity: CONTEST_ID },
        format: 'adif',
        label: t('adifExport', { contest: manifest.shortName }),
        filename: named('adi'),
        selectedByDefault: true,
        refType: TYPE,
      },
      {
        exportType: `${TYPE}-cabrillo`,
        templateData: { activity: CONTEST_ID },
        format: 'cabrillo',
        label: t('cabrilloExport', { contest: manifest.shortName }),
        filename: named('log'),
        selectedByDefault: true,
        refType: TYPE,
      },
    ]
  },

  async generateExport(args: ExportRequest, _ctx: HookContext): Promise<ExportResult> {
    // Only the two exportTypes `suggestExportOptions` above offers. A hook that
    // answers for an exportType it never offered makes the ADIF delegation
    // recurse into itself.
    if (args.exportType !== `${TYPE}-cabrillo` && args.exportType !== `${TYPE}-adif`) {
      return { filename: '', mimeType: '', content: '' }
    }

    const operation = args.operation
    const opRef = refOfType(operation, TYPE)
    const ourCall = str(operation.stationCall)

    if (args.exportType === `${TYPE}-cabrillo`) {
      const profile = await profileDetails()
      const wve = weAreWve(operation, opRef)
      const section = ourSection(operation, opRef)
      const content = qsonToCabrillo(args.qsos, {
        headers: [
          ['CONTEST', CONTEST_ID],
          ['CALLSIGN', ourCall],
          ['OPERATORS', cabrilloOperators(operation, args.qsos)],
          // For an ARRL contest, LOCATION is the section, or DX.
          ['LOCATION', wve ? section : 'DX'],
          ...cabrilloCategories(opRef),
          ['GRID-LOCATOR', str(operation.grid)],
          ['CLUB', await cabrilloClub(opRef, TYPE)],
          ['NAME', profile.name],
          ['EMAIL', profile.email],
        ],
        // After freq, mode, date and time, each side's call, report and
        // exchange: `QSO: 1825 CW 2026-12-04 2200 W1AW 599 CT K9QZO 599 IL`.
        // A DX station sends no section, and its column reads `DX`, as N1MM's
        // logs write it — on either side; a mobile's reads its region.
        qsoParts: (qso) => {
          const call = theirCall(qso)
          const plainDx = call && !isWVE(call) && !isMobileAtSeaOrAir(call)
          return [
            ourCall || '-',
            reportFor(qso, 'our'),
            wve ? section || '-' : 'DX',
            call || '-',
            reportFor(qso, 'their'),
            theirExchange(qso) || (plainDx ? 'DX' : '-'),
          ]
        },
      })
      return {
        filename: filenameFor(operation, args.qsos, 'log', args.compactFilenames),
        mimeType: 'text/plain',
        content,
      }
    }

    const content = await adifForExport({
      operation: args.operation,
      qsos: args.qsos,
      segments: args.segments,
      includePrivateData: args.includePrivateData,
      includeLookupData: args.includeLookupData,
      exportSettings: args.exportSettings,
      exportData: args.exportData,
      exportTitle: args.exportTitle,
      // This file is the CONTEST's log, so the core exporter asks this
      // extension's `adifFields` hook and no other's.
      mainHandler: manifest.key,
    })
    return {
      filename: filenameFor(operation, args.qsos, 'adi', args.compactFilenames),
      mimeType: 'text/plain',
      content,
    }
  },
}

const LookupHook = {
  async lookupCall(
    { callInfo, operation }: { callInfo: AnnotatedCallInfo; qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    _ctx: HookContext,
  ): Promise<LookupResult> {
    return historyLookup(callInfo.call ?? '', operation)
  },
}

/// Super Check History's call history file. Kept a week: the site rebuilds
/// its files twice a week, and a stale copy only costs a suggestion.
const historyDataFile: DataFileDefinition = {
  key: `${manifest.key}-history`,
  name: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('historyFileName'),
  description: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('historyFileDescription'),
  url: HISTORY_URL,
  maxAgeInDays: 7,
  fetchType: 'raw',
  category: TYPE,
  rawToJSONData: async ({ body }) => parseHistory(body),
  onLoadRawData: (data) => loadHistory(data),
  onRemoveRawData: async () => removeHistory(),
}

defineExtension({
  ...manifest,
  onActivation({ registerHook }) {
    registerHook('dataFile', { hook: historyDataFile, key: historyDataFile.key })
    // The section each station sent before, for an operation running the
    // contest: below every other source (the log's own history sits at -1),
    // so it fills only what none of them answered.
    registerHook('lookup', { hook: LookupHook, key: manifest.key, priority: -2 })
    registerHook('activity', { hook: ActivityHook, key: manifest.key })
    registerHook(`ref:${TYPE}`, { hook: RefHandler, key: manifest.key })
    registerHook('adifFields', { hook: AdifFieldsHook, key: manifest.key })
    registerHook('export', { hook: ExportHook, key: manifest.key })
    registerHook('scoring', { hook: scoringHook(), key: manifest.key })
    registerHook('keyerSets', { hook: keyerSets, key: manifest.key })
  },
})
