// Copyright © 2026 Robert Jackson
// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { HookContext } from '@ham2k/extension-sdk'
import {
  createLotwAccountHook,
  LotwCertificateFileProblem,
  type LotwAccountPorts,
  type LotwCertificateSlot,
  loadLotwAccount,
  loadLotwAccountFor,
  lotwCertificateSlots,
} from './account.ts'
import type { LotwSigningPort } from './signing.ts'

const context: HookContext = { online: false }
// What the app stores for a certificate field is its own; these tests read
// none of it, so any non-empty value stands in.
const credentials = { certificate: 'stored', 'certificate:name': 'my-private-backup.p12' }
const invalid = 'Could not read the LoTW certificate. Choose its .p12 file again.'

function fixture() {
  const signing = {
    certificate: {
      derBase64: 'AA==',
      serial: '1',
      callsign: 'W1AW',
      dxcc: 291,
      validFromMillis: 0,
      validToMillis: 100,
      qsoFrom: '2020-01-01',
    },
    signSha1: mock.fn<LotwSigningPort['signSha1']>(),
    gzip: mock.fn<LotwSigningPort['gzip']>(),
  } satisfies LotwSigningPort
  const ports = {
    loadCertificate: mock.fn(
      async (
        _credentials: Record<string, string> | undefined,
        _slot: LotwCertificateSlot,
        _ctx: HookContext,
      ): Promise<LotwSigningPort> => signing,
    ),
  } satisfies LotwAccountPorts
  return { signing, ports, hook: createLotwAccountHook(ports) }
}

async function resolved<T>(value: T | ((args: Record<string, never>, ctx: HookContext) => T | Promise<T>)) {
  return typeof value === 'function'
    ? await (value as (args: Record<string, never>, ctx: HookContext) => T | Promise<T>)({}, context)
    : value
}

test('offers three certificate fields under the keys 0.1 saved its files at, and no password fields', async () => {
  // The app opens a certificate field's file with its password and keeps the
  // key, so a password field beside it would only store the password again.
  const { hook } = fixture()
  assert.deepEqual(await resolved(hook.fields), [
    {
      key: 'certificate',
      label: 'LoTW certificate (.p12)',
      type: 'certificate',
      accept: { extensions: ['p12'] },
    },
    ...[2, 3].map((n) => ({
      key: `certificate${n}`,
      label: `Certificate ${n} (.p12)`,
      type: 'certificate',
      accept: { extensions: ['p12'] },
    })),
  ])
  assert.equal(hook.synchronizable, false)
  assert.ok(!('oauth2' in hook))
})

test('Account Test asks about every certificate at once', async () => {
  // Each lookup may wait out its own timeout, inside the host's ten seconds
  // for the whole Test: asked one after another, three would overrun it.
  const { signing, ports } = fixture()
  const calls = ['W1AW', 'K1ABC', 'N1RWJ']
  let opened = 0
  let inFlight = 0
  let most = 0
  const hook = createLotwAccountHook({
    ...ports,
    loadCertificate: async () => {
      const callsign = calls[opened++]
      return { ...signing, certificate: { ...signing.certificate, callsign, serial: callsign } }
    },
    checkCertificateStatus: async () => {
      most = Math.max(most, ++inFlight)
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight -= 1
      return 'unrevoked'
    },
  })
  const all = { ...credentials, certificate2: 'stored', certificate3: 'stored' }
  assert.equal(
    await hook.testCredentials(all, context),
    'Certificates for W1AW, K1ABC, N1RWJ are ready.',
  )
  assert.equal(most, 3)
})

test('Account Test reads the credentials it is handed, not the saved account, and uploads nothing', async () => {
  // Test runs on what the dialog holds: a certificate picked but not saved
  // yet is the one to check.
  const f = fixture()
  const currentContext: HookContext = {
    online: false,
    account: { credentials: { certificate: 'old saved credential' } },
  }
  assert.equal(
    await f.hook.testCredentials(credentials, currentContext),
    'Certificate for W1AW is ready.',
  )
  assert.deepEqual(
    f.ports.loadCertificate.mock.calls.map((call) => call.arguments),
    [[credentials, lotwCertificateSlots[0], currentContext]],
  )
  // One signature proves the key; it is never packed or sent.
  assert.equal(f.signing.signSha1.mock.callCount(), 1)
  assert.equal(f.signing.gzip.mock.callCount(), 0)
})

test('Account Test fails a certificate this device cannot sign with, in fixed words', async () => {
  // Reading the certificate succeeds without its key; without the trial
  // signature Test would call it ready and the first push would fail.
  const f = fixture()
  f.signing.signSha1.mock.mockImplementationOnce(async () => {
    throw new Error('The account holds no certificate key for "certificate".')
  })
  await assert.rejects(f.hook.testCredentials(credentials, context), {
    message: 'The LoTW certificate for W1AW could not sign on this device. Choose its .p12 file again.',
  })
})

