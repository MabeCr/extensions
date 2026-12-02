// Copyright © 2026 Robert Jackson
// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { sign, verify, X509Certificate } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { gunzipSync } from 'node:zlib'
import type {
  AccountHook,
  ExtensionDefinition,
  HookContext,
  PushRequest,
  PushScope,
  TransferHook,
} from '@ham2k/extension-sdk'
import manifest from '../../manifest.json' with { type: 'json' }
import stored from '../fixtures/certificate.json' with { type: 'json' }
import vector from '../fixtures/vector.json' with { type: 'json' }

const fixtures = new URL('../fixtures/', import.meta.url)
const now = Date.parse('2027-01-01T00:00:00Z')

const scope: PushScope = { kind: 'chasing', stationCall: 'W1AW' }
const destination = { id: 'w1aw', label: 'W1AW', stationCall: 'W1AW' }
const request: PushRequest = {
  service: 'lotw',
  stationCall: 'W1AW',
  destination,
  records: [
    {
      uuid: 'chasing-contact',
      adif: [
        '<CALL:5>K1ABC<QSO_DATE:8>20261022<TIME_ON:6>123456<BAND:3>20m<MODE:3>FT8' +
          '<FREQ:6>14.074<STATION_CALLSIGN:4>W1AW<MY_DXCC:3>291<MY_GRIDSQUARE:6>FN31pr' +
          '<QTH:10>São Tomé <MY_STATE:2>CT<MY_CNTY:10>CT,Tolland<MY_CQ_ZONE:1>5<MY_ITU_ZONE:1>8<EOR>',
      ],
    },
  ],
}

// Built by build.mjs itself, on load, and read from the directory it reports,
// rather than from a build/ left by an earlier run: the gate runs this before
// anything else builds, and a stale bundle would pass these tests for code that
// has since changed.
const bundle = import(new URL('../../build.mjs', import.meta.url).href).then(({ outDir }) =>
  readFile(join(outDir, 'index.js'), 'utf8'),
)

const sandboxModules = Promise.all(
  Object.keys(manifest.sharedDependencies).map(async (name) => {
    const loaded = await import(name)
    return [name, name === 'i18next' ? loaded.default : loaded] as const
  }),
).then(Object.fromEntries)

// Values made inside the sandbox carry its realm's prototypes, which strict
// equality compares; a structured clone rebuilds them in this realm so the
// comparison sees only their data.
const local = <T>(value: T): T => structuredClone(value)

/** The fields the account offers here; they depend on the platform. */
async function fieldsOf(account: AccountHook, ctx: HookContext) {
  const fields = account.fields
  return local(typeof fields === 'function' ? await fields({}, ctx) : (fields ?? []))
}

type Scenario = {
  status?: string
  statusUnavailable?: boolean
  expired?: boolean
  // The certificate fields whose key the app holds on this device.
  keys?: string[]
  // Extra account values, beside the first certificate.
  credentials?: Record<string, string>
}

// What the app stores for a certificate field, and what an account saved by
// 0.1 holds under the same key instead: the .p12 itself.
const certificateValue = JSON.stringify(stored)
const p12Value = async () =>
  (await readFile(new URL('synthetic-current.p12', fixtures))).toString('base64')

