// Copyright © 2026 Robert Jackson
// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
// The LoTW OIDs are adapted from the implementation credited in
// assets/LoTW-SIGNING-NOTICE.txt.
import { readAccountCertificate } from '@ham2k/extension-sdk'
import {
  LotwAccountProblem,
  LotwCertificateFileProblem,
  type LotwCertificateSlot,
} from './account.ts'
import type { LotwCertificate } from './signing.ts'

const oid = {
  call: '1.3.6.1.4.1.12348.1.1',
  first: '1.3.6.1.4.1.12348.1.2',
  last: '1.3.6.1.4.1.12348.1.3',
  dxcc: '1.3.6.1.4.1.12348.1.4',
}

// DER string types a certificate producer may wrap an authorization in.
const derStrings = new Set([0x0c, 0x13, 0x16])

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Base64, for the certificate and signatures in the signed file; the SDK exports only a decoder. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += alphabet[(n >> 18) & 63] + alphabet[(n >> 12) & 63]
    out += i + 1 < bytes.length ? alphabet[(n >> 6) & 63] : '='
    out += i + 2 < bytes.length ? alphabet[n & 63] : '='
  }
  return out
}

function ascii(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes)
}

function authorizationValue(
  extensions: { oid: string; value: Uint8Array }[],
  id: string,
): string | undefined {
  const values = extensions.filter((entry) => entry.oid === id)
  if (!values.length) return undefined
  const { value } = values[0]
  if (values.length !== 1 || value.length > 32) throw new LotwCertificateFileProblem('notLotw')
  // TQSL writes raw text. Some certificate producers wrap the text as DER.
  const raw = ascii(value)
  if (/^(?:\d{1,3}|\d{4}-\d{2}-\d{2})$/.test(raw)) return raw
  if (derStrings.has(value[0]) && value[1] === value.length - 2) return ascii(value.subarray(2))
  throw new LotwCertificateFileProblem('notLotw')
}

function authorizationDate(value: string | undefined): string {
  const millis = value ? Date.parse(`${value}T00:00:00Z`) : NaN
  if (
    !value ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(millis) ||
    new Date(millis).toISOString().slice(0, 10) !== value
  ) {
    throw new LotwCertificateFileProblem('notLotw')
  }
  return value
}

/**
 * The TQSL callsign certificate the app opened for `slot`: its callsign,
 * DXCC entity and QSO dates, read from LoTW's own subject attribute and
 * extensions. Throws a LotwCertificateFileProblem for anything else.
 */
export function readLotwCertificate(
  credentials: Record<string, string> | undefined,
  slot: LotwCertificateSlot,
): LotwCertificate {
  let view: ReturnType<typeof readAccountCertificate>
  try {
    view = readAccountCertificate(credentials, slot.field)
  } catch {
    throw new LotwCertificateFileProblem('chooseAgain')
  }
  if (!view) throw new LotwAccountProblem('missing')
  const names = view.subject.filter((attribute) => attribute.oid === oid.call)
  const callsign = names.length === 1 ? names[0].value.toUpperCase() : ''
  const dxccText = authorizationValue(view.extensions, oid.dxcc)
  const dxcc = dxccText && /^\d{1,3}$/.test(dxccText) ? Number(dxccText) : NaN
  if (
    callsign.length < 3 ||
    callsign.length > 20 ||
    !/^[A-Z0-9]+(?:\/[A-Z0-9]+)*$/.test(callsign) ||
    !/[A-Z]/.test(callsign) ||
    !/\d/.test(callsign) ||
    callsign.startsWith('0') ||
    (callsign.startsWith('1') && !/^1[AMS]/.test(callsign)) ||
    !Number.isInteger(dxcc) ||
    dxcc < 1 ||
    dxcc > 522
  ) {
    throw new LotwCertificateFileProblem('notLotw')
  }
  const qsoFrom = authorizationDate(authorizationValue(view.extensions, oid.first))
  const last = authorizationValue(view.extensions, oid.last)
  const qsoTo = last === undefined ? undefined : authorizationDate(last)
  if (
    (qsoTo && qsoTo < qsoFrom) ||
    !Number.isFinite(view.notBefore) ||
    !Number.isFinite(view.notAfter) ||
    view.notBefore > view.notAfter ||
    !/^[1-9]\d{0,48}$/.test(view.serial)
  ) {
    throw new LotwCertificateFileProblem('notLotw')
  }
  return {
    derBase64: bytesToBase64(view.der),
    serial: view.serial,
    callsign,
    dxcc,
    validFromMillis: view.notBefore,
    validToMillis: view.notAfter,
    qsoFrom,
    ...(qsoTo === undefined ? {} : { qsoTo }),
  }
}