test('a certificate that cannot be read says so in fixed words, never the reader’s', async () => {
  const f = fixture()
  const secret = 'parser detail my-private-backup.p12 certificate2'
  f.ports.loadCertificate.mock.mockImplementationOnce(async () => {
    throw new Error(secret)
  })
  await assert.rejects(f.hook.testCredentials(credentials, context), { message: invalid })
  for (const [kind, message] of [
    ['notLotw', 'The LoTW certificate is not a TQSL callsign certificate. Choose the .p12 file you saved from TQSL.'],
    ['chooseAgain', 'Choose the LoTW certificate file (.p12) again. The app now keeps its key, and the file chosen before does not sign.'],
  ] as const) {
    f.ports.loadCertificate.mock.mockImplementationOnce(async () => {
      throw new LotwCertificateFileProblem(kind)
    })
    await assert.rejects(f.hook.testCredentials(credentials, context), { message })
  }
})

test('removed or cleared account credentials cannot reopen a previously valid certificate', async () => {
  const f = fixture()
  assert.equal(await loadLotwAccount(credentials, context, f.ports), f.signing)
  const clearedCredentials: (Record<string, string> | undefined)[] = [
    undefined,
    {},
    { certificate: '', 'certificate:name': 'W1AW.p12' },
  ]
  for (const cleared of clearedCredentials) {
    f.ports.loadCertificate.mock.mockImplementationOnce(async () => {
      throw new LotwCertificateFileProblem('chooseAgain')
    })
    await assert.rejects(loadLotwAccount(cleared, context, f.ports))
  }
  // With nothing chosen anywhere, Test asks for a certificate rather than
  // calling one unreadable or asking for it "again".
  const calls = f.ports.loadCertificate.mock.callCount()
  await assert.rejects(f.hook.testCredentials({}, context), {
    message: 'Choose a LoTW certificate (.p12) in the LoTW account settings first.',
  })
  assert.equal(f.ports.loadCertificate.mock.callCount(), calls)
})

for (const callsign of [
  '',
  'my-private-backup.p12',
  'W1AW\nprivate password',
  'w1aw',
  'NO-CALL',
  '1234',
]) {
  test(`refuses an invalid certificate identity without falling back to the filename: ${callsign}`, async () => {
    const f = fixture()
    f.signing.certificate.callsign = callsign
    await assert.rejects(f.hook.testCredentials(credentials, context), { message: invalid })
  })
}

/** A port whose certificate's callsign is its field's stored value. */
function byCallsign(failing: string[] = []) {
  const f = fixture()
  const ports = {
    ...f.ports,
    loadCertificate: mock.fn(
      async (
        stored: Record<string, string> | undefined,
        slot: LotwCertificateSlot,
      ): Promise<LotwSigningPort> => {
        const callsign = stored?.[slot.field] ?? ''
        if (failing.includes(callsign)) throw new Error(`parser detail for ${callsign}`)
        return { ...f.signing, certificate: { ...f.signing.certificate, callsign } }
      },
    ),
  } satisfies LotwAccountPorts
  return { ports, hook: createLotwAccountHook(ports) }
}

test('Account Test reads every certificate and names each callsign', async () => {
  const { hook } = byCallsign()
  assert.equal(
    await hook.testCredentials({ certificate: 'W1AW', certificate3: 'N1RWJ' }, context),
    'Certificates for W1AW, N1RWJ are ready.',
  )
  await assert.rejects(hook.testCredentials({ certificate: 'W1AW', certificate2: 'W1AW' }, context), {
    message: 'Two of the LoTW certificates are for W1AW. Keep only the latest one.',
  })
  // A certificate that fails names its slot and nothing it read.
  await assert.rejects(
    byCallsign(['N1RWJ']).hook.testCredentials({ certificate: 'W1AW', certificate2: 'N1RWJ' }, context),
    { message: 'Could not read the second LoTW certificate. Choose its .p12 file again.' },
  )
})

test('an upload reads the certificate for its callsign, past one that fails', async () => {
  const { ports } = byCallsign(['K1ABC'])
  const credentials = { certificate: 'K1ABC', certificate2: 'W1AW', certificate3: 'N1RWJ' }
  const signing = await loadLotwAccountFor(credentials, context, ports, 'N1RWJ')
  assert.equal(signing.certificate.callsign, 'N1RWJ')
  // It stops at the match: a third certificate is not read for the second's call.
  ports.loadCertificate.mock.resetCalls()
  await loadLotwAccountFor(credentials, context, ports, 'W1AW')
  assert.equal(ports.loadCertificate.mock.callCount(), 2)
  // With no match, the failure is what the operator sees, not a callsign search.
  await assert.rejects(loadLotwAccountFor(credentials, context, ports, 'KA1XYZ'), {
    message: invalid,
  })
  await assert.rejects(loadLotwAccountFor({ certificate: 'W1AW' }, context, ports, 'N1RWJ'), {
    message: 'None of the LoTW certificates is for N1RWJ.',
  })
})