async function activate(scenario: Scenario = {}) {
  const [source, sharedModules, key, certPem] = await Promise.all([
    bundle,
    sandboxModules,
    readFile(new URL('key.pem', fixtures)),
    readFile(new URL('certificate.pem', fixtures)),
  ])
  const certificate = new X509Certificate(certPem)
  const serial = BigInt(`0x${certificate.serialNumber}`).toString()
  const clock = scenario.expired ? Date.parse(certificate.validTo) + 1 : now
  const credentials: Record<string, string> = {
    certificate: certificateValue,
    'certificate:name': 'W1AW.p12',
    ...scenario.credentials,
  }
  const keys = scenario.keys ?? ['certificate', 'certificate2', 'certificate3']
  const ctx: HookContext = { online: true, account: { credentials } }
  const calls: { method: string; params: Record<string, unknown> }[] = []
  let definition: ExtensionDefinition | undefined
  let account: AccountHook | undefined
  let transfer: TransferHook | undefined

  const sandbox = createContext({
    performance: { now: () => performance.now() },
    __halo: {
      sharedModules,
      defineExtension(value: ExtensionDefinition) {
        definition = value
      },
    },
  })
  runInContext(
    `globalThis.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [${clock}])) }
      static now() { return ${clock} }
    };
    Math.random = () => { throw new Error('Ambient entropy is forbidden') };`,
    sandbox,
  )
  assert.deepEqual(
    local(
      runInContext(
        '[typeof process, typeof require, typeof Buffer, typeof fetch, typeof crypto, typeof window, typeof document]',
        sandbox,
      ),
    ),
    Array.from({ length: 7 }, () => 'undefined'),
  )
  runInContext(source, sandbox, { filename: 'ham2k-lotw.js', timeout: 5000 })
  definition?.onActivation({
    registerHook(category, { hook }) {
      if (category === 'account') account = hook as AccountHook
      if (category === 'transfer') transfer = hook as TransferHook
    },
    async hostCall(method, params) {
      calls.push({ method, params })
      if (method === 'sign') {
        // The app's own refusal, as it reaches an extension.
        if (!keys.includes(params.field as string)) {
          throw new Error(
            `The account holds no certificate key for "${params.field}". Choose its certificate in the account settings.`,
          )
        }
        assert.equal(params.hash, 'SHA-1')
        return sign('sha1', Buffer.from(params.data as string, 'base64'), key).toString('base64')
      }
      if (
        method === 'fetchStrict' &&
        params.url === `https://lotw.arrl.org/lotw/crl?serial=${serial}`
      ) {
        assert.equal(params.redirect, 'error')
        assert.equal(params.method ?? 'GET', 'GET')
        assert.equal(params.bodyBase64, undefined)
        if (scenario.statusUnavailable) throw new Error('Certificate status unavailable')
        return {
          status: 200,
          body: `<LoTW_CRL><Serial>${serial}</Serial><Status>${scenario.status ?? 'Unrevoked'}</Status></LoTW_CRL>`,
        }
      }
      if (method === 'fetchStrict' && params.url === 'https://lotw.arrl.org/lotw/upload') {
        assert.equal(params.redirect, 'error')
        assert.equal(params.method, 'POST')
        return { status: 200, body: '<!-- .UPL. accepted -->' }
      }
      throw new Error(`Unexpected host method ${method}`)
    },
  })

  if (!account || !transfer?.push)
    throw new Error('The bundle did not activate LoTW account and push hooks')
  const push = transfer.push.bind(transfer)
  const posts = () => calls.filter(({ params }) => params.method === 'POST')
  const signs = () => calls.filter(({ method }) => method === 'sign')
  const statusChecks = () =>
    calls.filter(({ params }) => params.url === `https://lotw.arrl.org/lotw/crl?serial=${serial}`)
  return { account, transfer, push, ctx, credentials, calls, certificate, posts, signs, statusChecks }
}

