// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Uploads activations and chases to the SOTA database, as its own upload page
// does: a dry run first (`uploads/verify`), then `POST uploads`.
//
// SOTA holds one activation of a summit per callsign and day, and refuses a
// second. A contact for an activation SOTA already holds, uploaded earlier
// from here or anywhere else, is merged into that upload instead: its
// contents read back, the contact added, and the whole re-posted under its
// id, which replaces it. So a push repeated after a failure, or an
// activation split across calls, adds what is missing and duplicates nothing.

import {
  type DestinationsRequest,
  type FetchOptions,
  type FetchResponse,
  type HookContext,
  isTestOperation,
  type PushRecordResult,
  type PushRequest,
  type PushSuggestionsRequest,
  type TransferHook,
} from '@ham2k/extension-sdk'
import { tFor } from '../i18n.ts'
import {
  isoDateFromSota,
  postFormOf,
  qsoKey,
  s2sOf,
  type SotaActivation,
  type SotaChase,
  sotaItemOf,
  SotaRecordProblem,
  type SotaUploadBody,
} from './records.ts'

export interface SotaTransferPorts {
  /// A request to `https://api-db2.sota.org.uk/<path>` with the account's
  /// token; null when no SOTA account is connected. With `idempotent: false`
  /// a server error is not retried, since the first attempt may have landed.
  fetch(path: string, options: FetchOptions & { idempotent?: boolean }, ctx: HookContext): Promise<FetchResponse | null>
  hasAccount(ctx: HookContext): boolean
}

const service = 'sota'
const destination = 'main'
const activationType = 'sotaActivation'
const huntingType = 'sota'
/// An activation of up to this many contacts arrives in one call, as one
/// upload. Apps before extension API 33 send 25 and the merge joins them.
const chunkSize = 500
/// The uploads, newest first, searched for the one holding an activation.
const searchedUploads = 10
const unreadable = 'Could not read this contact for SOTA.'
// `chunkSize` is extension API 33's, which the SDK this builds against does
// not describe; an older app reads past it.
const services = [{ key: service, label: 'SOTA', chunkSize }]
const flagNames: Record<string, string> = {
  validSummit: 'summit',
  validS2SSummit: 'other summit',
  validDate: 'date',
  validTime: 'time',
  validBand: 'band',
  validMode: 'mode',
  validCallsign: 'callsign',
  validChaser: 'callsign',
}

type Flags = Record<string, unknown> & { qsos?: Record<string, unknown>[] }
type Verdict = { activations: Flags[]; chases: Flags[] }

function refused(flags: Flags | undefined): string | undefined {
  const bad = Object.entries(flags ?? {})
    .filter(([name, value]) => name.startsWith('valid') && value !== true)
    .map(([name]) => flagNames[name] ?? name.slice(5).toLowerCase())
  return bad.length > 0 ? `SOTA does not accept its ${[...new Set(bad)].join(' and ')}.` : undefined
}

function parsed<T>(response: FetchResponse | null, what: string): T {
  if (response === null) throw new Error('Connect your SOTAWatch account in Settings → Accounts, Services & Data Sources before uploading.')
  if (response.status === 401 || response.status === 403) {
    throw new Error('SOTA did not accept the account’s sign-in. Reconnect your SOTAWatch account in Settings → Accounts, Services & Data Sources.')
  }
  if (response.status !== 200) throw new Error(`SOTA refused ${what} (HTTP ${response.status}).`)
  try {
    return JSON.parse(response.body) as T
  } catch {
    throw new Error(`SOTA answered ${what} in a form the app does not read.`)
  }
}

interface Group {
  activation: SotaActivation
  uuids: string[]
}

