// Copyright © 2026 Robert Jackson
// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import stored from '../fixtures/certificate.json' with { type: 'json' }
import { LotwCertificateFileProblem, lotwCertificateSlots } from './account.ts'
import { bytesToBase64, readLotwCertificate } from './certificate.ts'

const slot = lotwCertificateSlots[0]
const read = (view: unknown) => readLotwCertificate({ certificate: JSON.stringify(view) }, slot)
const problem = (kind: string) => (error: unknown) =>
  error instanceof LotwCertificateFileProblem && error.kind === kind
const text = (value: string) => Buffer.from(value, 'ascii').toString('base64')

/** The fixture with the extension `oid` holding `value`, or dropped when undefined. */
function withExtension(oid: string, value?: string) {
  const extensions = stored.extensions.filter((entry) => entry.oid !== oid)
  if (value !== undefined) extensions.push({ oid, critical: false, value })
  return { ...stored, extensions }
}

describe('a TQSL certificate the app opened', () => {
  it('reads the callsign, entity, QSO dates and the certificate the signed file carries', () => {
    // certificate.json is what the app stores for the synthetic .p12; the
    // PEM beside it is the same certificate, read independently.
    const certificate = new X509Certificate(
      readFileSync(new URL('../fixtures/certificate.pem', import.meta.url)),
    )
    assert.deepEqual(read(stored), {
      derBase64: certificate.raw.toString('base64'),
      serial: BigInt(`0x${certificate.serialNumber}`).toString(),
      callsign: 'W1AW',
      dxcc: 291,
      validFromMillis: Date.parse(certificate.validFrom),
      validToMillis: Date.parse(certificate.validTo),
      qsoFrom: '2020-01-01',
      qsoTo: '2030-12-31',
    })
  })

  it('reads authorizations as TQSL writes them, raw text, as well as wrapped in DER', () => {
    // The fixture wraps them; TQSL's own certificates carry the bare text.
    const raw = { ...withExtension('1.3.6.1.4.1.12348.1.4', text('291')) }
    raw.extensions = raw.extensions
      .filter((entry) => entry.oid !== '1.3.6.1.4.1.12348.1.2')
      .concat({ oid: '1.3.6.1.4.1.12348.1.2', critical: false, value: text('2021-06-01') })
    assert.partialDeepStrictEqual(read(raw), { dxcc: 291, qsoFrom: '2021-06-01' })
  })

  it('takes a certificate with no last QSO date as open-ended', () => {
    const certificate = read(withExtension('1.3.6.1.4.1.12348.1.3'))
    assert.equal(certificate.qsoTo, undefined)
  })

  it('refuses a certificate LoTW did not issue to a callsign', () => {
    // An intermediate or a personal certificate opens in the app as well as
    // a TQSL one; without these, it would offer an upload LoTW refuses.
    const noCall = { ...stored, subject: stored.subject.filter((a) => !a.oid.startsWith('1.3.6.1.4.1.12348')) }
    for (const view of [
      noCall,
      { ...stored, subject: [...stored.subject, { oid: '1.3.6.1.4.1.12348.1.1', value: 'K1ABC' }] },
      { ...stored, subject: [{ oid: '1.3.6.1.4.1.12348.1.1', value: 'NOCALL' }] },
      withExtension('1.3.6.1.4.1.12348.1.4'),
      withExtension('1.3.6.1.4.1.12348.1.4', text('999')),
      withExtension('1.3.6.1.4.1.12348.1.2'),
      withExtension('1.3.6.1.4.1.12348.1.2', text('2021-02-30')),
      withExtension('1.3.6.1.4.1.12348.1.3', text('2019-12-31')),
      withExtension('1.3.6.1.4.1.12348.1.4', Buffer.of(0x0c, 0x05, 0x32).toString('base64')),
      { ...stored, serial: '0' },
      { ...stored, notBefore: stored.notAfter + 1 },
    ]) {
      assert.throws(() => read(view), problem('notLotw'), JSON.stringify(view).slice(0, 80))
    }
  })

  it('asks for the file again where an account saved by 0.1 holds the .p12 itself', () => {
    // Such an account holds the file, Base64, under the same keys; the app holds no key for it.
    const p12 = { certificate: 'MIIKXgIBAzCCChQGCSqGSIb3DQEHAaCCCgUEggoBMIIJ/TCCBGc=' }
    assert.throws(() => readLotwCertificate(p12, slot), problem('chooseAgain'))
  })

  it('asks for a certificate where none was chosen, not for one "again"', () => {
    // "Again" would tell a new operator they chose a file that stopped working.
    assert.throws(() => readLotwCertificate({}, slot), {
      message: 'Choose a LoTW certificate (.p12) in the LoTW account settings first.',
    })
  })
})

describe('bytesToBase64', () => {
  it('matches Node for every padding', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 256]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) % 256)
      assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString('base64'))
    }
  })
})
