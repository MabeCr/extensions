// Copyright © 2026 Robert Jackson
// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import type { AccountHook, HookContext } from '@ham2k/extension-sdk'
import type { LotwCertificateStatus } from './certificate-status.ts'
import type { LotwSigningPort } from './signing.ts'

/**
 * The certificates one account holds: an operator with several callsigns has
 * one TQSL certificate for each. Each is a `certificate` field, so the app
 * opens the .p12 and keeps its key. An account saved by 0.1 holds the .p12
 * itself under the same keys, which reads as a certificate to choose again.
 */
export const lotwCertificateSlots = [
  { field: 'certificate', ordinal: '' },
  { field: 'certificate2', ordinal: 'second ' },
  { field: 'certificate3', ordinal: 'third ' },
] as const

export type LotwCertificateSlot = (typeof lotwCertificateSlots)[number]

/** The slots the operator chose a certificate for, in order. */
export function filledLotwSlots(
  credentials: Record<string, string> | undefined,
): LotwCertificateSlot[] {
  return lotwCertificateSlots.filter((slot) => !!credentials?.[slot.field])
}

export interface LotwAccountPorts {
  // Read the certificate the app opened for `slot` and check it is a TQSL
  // callsign certificate. Its signer signs through the app, which holds the key.
  loadCertificate(
    credentials: Record<string, string> | undefined,
    slot: LotwCertificateSlot,
    ctx: HookContext,
  ): Promise<LotwSigningPort>
  checkCertificateStatus?(serial: string, ctx: HookContext): Promise<LotwCertificateStatus>
}

const invalidFor = (slot: LotwCertificateSlot) =>
  `Could not read the ${slot.ordinal}LoTW certificate. Choose its .p12 file again.`

const fileProblems = {
  notLotw: (ordinal: string) =>
    `The ${ordinal}LoTW certificate is not a TQSL callsign certificate. Choose the .p12 file you saved from TQSL.`,
  // The .p12 an account saved by 0.1 holds, which the app has no key for.
  chooseAgain: (ordinal: string) =>
    `Choose the ${ordinal}LoTW certificate file (.p12) again. The app now keeps its key, and the file chosen before does not sign.`,
}

/**
 * A certificate that cannot be used for a reason the operator can act on.
 * Its kind selects a fixed message, never the reader's or the app's own words.
 */
export class LotwCertificateFileProblem extends Error {
  readonly kind: keyof typeof fileProblems
  constructor(kind: keyof typeof fileProblems) {
    super(kind)
    this.kind = kind
  }
}

/** The operator's message for a certificate in `slot` that cannot be used. */
export function certificateOpenMessage(error: unknown, slot: LotwCertificateSlot): string {
  return error instanceof LotwCertificateFileProblem
    ? fileProblems[error.kind](slot.ordinal)
    : invalidFor(slot)
}

const certificateName = (call?: string) => (call ? `the certificate for ${call}` : 'this certificate')
const accountProblems = {
  missing: () => 'Choose a LoTW certificate (.p12) in the LoTW account settings first.',
  validity: () =>
    'The LoTW certificate is outside its validity dates. Check your clock and certificate.',
  expired: (call?: string, date?: string) =>
    `The LoTW certificate for ${call} expired on ${date}. Renew it in TQSL, then choose the new .p12 file.`,
  notYetValid: (call?: string, date?: string) =>
    `The LoTW certificate for ${call} is valid only from ${date}. Check this device’s date and time.`,
  revoked: (call?: string) =>
    `LoTW reports ${certificateName(call)} was revoked. Choose a current .p12 file.`,
  superseded: (call?: string) =>
    `LoTW reports ${certificateName(call)} was replaced. Choose the latest .p12 file.`,
  unusable: (call?: string) =>
    `The LoTW certificate for ${call} could not sign on this device. Choose its .p12 file again.`,
}

/** Two slots for one callsign: which certificate signs would be a guess. */
export const duplicateCertificates = (call: string) =>
  `Two of the LoTW certificates are for ${call}. Keep only the latest one.`

/** Only fixed, operator-facing messages may pass through the credential error boundary. */
export class LotwAccountProblem extends Error {
  constructor(problem: keyof typeof accountProblems, call?: string, date?: string) {
    super(accountProblems[problem](call, date))
  }
}

function certificateIdentity(
  signing: LotwSigningPort,
  slot: LotwCertificateSlot = lotwCertificateSlots[0],
): string {
  const call = signing.certificate.callsign
  if (
    typeof call !== 'string' ||
    !/^[A-Z0-9]+(?:\/[A-Z0-9]+)*$/.test(call) ||
    !/[A-Z]/.test(call) ||
    !/\d/.test(call) ||
    call.length < 3 ||
    call.length > 20 ||
    typeof signing.signSha1 !== 'function' ||
    typeof signing.gzip !== 'function'
  ) {
    throw new Error(invalidFor(slot))
  }
  return call
}