export function createSotaTransferHook(ports: SotaTransferPorts) {
  let active = false
  return {
    label: 'SOTA',
    description: (_args: Record<string, never>, ctx: HookContext) => tFor(ctx)('uploadDescription'),
    services,

    async suggestPushes({ scope }: PushSuggestionsRequest, ctx: HookContext) {
      const t = tFor(ctx)
      const payload = { mainHandler: 'ham2k-sota' }
      const activation = {
        key: 'sota-activation',
        service,
        label: t('uploadActivation'),
        select: { activated: activationType, notSentTo: service },
        payload,
      }
      const chases = {
        key: 'sota-chases',
        service,
        label: t('uploadChases'),
        select: { hunted: huntingType, notSentTo: service },
        payload,
      }
      if (scope.kind === 'operation' || scope.kind === 'log') return [activation, chases]
      if (scope.kind === 'chasing') return [chases]
      return []
    },

    async suggestDestinations({ service: requested, stationCalls }: DestinationsRequest, ctx: HookContext) {
      if (requested !== service || !stationCalls.some((call) => !isTestOperation(call))) return []
      if (!ports.hasAccount(ctx)) throw new Error(tFor(ctx)('uploadNeedsAccount'))
      return [{ id: destination, label: tFor(ctx)('uploadDestination') }]
    },

    async push(request: PushRequest, ctx: HookContext): Promise<PushRecordResult[]> {
      if (active) throw new Error('A SOTA upload is already running.')
      if (!ctx.online) throw new Error('Connect to the internet before uploading to SOTA.')
      if (request.service !== service || request.destination?.id !== destination || isTestOperation(request.stationCall)) {
        throw new Error('This upload is not one SOTA takes.')
      }
      active = true
      try {
        return await pushRecords(request, ctx)
      } finally {
        active = false
      }
    },
  } satisfies TransferHook

  async function call<T>(path: string, ctx: HookContext, what: string, body?: unknown, idempotent = true): Promise<T> {
    const options = body === undefined
      ? { method: 'GET' as const }
      : { method: 'POST' as const, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), idempotent }
    return parsed<T>(await ports.fetch(path, options, ctx), what)
  }

  async function verify(body: SotaUploadBody, ctx: HookContext): Promise<Verdict> {
    const verdict = await call<Partial<Verdict>>('uploads/verify', ctx, 'the check', body)
    if (verdict.activations?.length !== body.activations.length || verdict.chases?.length !== body.chases.length) {
      throw new Error('SOTA answered the check in a form the app does not read.')
    }
    return verdict as Verdict
  }

  /// Posts an upload, replacing the one `body.id` names; returns its id.
  async function post(body: SotaUploadBody, ctx: HookContext): Promise<number> {
    // A new upload is not repeated on a server error: the first may have
    // landed, and a second would hold the same contacts twice.
    const answer = await call<{ id?: unknown; error?: unknown }>('uploads', ctx, 'the upload', body, body.id !== undefined)
    if (answer.error) throw new Error(`SOTA refused the upload (“${String(answer.error)}”).`)
    const id = Number(answer.id)
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('SOTA answered the upload in a form the app does not read.')
    return id
  }

  async function pushRecords(request: PushRequest, ctx: HookContext): Promise<PushRecordResult[]> {
    const results = new Map<string, PushRecordResult>()
    const groups = new Map<string, Group>()
    const chases: { chase: SotaChase; uuid: string }[] = []
    for (const record of request.records) {
      if (!record.uuid || results.has(record.uuid)) throw new Error(unreadable)
      results.set(record.uuid, { uuid: record.uuid })
      let item
      try {
        item = sotaItemOf(record, request.stationCall)
      } catch (error) {
        results.set(record.uuid, { uuid: record.uuid, error: error instanceof SotaRecordProblem ? error.message : unreadable })
        continue
      }
      if (item.kind === 'chase') {
        chases.push({ chase: item.chase, uuid: record.uuid })
        continue
      }
      // SOTA's activation is one summit, one callsign, one UTC day.
      const key = `${item.ownCallsign} ${item.summit} ${item.date}`
      const group = groups.get(key) ?? { activation: { ownCallsign: item.ownCallsign, date: item.date, summit: item.summit, qsos: [] }, uuids: [] }
      group.activation.qsos.push(item.qso)
      group.uuids.push(record.uuid)
      groups.set(key, group)
    }
    const fail = (uuid: string, error: string) => results.set(uuid, { uuid, error })
    const sent = (uuid: string, id?: string) => results.set(uuid, id === undefined ? { uuid } : { uuid, id })

    const activations = [...groups.values()]
    const verdict = await verify({ activations: activations.map((g) => g.activation), chases: chases.map((c) => c.chase), s2s: s2sOf(activations.map((g) => g.activation)) }, ctx)

    // A contact SOTA's check refuses stays unsent with its reason; the rest go.
    const fresh: Group[] = []
    const held: Group[] = []
    activations.forEach((group, index) => {
      const flags = verdict.activations[index]
      const whole = refused({ ...flags, qsos: undefined })
      const kept: Group = { activation: { ...group.activation, qsos: [] }, uuids: [] }
      group.activation.qsos.forEach((qso, at) => {
        const reason = whole ?? refused(flags.qsos?.[at])
        if (reason) return fail(group.uuids[at], reason)
        kept.activation.qsos.push(qso)
        kept.uuids.push(group.uuids[at])
      })
      if (kept.uuids.length === 0) return
      ;(flags.duplicate === true ? held : fresh).push(kept)
    })
    const freshChases = chases.filter(({ uuid }, index) => {
      const flags = verdict.chases[index]
      const reason = refused(flags)
      if (reason) fail(uuid, reason)
      // SOTA already holds this chase, from another upload: it is sent.
      else if (flags.duplicate === true) sent(uuid)
      return !reason && flags.duplicate !== true
    })

    if (fresh.length > 0 || freshChases.length > 0) {
      const body = { activations: fresh.map((g) => g.activation), chases: freshChases.map((c) => c.chase), s2s: s2sOf(fresh.map((g) => g.activation)) }
      const id = await post(body, ctx)
      for (const group of fresh) {
        group.activation.qsos.forEach((qso, at) => sent(group.uuids[at], `${id} ${qsoKey(qso.date, qso.time, qso.callsign, qso.band)}`))
      }
      for (const { chase, uuid } of freshChases) sent(uuid, `${id} ${qsoKey(chase.date, chase.timeStr, chase.otherCallsign, chase.band)}`)
    }

    if (held.length > 0) {
      const uploads = await heldUploads(ctx)
      for (const group of held) await merge(group, uploads, ctx, fail, sent)
    }
    return [...results.values()]
  }

  /// The account's uploads, newest first, each read once when first needed.
  async function heldUploads(ctx: HookContext) {
    const list = await call<{ UploadID?: unknown; Timestamp?: unknown }[]>('uploads', ctx, 'the list of uploads')
    if (!Array.isArray(list)) throw new Error('SOTA answered the list of uploads in a form the app does not read.')
    const read = new Map<number, Promise<Record<string, unknown>>>()
    return {
      list: list
        .map((upload) => ({ id: Number(upload.UploadID), at: String(upload.Timestamp ?? '') }))
        .filter((upload) => Number.isSafeInteger(upload.id))
        .sort((a, b) => b.at.localeCompare(a.at)),
      data(id: number) {
        if (!read.has(id)) read.set(id, call<Record<string, unknown>>(`uploads/data/${id}`, ctx, 'an upload'))
        return read.get(id)!
      },
      forget(id: number) {
        read.delete(id)
      },
    }
  }

  async function merge(
    group: Group,
    uploads: Awaited<ReturnType<typeof heldUploads>>,
    ctx: HookContext,
    fail: (uuid: string, error: string) => void,
    sent: (uuid: string, id?: string) => void,
  ) {
    const { activation } = group
    const date = isoDateFromSota(activation.date)
    // An upload is made after its activation: one stamped a day before it
    // (time zones aside) cannot hold it.
    const earliest = new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
    let found: { id: number; body: SotaUploadBody; index: number } | undefined
    for (const upload of uploads.list.filter((u) => u.at.slice(0, 10) >= earliest).slice(0, searchedUploads)) {
      const body = postFormOf(await uploads.data(upload.id))
      const index = body.activations.findIndex(
        (held) =>
          held.summit?.toUpperCase() === activation.summit &&
          held.date === activation.date &&
          held.ownCallsign?.toUpperCase() === activation.ownCallsign,
      )
      if (index !== -1) {
        found = { id: upload.id, body, index }
        break
      }
    }
    if (!found) {
      for (const uuid of group.uuids) {
        fail(uuid, `SOTA already holds an activation of ${activation.summit} on ${activation.date} by ${activation.ownCallsign}, in an upload the app could not find. Add the contact on sotadata.org.uk.`)
      }
      return
    }

    const { id, body, index } = found
    const target = body.activations[index]
    const holds = new Set(target.qsos.map((qso) => qsoKey(qso.date, qso.time, qso.callsign, qso.band)))
    const added = activation.qsos.filter((qso) => !holds.has(qsoKey(qso.date, qso.time, qso.callsign, qso.band)))
    if (added.length > 0) {
      const merged: SotaUploadBody = {
        id,
        activations: body.activations.map((held, at) => (at === index ? { ...held, qsos: [...held.qsos, ...added] } : held)),
        chases: body.chases,
        s2s: [...body.s2s, ...s2sOf([{ ...target, qsos: added }])],
      }
      // The upload is rewritten whole, contacts the app did not send
      // included. Should SOTA's check refuse any of it as rewritten here,
      // nothing is posted, and the upload stays as it was.
      const verdict = await verify(merged, ctx)
      const problem = [...verdict.activations, ...verdict.chases].some(
        (flags) => refused({ ...flags, qsos: undefined }) || flags.duplicate === true || (flags.qsos ?? []).some((qso) => refused(qso)),
      )
      if (problem) {
        for (const uuid of group.uuids) {
          fail(uuid, `SOTA’s check refused upload ${id} with this contact added, so it was left as it was. Add the contact on sotadata.org.uk.`)
        }
        return
      }
      await post(merged, ctx)
      uploads.forget(id)
    }
    activation.qsos.forEach((qso, at) => sent(group.uuids[at], `${id} ${qsoKey(qso.date, qso.time, qso.callsign, qso.band)}`))
  }
}