function unpackUpload(params: Record<string, unknown>): string {
  const { bodyBase64, headers } = params
  if (typeof bodyBase64 !== 'string' || !headers || typeof headers !== 'object')
    throw new Error('Expected a binary multipart body')
  assert.equal(params.body, undefined)
  const contentType = (headers as Record<string, string>)['Content-Type']
  const boundary = /^multipart\/form-data; boundary=(\S+)$/.exec(contentType)?.[1]
  if (!boundary) throw new Error('Missing multipart boundary')
  const body = Buffer.from(bodyBase64, 'base64')
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="upfile"; filename="ham2k-log.tq8"\r\n` +
      'Content-Type: application/octet-stream\r\n\r\n',
    'ascii',
  )
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, 'ascii')
  assert.deepEqual(body.subarray(0, header.length), header)
  assert.deepEqual(body.subarray(-footer.length), footer)
  return gunzipSync(body.subarray(header.length, -footer.length)).toString('ascii')
}

test('the built extension reads the certificate the app holds, signs through the app, and records a binary upload receipt', async () => {
  const f = await activate()
  assert.equal(manifest.api, 32)
  assert.ok(manifest.hooks.includes('account'))
  assert.ok(manifest.domains.includes('lotw.arrl.org'))
  const fields = await fieldsOf(f.account, f.ctx)
  assert.ok(
    fields.some(
      (field) =>
        field.type === 'certificate' &&
        field.key === 'certificate' &&
        field.label === 'LoTW certificate (.p12)',
    ),
  )
  assert.equal(f.account.synchronizable, false)
  assert.equal(
    await f.account.testCredentials(f.credentials, f.ctx),
    'Certificate for W1AW is ready.',
  )
  assert.equal(f.statusChecks().length, 1)
  // Test's one trial signature, with the field that holds the certificate.
  assert.deepEqual(f.signs().map(({ params }) => params.field), ['certificate'])
  assert.equal(f.posts().length, 0)
  const beforeSuggestions = f.calls.length
  assert.deepEqual(
    local(
      await f.transfer.suggestDestinations(
        { service: 'lotw', scope, stationCalls: ['W1AW'] },
        f.ctx,
      ),
    ),
    [destination],
  )
  assert.equal(f.calls.length, beforeSuggestions)
  assert.deepEqual(local(await f.push(request, f.ctx)), [{ uuid: 'chasing-contact' }])
  // One signature a contact, by the field that holds W1AW's certificate,
  // over exactly the canonical text the file carries.
  assert.deepEqual(
    f.signs().slice(1).map(({ params }) => [params.field, Buffer.from(params.data as string, 'base64').toString('ascii')]),
    [['certificate', vector.canonical]],
  )
  assert.equal(f.statusChecks().length, 1)
  const posts = f.posts()
  assert.equal(posts.length, 1)
  const text = unpackUpload(posts[0].params)
  const certBase64 = f.certificate.raw.toString('base64')
  assert.ok(text.includes(`<CERTIFICATE:${certBase64.length}>${certBase64}\n`))
  const signature = /<SIGN_LOTW_V2\.0:\d+:6>([A-Za-z0-9+/=]+)\n/.exec(text)?.[1]
  assert.equal(signature, vector.signatureBase64)
  assert.ok(text.includes(`<SIGNDATA:${vector.canonical.length}>${vector.canonical}\n`))
  assert.equal(
    verify(
      'RSA-SHA1',
      Buffer.from(vector.canonical, 'ascii'),
      f.certificate.publicKey,
      Buffer.from(signature ?? '', 'base64'),
    ),
    true,
  )
})

test('a certificate whose key is not on this device fails Test, and stops the push before sending', async () => {
  // A certificate chosen on another device, or a key the app lost: the
  // app's refusal names the field key, which means nothing to the operator.
  const f = await activate({ keys: [] })
  await assert.rejects(f.push(request, f.ctx), {
    message: 'The LoTW certificate for W1AW could not sign on this device. Choose its .p12 file again.',
  })
  assert.equal(f.signs().length, 1)
  assert.equal(f.posts().length, 0)
  await assert.rejects(f.account.testCredentials(f.credentials, f.ctx), {
    message: 'The LoTW certificate for W1AW could not sign on this device. Choose its .p12 file again.',
  })
})

// Each says why, so the operator knows whether to retry, reconnect or wait.
for (const [reason, scenario, why] of [
  ['an unknown reply', { status: 'Not found' }, 'LoTW’s answer was not a certificate status'],
  ['a connection failure', { statusUnavailable: true }, 'LoTW did not answer'],
] as const) {
  test(`Account Test reports ${reason} without blocking a later upload`, async () => {
    const f = await activate(scenario)
    assert.equal(
      await f.account.testCredentials(f.credentials, f.ctx),
      `Certificate for W1AW read. LoTW certificate status could not be checked: ${why}.`,
    )
    assert.equal(f.posts().length, 0)
    assert.equal(f.statusChecks().length, 1)
    assert.deepEqual(local(await f.push(request, f.ctx)), [{ uuid: 'chasing-contact' }])
    assert.equal(f.statusChecks().length, 1)
    assert.equal(f.posts().length, 1)
  })
}

test('Account Test can read the certificate and prove its key while offline', async () => {
  // The key is on this device, so only the status lookup needs the network.
  const f = await activate()
  assert.equal(
    await f.account.testCredentials(f.credentials, { ...f.ctx, online: false }),
    'Certificate for W1AW read. LoTW certificate status could not be checked: this device is offline.',
  )
  assert.deepEqual(f.calls.map(({ method }) => method), ['sign'])
})

for (const [status, message] of [
  ['Revoked', /LoTW reports the certificate for W1AW was revoked\./],
  ['Superceded', /LoTW reports the certificate for W1AW was replaced\./],
] as const) {
  test(`Account Test reports that LoTW returned ${status}`, async () => {
    const f = await activate({ status })
    await assert.rejects(f.account.testCredentials(f.credentials, f.ctx), { message })
    assert.equal(f.statusChecks().length, 1)
    assert.equal(f.posts().length, 0)
  })
}

test('a valid saved certificate can upload without running Account Test', async () => {
  const f = await activate({ statusUnavailable: true })
  assert.deepEqual(local(await f.push(request, f.ctx)), [{ uuid: 'chasing-contact' }])
  assert.equal(f.statusChecks().length, 0)
  assert.equal(f.posts().length, 1)
})

test('an expired certificate stops a push before any network request', async () => {
  const f = await activate({ expired: true })
  // Named and dated: with three certificates, "a certificate expired" leaves
  // the operator guessing which one to renew.
  await assert.rejects(f.push(request, f.ctx), {
    message:
      'The LoTW certificate for W1AW expired on 2030-10-21. Renew it in TQSL, then choose the new .p12 file.',
  })
  assert.equal(f.calls.length, 0)
})

test('an account saved by 0.1 asks for each file again and uploads nothing', async () => {
  // Such an account holds the .p12 and its password under these keys; the
  // app holds no key for that file, so nothing could be signed and sent.
  const p12 = await p12Value()
  const f = await activate({ credentials: { certificate: p12, certificatePassword: 'ferry-fixture' } })
  const message =
    'Choose the LoTW certificate file (.p12) again. The app now keeps its key, and the file chosen before does not sign.'
  await assert.rejects(f.account.testCredentials(f.credentials, f.ctx), { message })
  await assert.rejects(
    f.transfer.suggestDestinations({ service: 'lotw', scope, stationCalls: ['W1AW'] }, f.ctx),
    { message },
  )
  await assert.rejects(f.push(request, f.ctx), { message })
  assert.equal(f.calls.length, 0)
})

test('two certificates for one callsign fail Account Test and offer no upload', async () => {
  // Save runs no Test, so Exports must refuse too: an upload would sign with
  // whichever comes first, which may be the one LoTW replaced.
  const f = await activate({ credentials: { certificate2: certificateValue } })
  const message = 'Two of the LoTW certificates are for W1AW. Keep only the latest one.'
  await assert.rejects(f.account.testCredentials(f.credentials, f.ctx), { message })
  await assert.rejects(
    f.transfer.suggestDestinations({ service: 'lotw', scope, stationCalls: ['W1AW'] }, f.ctx),
    { message },
  )
})

test('a certificate that cannot be read does not stop another callsign uploading', async () => {
  const p12 = await p12Value()
  const cases: Record<string, string>[] = [
    { certificate2: p12 },
    // The broken one first: the search must go on past it.
    { certificate: p12, certificate2: certificateValue },
  ]
  for (const credentials of cases) {
    const f = await activate({ credentials })
    assert.deepEqual(
      local(
        await f.transfer.suggestDestinations(
          { service: 'lotw', scope, stationCalls: ['W1AW'] },
          f.ctx,
        ),
      ),
      [destination],
    )
    assert.deepEqual(local(await f.push(request, f.ctx)), [{ uuid: 'chasing-contact' }])
    assert.equal(f.posts().length, 1)
    // Account Test still names the one that failed, so the operator fixes it.
    await assert.rejects(f.account.testCredentials(f.credentials, f.ctx), {
      message: /^Choose the (second )?LoTW certificate file \(\.p12\) again\./,
    })
  }
})

test('a certificate that cannot be read says why where its callsign would be offered', async () => {
  // Without the reason, the LoTW row for a broken certificate's callsign
  // simply is not there, and nothing says what to fix.
  const personal = {
    ...stored,
    subject: stored.subject.filter(({ oid }) => !oid.startsWith('1.3.6.1.4.1.12348')),
  }
  const f = await activate({ credentials: { certificate2: JSON.stringify(personal) } })
  const suggest = (stationCalls: string[]) =>
    f.transfer.suggestDestinations(
      { service: 'lotw', scope: { kind: 'log' }, stationCalls },
      f.ctx,
    )
  await assert.rejects(suggest(['K1ABC']), {
    message:
      'The second LoTW certificate is not a TQSL callsign certificate. Choose the .p12 file you saved from TQSL.',
  })
  // A callsign whose certificate reads still gets its row.
  assert.deepEqual(local(await suggest(['K1ABC', 'W1AW'])), [destination])
  assert.deepEqual(local(await suggest([])), [])
})
