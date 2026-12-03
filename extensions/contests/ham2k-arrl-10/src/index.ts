// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// ARRL 10-Meter Contest — new here; app-polo never had it.
//
// Forty-eight hours of 10m, CW and phone, the second full weekend of December,
// with everyone working everyone. What a station sends depends on where it
// is: a state or province from the US, Canada and Mexico, a serial from DX, an
// ITU region from a ship. So both halves of the exchange follow a call: ours
// follows ours, set up once (and the serial counts itself), and the field for
// theirs follows theirs, contact by contact (see exchange.ts).

import { exportTypeDefinition } from "@ham2k/extension-sdk"
import { qsonToCabrillo } from "@ham2k/lib-qson-cabrillo"
import { rulesNotes, withRules } from "@ham2k/lib-contest-rules"
import { cabrilloClub, cabrilloOperators, clubField } from "@ham2k/lib-contest-station"
import { theirStateFields } from "@ham2k/lib-contest-exchange"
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
import { contestTitle, scoringHook } from "./scorer.ts"
import { TYPE } from "./type.ts"
import { ALL_SECTIONS, STATE_FOR_SECTION } from "./sections.ts"
import {
  ALL_LOCATIONS,
  adifState,
  entityOf,
  kindOf,
  locationFor,
  locationsFor,
  lookupLocation,
  normalizeLocation,
  normalizeRegion,
  normalizeSerial,
  prefixLocation,
  provinceFor,
  sendsLocation,
} from "./exchange.ts"
import type { StationKind } from "./exchange.ts"
import { HISTORY_STEM, historyLookup, loadHistory, parseHistory, removeHistory, suggestedLocation } from "./history.ts"
import { ENTRY_CLASSES, MODE_CLASSES, cabrilloCategories, contestRules } from "./entry.ts"

import manifest from "../manifest.json" with { type: "json" }

/// What a search has to contain to offer the contest. Matched as "does the
/// alias contain what was typed", so "arrl" or "10" finds it.
const ALIASES = ['ARRL 10', 'ARRL 10M', 'ARRL 10-METER', 'ARRL 10 METER', 'ARRL10', '10 METER', '10-METER', 'TEN METER']

/// The locations a table holds as selectable options, with their names — what
/// the operator searches. Built once per table: the lists are static.
const optionsCache = new Map<Record<string, string>, { code: string; name: string }[]>()

function locationOptions(table: Record<string, string>): { code: string; name: string }[] {
  let options = optionsCache.get(table)
  if (!options) {
    options = Object.keys(table).sort().map((code) => ({ code, name: table[code] }))
    optionsCache.set(table, options)
  }
  return options
}

/// Our side, as set up: what we send.
type OurKind = 'wve' | 'dx' | 'mm'

function refOfType(container: Record<string, JSONValue>, type: string): Record<string, JSONValue> | undefined {
  return (((container.refs as Record<string, JSONValue>[] | undefined) ?? [])).find((r) => r?.type === type)
}

function str(value: JSONValue | undefined): string {
  return typeof value === 'string' ? value : ''
}

/// A value as it should be shown and exported: the valid one, or else what
/// was typed — a value that isn't one is still what the operator sent or
/// copied, and dropping it would make the exchange look complete.
function asTyped(value: JSONValue | undefined, normalized: string): string {
  return normalized || String(value ?? '').replace(/\s+/g, '').toUpperCase()
}

/// Which side we're on: whatever setup said, else from our own callsign. A
/// Mexican station sends its state, as a W/VE one does.
function ourKind(operation: Record<string, JSONValue>, ref: Record<string, JSONValue> | undefined): OurKind {
  const configured = str(ref?.stationType)
  if (configured === 'wve' || configured === 'dx' || configured === 'mm') return configured
  return kindFromCall(str(operation.stationCall))
}

function kindFromCall(call: string): OurKind {
  const kind: StationKind = kindOf(call)
  return kind === 'xe' ? 'wve' : kind
}

/// A serial on a contest ref, as digits.
function serial(qso: Record<string, JSONValue>, field: string): string {
  return normalizeSerial(refOfType(qso, TYPE)?.[field])
}

/// What we send after the report on [qso]: our location, our serial or our
/// region.
function ourExchange(operation: Record<string, JSONValue>, ref: Record<string, JSONValue> | undefined, qso?: Record<string, JSONValue>): string {
  const kind = ourKind(operation, ref)
  if (kind === 'dx') return qso ? serial(qso, 'ourSerial') : ''
  if (kind === 'mm') return normalizeRegion(ref?.region)
  return asTyped(ref?.location, normalizeLocation(ref?.location))
}

