// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Against a SOTA that answers as api-db2 did when probed: `uploads/verify`
// flags without writing, and calls an activation the account already holds
// elsewhere a duplicate unless the post names that upload's id; a post with
// an id replaces that upload whole; `uploads/data` returns ISO dates.
//
// The traps: an activation split across calls, or a push repeated after a
// failure, must land in the upload already there, never beside it, and
// rewriting an upload must never lose what it held that the app did not send.

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FetchOptions, HookContext, PushRecord, PushScope } from '@ham2k/extension-sdk'
import { adif } from './testAdif.ts'
import { createSotaTransferHook } from './transfer.ts'

const SUMMITS = new Set(['W2/GC-001', 'W2/GC-002', 'W2/GC-107'])
const BANDS = new Set(['VLF', '1.8MHz', '3.5MHz', '5MHz', '7MHz', '10MHz', '14MHz', '18MHz', '21MHz', '24MHz', '28MHz', '50MHz', '144MHz', '433MHz'])

type Body = { id?: number; activations: any[]; chases: any[]; s2s: any[] }

const iso = (date: string) => {
  const [d, m, y] = date.split('/')
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
}
const validDate = (date: unknown) => typeof date === 'string' && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(date)

class FakeSota {
  uploads = new Map<number, { body: Body; at: string }>()
  posts: { body: Body; idempotent?: boolean }[] = []
  nextId = 1000
  serverError = false

  held(body: Body, at = '2026-11-02 08:00:00') {
    const id = this.nextId++
    this.uploads.set(id, { body: structuredClone(body), at })
    return id
  }

  verify(body: Body) {
    const elsewhere = [...this.uploads].filter(([id]) => id !== body.id).map(([, upload]) => upload.body)
    return {
      activations: body.activations.map((a) => ({
        validSummit: SUMMITS.has(a.summit),
        validDate: validDate(a.date),
        validCallsign: true,
        duplicate: elsewhere.some((b) => b.activations.some((h) => h.summit === a.summit && h.date === a.date && h.ownCallsign === a.ownCallsign)),
        qsos: a.qsos.map((q: any) => ({
          validS2SSummit: !q.s2sSummitCode || SUMMITS.has(q.s2sSummitCode),
          validDate: validDate(q.date),
          validTime: /^\d\d:\d\d$/.test(q.time),
          validBand: BANDS.has(q.band),
          validMode: true,
          validCallsign: /^[A-Z0-9/]+$/i.test(q.callsign),
        })),
      })),
      chases: body.chases.map((c) => ({
        validSummit: true,
        validTime: /^\d\d:\d\d$/.test(c.timeStr),
        validDate: validDate(c.date),
        validMode: true,
        validBand: BANDS.has(c.band),
        validChaser: true,
        validS2SSummit: SUMMITS.has(c.s2sSummitCode),
        duplicate: elsewhere.some((b) => b.chases.some((h) => h.s2sSummitCode === c.s2sSummitCode && h.date === c.date && h.timeStr === c.timeStr)),
      })),
      s2s: body.s2s.map(() => ({ duplicate: false })),
    }
  }

  async fetch(path: string, options: FetchOptions & { idempotent?: boolean }) {
    const reply = (value: unknown) => ({ status: 200, body: JSON.stringify(value) })
    const body = options.body === undefined ? undefined : (JSON.parse(String(options.body)) as Body)
    if (path === 'uploads/verify') return reply(this.verify(body!))
    if (path === 'uploads' && options.method === 'POST') {
      this.posts.push({ body: body!, idempotent: options.idempotent })
      if (this.serverError) return { status: 500, body: '<html>' }
      const { id: replacing, ...contents } = body!
      if (replacing !== undefined && !this.uploads.has(replacing)) return reply({ error: 'no such upload' })
      const id = replacing ?? this.nextId++
      this.uploads.set(id, { body: contents, at: '2026-11-02 09:00:00' })
      return reply({ chaser: contents.chases.length, activator: [contents.activations.length, 0, 0], s2s: contents.s2s.length, error: null, id })
    }
    if (path === 'uploads') return reply([...this.uploads].map(([UploadID, { at }]) => ({ UploadID, UserID: 1, Timestamp: at })))
    const data = /^uploads\/data\/(\d+)$/.exec(path)
    if (data) {
      const { body: held } = this.uploads.get(Number(data[1]))!
      const dated = (item: any) => ({ ...item, date: iso(item.date) })
      return reply({
        activations: held.activations.map((a) => ({ ...dated(a), qsos: a.qsos.map((q: any) => ({ ...dated(q), id: null })) })),
        chases: held.chases.map(dated),
        s2s: held.s2s.map(dated),
        id: null,
      })
    }
    return { status: 404, body: '' }
  }

