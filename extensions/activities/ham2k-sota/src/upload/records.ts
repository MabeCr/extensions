// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// A contact as SOTA's upload API takes it, and the upload that holds it.
//
// SOTA's dry run (`uploads/verify`) checks summits, dates, times, bands and
// callsigns, but takes any mode, a band written as a frequency, and someone
// else's callsign as the activator's own. Those are held here instead: a
// mode or band SOTA does not list never leaves this file, and a contact's
// own callsign is the station callsign it was logged under.

import type { PushRecord } from '@ham2k/extension-sdk'
import { readTransferAdif } from './adif.ts'

export interface SotaQso {
  date: string
  time: string
  callsign: string
  band: string
  mode: string
  comments: string
  s2sSummitCode: string
  location: string
}

export interface SotaActivation {
  ownCallsign: string
  date: string
  summit: string
  qsos: SotaQso[]
}

export interface SotaChase {
  ownCallsign: string
  /// The chaser's own summit, which a chase from home leaves empty; the
  /// summit chased is `s2sSummitCode`.
  summitCode: string
  date: string
  timeStr: string
  otherCallsign: string
  s2sSummitCode: string
  band: string
  mode: string
  notes: string
  location: string
  swl: boolean
}

export interface SotaS2S {
  ownCallsign: string
  summitCode: string
  date: string
  timeStr: string
  otherCallsign: string
  s2sSummitCode: string
  band: string
  mode: string
  notes: string
  location: string
}

/// What `POST uploads` and `uploads/verify` take. Dates are `d/m/yyyy`; with
/// `id`, the post replaces that upload's whole contents.
export interface SotaUploadBody {
  id?: number
  activations: SotaActivation[]
  chases: SotaChase[]
  s2s: SotaS2S[]
}

/// A contact SOTA cannot take, in words the operator can act on.
export class SotaRecordProblem extends Error {}

export type SotaItem =
  | { kind: 'activation'; ownCallsign: string; summit: string; date: string; qso: SotaQso }
  | { kind: 'chase'; chase: SotaChase }

const BANDS: Record<string, string> = {
  '2190m': 'VLF',
  '630m': 'VLF',
  '560m': 'VLF',
  '160m': '1.8MHz',
  '80m': '3.5MHz',
  '60m': '5MHz',
  '40m': '7MHz',
  '30m': '10MHz',
  '20m': '14MHz',
  '17m': '18MHz',
  '15m': '21MHz',
  '12m': '24MHz',
  '10m': '28MHz',
  '8m': '40MHz',
  '6m': '50MHz',
  '5m': '60MHz',
  '4m': '70MHz',
  '2m': '144MHz',
  '1.25m': '220MHz',
  '70cm': '433MHz',
  '33cm': '900MHz',
  '23cm': '1240MHz',
  '13cm': '2.3GHz',
  '9cm': '3.4GHz',
  '6cm': '5.6GHz',
  '3cm': '10GHz',
  '1.25cm': '24GHz',
  '6mm': 'Microwave',
  '4mm': 'Microwave',
  '2.5mm': 'Microwave',
  '2mm': 'Microwave',
  '1mm': 'Microwave',
  submm: 'Microwave',
}

const DIGITAL_VOICE = new Set(['DIGITALVOICE', 'DSTAR', 'C4FM', 'DMR', 'FREEDV', 'M17'])
const IMAGES = new Set(['ATV', 'SSTV', 'FAX'])

/// SOTA's band for an ADIF band name, or undefined for one it has none for.
export function sotaBand(band: string | undefined): string | undefined {
  return BANDS[band?.trim().toLowerCase() ?? '']
}

/// One of SOTA's seven modes. Every ADIF mode not named here is a data mode.
export function sotaMode(mode: string, submode?: string): string {
  const name = mode.trim().toUpperCase()
  if (name === 'CW' || name === 'SSB' || name === 'AM' || name === 'FM') return name
  if (DIGITAL_VOICE.has(name) || DIGITAL_VOICE.has(submode?.trim().toUpperCase() ?? '')) return 'DV'
  if (IMAGES.has(name)) return 'OTHER'
  return 'DATA'
}

/// `20261101` as SOTA posts it, `1/11/2026`.
export function sotaDate(adifDate: string): string {
  return `${Number(adifDate.slice(6, 8))}/${Number(adifDate.slice(4, 6))}/${adifDate.slice(0, 4)}`
}

/// `2026-11-01`, as SOTA's upload data returns a date, to `1/11/2026`. A
/// value in any other form is returned as it is.
export function sotaDateFromIso(isoDate: unknown): unknown {
  const match = typeof isoDate === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate) : null
  return match ? `${Number(match[3])}/${Number(match[2])}/${match[1]}` : isoDate
}

/// `1/11/2026` to `2026-11-01`, to compare with SOTA's upload data.
export function isoDateFromSota(date: string): string {
  const [day, month, year] = date.split('/')
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
}

/// What tells two of one upload's contacts apart, and the second half of the
/// id a contact keeps for its upload: the date, time, other station and band.
export function qsoKey(date: string, time: string, callsign: string, band: string): string {
  const iso = /^\d{4}-/.test(date) ? date : isoDateFromSota(date)
  return `${iso} ${time} ${callsign.toUpperCase()} ${band}`
}