/// What they sent after the report on [qso], by what their call sends.
function theirExchange(qso: Record<string, JSONValue>): string {
  const ref = refOfType(qso, TYPE)
  const call = str(((qso.their as Record<string, JSONValue>) ?? {}).call)
  const kind = kindOf(call)
  if (kind === 'dx') return serial(qso, 'theirSerial') || asTyped(ref?.theirSerial, '')
  if (kind === 'mm') return asTyped(ref?.theirRegion, normalizeRegion(ref?.theirRegion))
  return asTyped(ref?.theirLocation, locationFor(call, ref?.theirLocation))
}

/// The operator's own section, from their profile, and the state or province
/// it lies in. STICKY ON FAILURE, as in `arrl-ss`: the form re-applies a
/// field's `value` when a re-fetched definition disagrees with the previous
/// one, so a host that answers once and then cannot must not blank either
/// field in front of the operator.
let lastKnownSection = ''

async function ourSectionDefault(): Promise<string> {
  try {
    const settings = (await host.getSettings()) as Record<string, JSONValue> | undefined
    const code = str(settings?.operatorSection).trim().toUpperCase()
    lastKnownSection = code in ALL_SECTIONS ? code : ''
  } catch (e) {
    console.warn(`[arrl-10] profile settings unavailable, keeping the last section read:`, e)
  }
  return lastKnownSection
}

/// The state or province a section is in, where it names one: ENY is NY, CT
/// is CT; PR, VI and TER name none we could send.
function locationForSection(section: string): string {
  if (section === 'MDC') return 'MD'
  return normalizeLocation(STATE_FOR_SECTION[section] ?? section)
}

/// The operator's name and email from their profile, for the Cabrillo header.
async function profileDetails(): Promise<{ name: string; email: string }> {
  try {
    const settings = (await host.getSettings()) as Record<string, JSONValue> | undefined
    const line = (value: JSONValue | undefined) => str(value).replace(/\s+/g, ' ').trim()
    return { name: line(settings?.operatorName), email: line(settings?.operatorEmail) }
  } catch (e) {
    console.warn(`[arrl-10] profile settings unavailable, exporting without name and email:`, e)
    return { name: '', email: '' }
  }
}