  /// Every activation contact SOTA holds, as `summit date time call`.
  contacts() {
    return [...this.uploads.values()].flatMap(({ body }) =>
      body.activations.flatMap((a) => a.qsos.map((q: any) => `${a.summit} ${a.date} ${q.time} ${q.callsign}`)),
    )
  }
}

const ctx: HookContext = { online: true }
const fields = { STATION_CALLSIGN: 'KI2D', QSO_DATE: '20261101', BAND: '20m', MODE: 'SSB', MY_SOTA_REF: 'W2/GC-001' }
const contact = (n: number, extra: Record<string, string> = {}): PushRecord => ({
  uuid: `q${n}`,
  adif: [adif({ ...fields, CALL: `N${n}CALL`, TIME_ON: `10${String(n).padStart(2, '0')}00`, ...extra })],
})
const contacts = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => contact(from + i))

function bench() {
  const sota = new FakeSota()
  const hook = createSotaTransferHook({ fetch: (path, options) => sota.fetch(path, options), hasAccount: () => true })
  const push = (records: PushRecord[]) =>
    hook.push({ service: 'sota', stationCall: 'KI2D', destination: { id: 'main' }, records }, ctx)
  return { sota, hook, push }
}

test('an activation goes up as one upload, and each contact keeps its upload’s id', async () => {
  const { sota, push } = bench()
  const results = await push(contacts(1, 3))
  assert.equal(sota.uploads.size, 1)
  const [id] = sota.uploads.keys()
  assert.deepEqual(results.map((r) => [r.uuid, r.error, r.id?.split(' ')[0]]), [
    ['q1', undefined, String(id)],
    ['q2', undefined, String(id)],
    ['q3', undefined, String(id)],
  ])
  assert.equal(results[0].id, `${id} 2026-11-01 10:01 N1CALL 14MHz`)
})

test('an activation split across calls lands in the one upload, as an app sending 25 at a time splits it', async () => {
  const { sota, push } = bench()
  await push(contacts(1, 25))
  const results = await push(contacts(26, 30))
  assert.equal(sota.uploads.size, 1)
  assert.equal(sota.contacts().length, 30)
  assert.ok(results.every((r) => !r.error && r.id?.startsWith(`${[...sota.uploads.keys()][0]} `)))
})

test('a push repeated after a failure adds nothing twice', async () => {
  const { sota, push } = bench()
  await push(contacts(1, 3))
  const posts = sota.posts.length
  const results = await push(contacts(1, 4))
  assert.equal(sota.uploads.size, 1)
  assert.deepEqual(sota.contacts().map((c) => c.split(' ')[3]), ['N1CALL', 'N2CALL', 'N3CALL', 'N4CALL'])
  assert.equal(sota.posts.length, posts + 1)
  assert.ok(results.every((r) => !r.error))
  // Nothing missing, nothing posted.
  await push(contacts(1, 4))
  assert.equal(sota.posts.length, posts + 1)
})

test('a merge keeps all the upload held that the app never sent', async () => {
  const { sota, push } = bench()
  const other = { ownCallsign: 'KI2D', date: '2/11/2026', summit: 'W2/GC-002', qsos: [{ date: '2/11/2026', time: '12:00', callsign: 'W1AW', band: '7MHz', mode: 'CW', comments: 'kept', s2sSummitCode: '', location: '41.7,-72.7' }] }
  const mine = { ownCallsign: 'KI2D', date: '1/11/2026', summit: 'W2/GC-001', qsos: [{ date: '1/11/2026', time: '09:00', callsign: 'K1ABC', band: '14MHz', mode: 'SSB', comments: 'from a CSV', s2sSummitCode: '', location: '' }] }
  const chase = { ownCallsign: 'KI2D', summitCode: '', date: '3/11/2026', timeStr: '15:00', otherCallsign: 'W1AW/P', s2sSummitCode: 'W2/GC-107', band: '14MHz', mode: 'SSB', notes: 'n', location: '', swl: false }
  const id = sota.held({ activations: [other, mine], chases: [chase], s2s: [] })
  const results = await push([contact(1)])
  assert.ok(results.every((r) => !r.error && r.id?.startsWith(`${id} `)))
  const after = sota.uploads.get(id)!.body
  // Read back, a contact carries SOTA's `id: null`, and goes back with it.
  const readBack = (qso: object) => ({ ...qso, id: null })
  assert.deepEqual(after.activations[0], { ...other, qsos: other.qsos.map(readBack) })
  assert.deepEqual(after.activations[1].qsos.map((q: any) => q.callsign), ['K1ABC', 'N1CALL'])
  assert.deepEqual(after.activations[1].qsos[0], readBack(mine.qsos[0]))
  assert.deepEqual(after.chases, [chase])
})