/** Open a fresh signing capability from the current account value. */
export async function loadLotwAccount(
  credentials: Record<string, string> | undefined,
  ctx: HookContext,
  ports: LotwAccountPorts,
  slot: LotwCertificateSlot = lotwCertificateSlots[0],
): Promise<LotwSigningPort> {
  try {
    const signing = await ports.loadCertificate(credentials, slot, ctx)
    certificateIdentity(signing, slot)
    return signing
  } catch (error) {
    // The reader's and the app's errors name fields and parser internals.
    if (error instanceof LotwAccountProblem) throw error
    throw new Error(certificateOpenMessage(error, slot))
  }
}

/**
 * The certificate for `stationCall`, or the first one when no call is named.
 * Slots are opened in order and the search stops at the match, so a broken
 * certificate for another callsign does not stop this one's uploads; it is
 * reported only when no slot matches.
 */
export async function loadLotwAccountFor(
  credentials: Record<string, string> | undefined,
  ctx: HookContext,
  ports: LotwAccountPorts,
  stationCall?: string,
): Promise<LotwSigningPort> {
  const slots = filledLotwSlots(credentials)
  if (slots.length === 0) return loadLotwAccount(credentials, ctx, ports)
  let failure: unknown
  for (const slot of slots) {
    try {
      const signing = await loadLotwAccount(credentials, ctx, ports, slot)
      if (stationCall === undefined || signing.certificate.callsign === stationCall) return signing
    } catch (error) {
      failure ??= error
    }
  }
  if (failure !== undefined) throw failure
  throw new Error(`None of the LoTW certificates is for ${stationCall}.`)
}

const certificateFields = lotwCertificateSlots.map((slot, index) => ({
  key: slot.field,
  label: index === 0 ? 'LoTW certificate (.p12)' : `Certificate ${index + 1} (.p12)`,
  type: 'certificate' as const,
  accept: { extensions: ['p12'] },
}))

// In order of precedence: offline explains every other lookup too.
const uncheckedReasons = {
  offline: 'this device is offline',
  unreachable: 'LoTW did not answer',
  unreadable: 'LoTW’s answer was not a certificate status',
}

// Signed only to prove the key is here: it is not a contact record, and the
// signature goes nowhere.
const testSigningText = 'Ham2K LoTW account test'

export function createLotwAccountHook(ports: LotwAccountPorts): AccountHook {
  return {
    label: 'Logbook of the World',
    description:
      'Choose the certificate files (.p12) you saved from TQSL, one for each callsign you upload as.',
    // The keys stay on the device that opened the files.
    synchronizable: false,
    fields: certificateFields,
    async testCredentials(credentials, ctx) {
      const slots = filledLotwSlots(credentials)
      if (slots.length === 0) throw new LotwAccountProblem('missing')
      const opened: { call: string; serial: string }[] = []
      for (const slot of slots) {
        const signing = await loadLotwAccount(credentials, ctx, ports, slot)
        const call = certificateIdentity(signing, slot)
        if (opened.some((certificate) => certificate.call === call)) {
          throw new Error(duplicateCertificates(call))
        }
        // The certificate reads the same on a device that holds no key for
        // it; only a signature shows this one can upload with it.
        try {
          await signing.signSha1(testSigningText)
        } catch (error) {
          if (error instanceof LotwAccountProblem) throw error
          throw new LotwAccountProblem('unusable', call)
        }
        opened.push({ call, serial: signing.certificate.serial })
      }
      // Each lookup may wait out its own timeout, and the host gives Test
      // ten seconds in all: one after another, three would not fit.
      const statuses = await Promise.all(
        opened.map(({ serial }) => ports.checkCertificateStatus?.(serial, ctx)),
      )
      opened.forEach(({ call }, index) => {
        const status = statuses[index]
        if (status === 'revoked' || status === 'superseded') {
          throw new LotwAccountProblem(status, call)
        }
      })
      const calls = opened.map(({ call }) => call)
      const list = calls.join(', ')
      const unchecked = (Object.keys(uncheckedReasons) as (keyof typeof uncheckedReasons)[]).find(
        (status) => statuses.includes(status),
      )
      if (unchecked) {
        return `Certificate${calls.length > 1 ? 's' : ''} for ${list} read. LoTW certificate status could not be checked: ${uncheckedReasons[unchecked]}.`
      }
      return calls.length > 1
        ? `Certificates for ${list} are ready.`
        : `Certificate for ${list} is ready.`
    },
  }
}