/// How wide our serial's field is: as many characters as the next number
/// has, never under 3 and growing to 5.
async function ourSerialChars(ctx: HookContext, operation: Record<string, JSONValue>): Promise<{ min: number; ideal: number; max: number }> {
  const uuid = str(operation.uuid)
  let qsos: Record<string, JSONValue>[] = []
  try {
    qsos = (uuid && (await ctx.getQsos?.(uuid))) || []
  } catch (e) {
    // Only the field's width rides on this: a failed read must not take the
    // whole exchange row with it.
    console.warn(`[arrl-10] log unavailable, sizing our serial for 3 digits:`, e)
  }
  let highest = 0
  for (const qso of qsos) {
    const sent = parseInt(serial(qso, 'ourSerial') || '0', 10)
    if (sent > highest) highest = sent
  }
  const digits = Math.min(5, Math.max(3, String(highest + 1).length))
  return { min: digits, ideal: digits, max: 5 }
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
    }]
  },

  async operationControls(
    args: { operation: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    const t = tFor(ctx)
    const profileSection = await ourSectionDefault()
    const call = str(args.operation.stationCall)
    const select = (key: string, options: readonly string[], value: string, withUndeclared: boolean) => ({
      type: 'field' as const,
      fieldType: 'select' as const,
      key,
      label: t(`${key}Label`),
      value,
      options: [
        ...(withUndeclared ? [{ value: '', label: t('notDeclared') }] : []),
        ...options.map((option) => ({ value: option, label: t(`${key}_${option}`) })),
      ],
    })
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
                value: kindFromCall(call),
                options: [
                  { value: 'wve', label: t('stationTypeWve') },
                  { value: 'dx', label: t('stationTypeDx') },
                  { value: 'mm', label: t('stationTypeMm') },
                ],
              },
              {
                type: 'field',
                fieldType: 'text',
                key: 'location',
                label: t('ourLocationLabel'),
                placeholder: t('ourLocationPlaceholder'),
                uppercase: true,
                value: provinceFor(call, locationForSection(profileSection)) || prefixLocation(call),
                visibleWhen: { field: 'stationType', equals: 'wve' },
              },
              {
                type: 'field',
                fieldType: 'radio',
                key: 'region',
                label: t('ourRegionLabel'),
                options: [{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }],
                visibleWhen: { field: 'stationType', equals: 'mm' },
              },
              select('modeCategory', MODE_CLASSES, 'MIXED', false),
              select('entry', ENTRY_CLASSES, '', true),
              // What the rules allow, following the entry above.
              ...rulesNotes(ctx, 'entry', ENTRY_CLASSES, contestRules),
              // For the Cabrillo LOCATION, US and Canadian stations only.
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
              await clubField(ctx, TYPE),
            ],
          },
        },
      },
    ]
  },

  /// Our serial, as a DX station, then the field for what they send, which
  /// follows their call: a state or province, a serial or a region.
  async loggingControls(
    args: { operation: Record<string, JSONValue>; qso?: Record<string, JSONValue> },
    ctx: HookContext,
  ): Promise<LoggingControlDescriptor[]> {
    // Off-contest, contribute nothing. The core already refuses a primary field
    // to an activity the operation isn't running; this saves the work.
    const opRef = refOfType(args.operation, TYPE)
    if (!opRef) return []

    const t = tFor(ctx)
    const their = (args.qso?.their as Record<string, JSONValue>) ?? {}
    const call = str(their.call).trim()
    const kind = call ? kindOf(call) : 'wve'
    const control = (key: string, label: string, order: number) => ({
      key: `${TYPE}/${key}`,
      label: t(label),
      shortLabel: t(`${label}Short`),
      icon: manifest.icon,
      color: manifest.accentColor,
      order,
    })

    const controls: LoggingControlDescriptor[] = []
    // One series for the whole contest, as the rules number it.
    if (ourKind(args.operation, opRef) === 'dx') {
      controls.push({
        ...control('ourSerial', 'ourSerialLabel', 10),
        skipFocus: true,
        input: {
          kind: 'serial',
          refType: TYPE,
          field: 'ourSerial',
          sequence: { key: 'serial' },
          placeholder: '#',
          chars: await ourSerialChars(ctx, args.operation),
        },
      } as LoggingControlDescriptor)
    }

    if (kind === 'dx') {
      controls.push({
        ...control('theirSerial', 'theirSerialLabel', 20),
        input: { kind: 'text', refType: TYPE, field: 'theirSerial', numeric: true, maxLength: 5 },
      } as LoggingControlDescriptor)
    } else if (kind === 'mm') {
      controls.push({
        ...control('theirRegion', 'theirRegionLabel', 20),
        input: { kind: 'text', refType: TYPE, field: 'theirRegion', numeric: true, maxLength: 1, pattern: '[123]' },
      } as LoggingControlDescriptor)
    } else {
      // The location this station sent before, written in as a guess: the
      // core fills a field with it only while the field is empty or still
      // holds an earlier guess, so what the operator copies always stands.
      const suggested = call ? await suggestedLocation(ctx, args.operation, args.qso) : ''
      const preferred = [suggested, lookupLocation(their), prefixLocation(call)].filter((code, i, all) => code && all.indexOf(code) === i)
      controls.push({
        ...control('theirLocation', 'theirLocationLabel', 20),
        input: {
          kind: 'options',
          refType: TYPE,
          field: 'theirLocation',
          // Only what a station of their country may send, once the call
          // says which; all 97 until then.
          options: locationOptions(call ? locationsFor(call) : ALL_LOCATIONS),
          preferredCodes: preferred,
          uppercase: true,
          minCharsForSuggestions: 1,
          chars: { min: 3, ideal: 4, max: 4 },
          ...(suggested ? { suggestedValue: suggested } : {}),
        },
      } as LoggingControlDescriptor)
    }
    return controls
  },

  /// Mirrors what they sent, which this contest keeps on its own ref, into the
  /// generic `their.exchange`, and a US state or Canadian province into
  /// `their.state`, where the QSO row, ADIF's STATE, Worked All States and the
  /// map read them.
  ///
  /// Only ever a projection: the ref stays the source of truth. It projects
  /// whenever their field is present, blank included, so clearing it on an
  /// edit clears the row too.
  async processQsoBeforeSave(
    args: { qso: Record<string, JSONValue>; operation: Record<string, JSONValue> },
    _ctx: HookContext,
  ): Promise<Record<string, JSONValue> | null> {
    if (!refOfType(args.operation, TYPE)) return null
    const qsoRef = refOfType(args.qso, TYPE)
    if (!qsoRef || !['theirLocation', 'theirSerial', 'theirRegion'].some((key) => key in qsoRef)) return null
    const their = (args.qso.their as Record<string, JSONValue> | undefined) ?? {}
    const call = str(their.call)
    const location = sendsLocation(kindOf(call)) ? locationFor(call, qsoRef.theirLocation) : ''
    return { their: { exchange: theirExchange(args.qso), ...(location ? theirStateFields(their, adifState(location)) : {}) } }
  },
}