const fieldNames: Record<string, string> = {
  STATION_CALLSIGN: 'station callsign',
  CALL: 'callsign',
  BAND: 'band',
  MODE: 'mode',
  QSO_DATE: 'date',
  TIME_ON: 'time',
}

function required(fields: Record<string, string>, key: string): string {
  const value = fields[key]?.trim().toUpperCase()
  if (!value) throw new SotaRecordProblem(`The contact has no ${fieldNames[key] ?? key}.`)
  return value
}

/// A single summit, or none. SOTA's export writes a list where an operation
/// names several, and an activation or a chase is of one summit.
function summit(fields: Record<string, string>, key: string, whose: string): string | undefined {
  const summits = (fields[key] ?? '')
    .split(',')
    .map((ref) => ref.trim().toUpperCase())
    .filter((ref) => ref)
  if (summits.length > 1) {
    throw new SotaRecordProblem(`The contact names more than one ${whose} summit (${summits.join(', ')}).`)
  }
  return summits[0]
}

/// The activation contact or chase one record is, from the record SOTA's own
/// export would write for it.
export function sotaItemOf(record: PushRecord, stationCall: string): SotaItem {
  if (record.deleted || record.id) {
    throw new SotaRecordProblem('Contacts already uploaded to SOTA are changed on sotadata.org.uk.')
  }
  if (!Array.isArray(record.adif) || record.adif.length !== 1) {
    throw new Error('Could not read the prepared SOTA contact.')
  }
  const fields = readTransferAdif(record.adif[0])
  // The exporter writes UNKNOWN for a contact with no operation; the app
  // pushes one station callsign at a time, so that is the contact's own.
  const logged = fields.STATION_CALLSIGN === 'UNKNOWN' ? stationCall : required(fields, 'STATION_CALLSIGN')
  if (logged !== stationCall.toUpperCase()) {
    throw new SotaRecordProblem(`The contact was logged as ${logged}, not ${stationCall}.`)
  }
  const callsign = required(fields, 'CALL')
  if (!/^[A-Z0-9/]+$/.test(callsign)) throw new SotaRecordProblem(`SOTA does not take the callsign ${callsign}.`)
  const adifDate = required(fields, 'QSO_DATE')
  const adifTime = required(fields, 'TIME_ON')
  if (!/^\d{8}$/.test(adifDate)) throw new SotaRecordProblem('The contact has no valid date.')
  if (!/^\d{4}(\d{2})?$/.test(adifTime)) throw new SotaRecordProblem('The contact has no valid time.')
  const adifBand = required(fields, 'BAND')
  const band = sotaBand(adifBand)
  if (!band) throw new SotaRecordProblem(`SOTA has no band for ${adifBand.toLowerCase()}.`)
  const mode = sotaMode(required(fields, 'MODE'), fields.SUBMODE)
  const date = sotaDate(adifDate)
  const time = `${adifTime.slice(0, 2)}:${adifTime.slice(2, 4)}`
  const comments = fields.COMMENT?.trim() ?? ''
  const own = summit(fields, 'MY_SOTA_REF', 'own')
  const other = summit(fields, 'SOTA_REF', 'other')

  if (own) {
    return {
      kind: 'activation',
      ownCallsign: logged,
      summit: own,
      date,
      qso: { date, time, callsign, band, mode, comments, s2sSummitCode: other ?? '', location: '' },
    }
  }
  if (other) {
    return {
      kind: 'chase',
      chase: {
        ownCallsign: logged,
        summitCode: '',
        date,
        timeStr: time,
        otherCallsign: callsign,
        s2sSummitCode: other,
        band,
        mode,
        notes: comments,
        location: '',
        swl: false,
      },
    }
  }
  throw new SotaRecordProblem('The contact names no summit.')
}

/// The summit-to-summit entries SOTA's own upload page derives from an
/// activation's contacts with a summit on the other end.
export function s2sOf(activations: SotaActivation[]): SotaS2S[] {
  return activations.flatMap((activation) =>
    activation.qsos
      .filter((qso) => qso.s2sSummitCode)
      .map((qso) => ({
        ownCallsign: activation.ownCallsign,
        summitCode: activation.summit,
        date: qso.date,
        timeStr: qso.time,
        otherCallsign: qso.callsign,
        s2sSummitCode: qso.s2sSummitCode,
        band: qso.band,
        mode: qso.mode,
        notes: qso.comments,
        location: qso.location,
      })),
  )
}

type Item = Record<string, unknown> & { qsos?: Record<string, unknown>[] }

/// An upload as `uploads/data` returns it, rewritten as `POST uploads` takes
/// it: every date back to `d/m/yyyy`, every other field as SOTA sent it.
export function postFormOf(data: { activations?: Item[]; chases?: Item[]; s2s?: Item[] }): SotaUploadBody {
  const dated = (item: Item): Item => ({
    ...item,
    date: sotaDateFromIso(item.date),
    ...(item.qsos ? { qsos: item.qsos.map((qso) => ({ ...qso, date: sotaDateFromIso(qso.date) })) } : {}),
  })
  return {
    activations: (data.activations ?? []).map(dated) as unknown as SotaActivation[],
    chases: (data.chases ?? []).map(dated) as unknown as SotaChase[],
    s2s: (data.s2s ?? []).map(dated) as unknown as SotaS2S[],
  }
}