test('a merge SOTA’s check refuses leaves the upload as it was', async () => {
  const { sota, push } = bench()
  const refused = { ownCallsign: 'KI2D', date: '1/11/2026', summit: 'W2/GC-001', qsos: [{ date: '1/11/2026', time: '09:00', callsign: 'K1ABC', band: '14.310MHz', mode: 'SSB', comments: '', s2sSummitCode: '', location: '' }] }
  const id = sota.held({ activations: [refused], chases: [], s2s: [] })
  const results = await push([contact(1)])
  assert.match(results[0].error ?? '', new RegExp(`upload ${id}`))
  assert.equal(sota.posts.length, 0)
})

test('an activation SOTA holds where the app cannot find it is refused, and nothing is posted', async () => {
  const { sota, push } = bench()
  // Stamped before the activation: an upload made earlier cannot hold it.
  sota.held({ activations: [{ ownCallsign: 'KI2D', date: '1/11/2026', summit: 'W2/GC-001', qsos: [] }], chases: [], s2s: [] }, '2026-10-01 00:00:00')
  const results = await push([contact(1)])
  assert.match(results[0].error ?? '', /could not find/)
  assert.equal(sota.posts.length, 0)
})

test('a contact SOTA’s check refuses stays unsent with its reason, and the rest go', async () => {
  const { sota, push } = bench()
  const results = await push([contact(1), contact(2, { SOTA_REF: 'W2/GC-999' }), contact(3)])
  assert.deepEqual(results.map((r) => Boolean(r.error)), [false, true, false])
  assert.match(results[1].error!, /other summit/)
  assert.equal(sota.contacts().length, 2)
})

test('chases go as chases, and a summit-to-summit contact with its s2s entry', async () => {
  const { sota, push } = bench()
  await push([contact(1, { SOTA_REF: 'W2/GC-002' }), { uuid: 'c1', adif: [adif({ ...fields, MY_SOTA_REF: undefined, CALL: 'W1AW/P', TIME_ON: '120000', SOTA_REF: 'W2/GC-107' })] }])
  const [{ body }] = sota.uploads.values()
  assert.equal(body.activations[0].qsos[0].s2sSummitCode, 'W2/GC-002')
  assert.deepEqual(body.s2s.map((s) => [s.summitCode, s.s2sSummitCode]), [['W2/GC-001', 'W2/GC-002']])
  assert.deepEqual(body.chases.map((c) => [c.otherCallsign, c.s2sSummitCode]), [['W1AW/P', 'W2/GC-107']])
})

test('a new upload is never repeated on a server error, and a replacement may be', async () => {
  const { sota, push } = bench()
  sota.serverError = true
  await assert.rejects(push([contact(1)]), /HTTP 500/)
  assert.equal(sota.posts[0].idempotent, false)
  sota.serverError = false
  await push([contact(1)])
  await push([contact(2)])
  assert.equal(sota.posts.at(-1)!.body.id !== undefined && sota.posts.at(-1)!.idempotent, true)
})

test('upload is offered for activations and chases where each can be, and only for unsent contacts', async () => {
  const { hook } = bench()
  const keys = async (scope: PushScope) => (await hook.suggestPushes({ scope }, ctx)).map((s) => [s.key, s.select.notSentTo])
  const operation: PushScope = { kind: 'operation', operation: { uuid: 'op', stationCall: 'KI2D' } }
  assert.deepEqual(await keys(operation), [['sota-activation', 'sota'], ['sota-chases', 'sota']])
  assert.deepEqual(await keys({ kind: 'chasing', stationCall: 'KI2D' }), [['sota-chases', 'sota']])
  assert.deepEqual(await keys({ kind: 'later' } as unknown as PushScope), [])
})

test('no destination for a test operation, and a reason when no account is connected', async () => {
  const sota = new FakeSota()
  const hook = createSotaTransferHook({ fetch: (path, options) => sota.fetch(path, options), hasAccount: () => false })
  const scope: PushScope = { kind: 'log' }
  assert.deepEqual(await hook.suggestDestinations({ service: 'sota', scope, stationCalls: ['KI2D/T'] }, ctx), [])
  await assert.rejects(hook.suggestDestinations({ service: 'sota', scope, stationCalls: ['KI2D'] }, ctx), /SOTAWatch account/)
})