const RefHandler = {
  async validateRef({ ref }: { ref: Ref }, _ctx: HookContext) {
    return { valid: true, normalized: (ref.ref ?? '').trim() }
  },

  async decorateRef({ ref }: { ref: Ref }, ctx: HookContext): Promise<Ref> {
    const t = tFor(ctx)
    const r = ref as Record<string, JSONValue>
    const kind = str(r.stationType)
    const region = normalizeRegion(r.region)
    const sent = kind === 'dx' ? t('sendsSerial') : kind === 'mm' ? (region && t('sendsRegion', { region })) : asTyped(r.location, normalizeLocation(r.location))
    const decorated = { ...ref, program: 'Contest', label: contestTitle(), shortLabel: contestTitle(), name: sent || t('notConfigured') }
    return withRules(decorated, contestRules(r.entry))
  },

  /// "KI2D for ARRL 10" with "CT" beneath it: what we send is the one thing an
  /// operator re-reads constantly during a contest. A serial changes every
  /// contact, so a DX station's title carries none.
  async suggestOperationTitle({ ref, operation }: { ref: Ref; operation: Record<string, JSONValue> }, _ctx: HookContext) {
    const sent = ourExchange(operation ?? {}, ref as Record<string, JSONValue>)
    return { for: contestTitle(), subtitle: sent || undefined }
  },

  /// The contest's published rules.
  async linkForRef(_args: { ref: Ref }, _ctx: HookContext): Promise<RefLink | null> {
    return { url: 'https://www.arrl.org/10-meter', label: 'ARRL 10-Meter Contest' }
  },
}

/// The CONTEST line and ADIF CONTEST_ID.
const CONTEST_ID = 'ARRL-10'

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
    // Only a DX station sends a serial.
    if (ourKind(operation, opRef) === 'dx') add('STX', serial(qso, 'ourSerial'))
    // Only a DX station sends one, whatever the ref holds from before the
    // call was corrected.
    if (kindOf(str(((qso.their as Record<string, JSONValue>) ?? {}).call)) === 'dx') add('SRX', serial(qso, 'theirSerial'))
    add('STX_STRING', ourExchange(operation, opRef, qso))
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

/// The report as sent or received: whatever was logged, else 599 on CW and
/// 59 on phone.
function reportFor(qso: Record<string, JSONValue>, side: 'our' | 'their'): string {
  const sideData = (qso[side] as Record<string, JSONValue>) ?? {}
  return str(sideData.sent) || (str(qso.mode) === 'CW' ? '599' : '59')
}

/// The Cabrillo LOCATION for our station: the ARRL section for one in the US
/// or Canada, the state for a Mexican one, and DX for everyone else.
function cabrilloLocation(operation: Record<string, JSONValue>, ref: Record<string, JSONValue> | undefined): string {
  if (ourKind(operation, ref) !== 'wve') return 'DX'
  if (entityOf(str(operation.stationCall)) === 'XE') return normalizeLocation(ref?.location) || 'DX'
  const section = str(ref?.section).replace(/\s+/g, '').toUpperCase()
  return section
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
      const content = qsonToCabrillo(args.qsos, {
        headers: [
          ['CONTEST', CONTEST_ID],
          ['CALLSIGN', ourCall],
          ['OPERATORS', cabrilloOperators(operation, args.qsos)],
          ['LOCATION', cabrilloLocation(operation, opRef)],
          ...cabrilloCategories(opRef),
          ['GRID-LOCATOR', str(operation.grid)],
          ['CLUB', await cabrilloClub(opRef, TYPE)],
          ['NAME', profile.name],
          ['EMAIL', profile.email],
        ],
        // After freq, mode, date and time, each side's call, report and
        // exchange: `QSO: 28050 CW 2026-12-12 0000 W1AW 599 CT PY5EG 599 1256`.
        // What was not copied is a dash, never a column dropped.
        qsoParts: (qso) => [
          ourCall || '-',
          reportFor(qso, 'our'),
          ourExchange(operation, opRef, qso) || '-',
          str(((qso.their as Record<string, JSONValue>) ?? {}).call) || '-',
          reportFor(qso, 'their'),
          theirExchange(qso) || '-',
        ],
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

/// N1MM's call history file, by the stem its updates share. Kept a week: the
/// contributor updates it around each running, and a stale copy only costs a
/// suggestion.
const historyDataFile: DataFileDefinition = {
  key: `${manifest.key}-history`,
  name: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('historyFileName'),
  description: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('historyFileDescription'),
  url: `n1mm-history:${HISTORY_STEM}`,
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
    // The state each station sent before, for an operation running the
    // contest: below every other source (the log's own history sits at -1),
    // so it fills only what none of them answered.
    registerHook('lookup', { hook: LookupHook, key: manifest.key, priority: -2 })
    registerHook('activity', { hook: ActivityHook, key: manifest.key })
    registerHook(`ref:${TYPE}`, { hook: RefHandler, key: manifest.key })
    registerHook('adifFields', { hook: AdifFieldsHook, key: manifest.key })
    registerHook('export', { hook: ExportHook, key: manifest.key })
    registerHook('scoring', { hook: scoringHook(), key: manifest.key })
  },
})
