// Copyright © 2026 Robert Jackson
// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import { type HookContext, host as sdkHost } from '@ham2k/extension-sdk'
import { gzipSync, strToU8 } from 'fflate/browser'
import {
  certificateOpenMessage,
  duplicateCertificates,
  filledLotwSlots,
  LotwAccountProblem,
  type LotwCertificateSlot,
} from './account.ts'
import { bytesToBase64, readLotwCertificate } from './certificate.ts'
import { checkLotwCertificateStatus } from './certificate-status.ts'
import { createLotwConnection } from './connection.ts'
import type { LotwHostPorts } from './host.ts'
import type { LotwCertificate } from './signing.ts'

const isoDate = (millis: number) => new Date(millis).toISOString().slice(0, 10)

function checkCertificateDates(
  certificate: Pick<LotwCertificate, 'callsign' | 'validFromMillis' | 'validToMillis'>,
  now: number,
): void {
  if (!Number.isFinite(now)) throw new LotwAccountProblem('validity')
  if (now > certificate.validToMillis) {
    throw new LotwAccountProblem('expired', certificate.callsign, isoDate(certificate.validToMillis))
  }
  if (now < certificate.validFromMillis) {
    throw new LotwAccountProblem(
      'notYetValid',
      certificate.callsign,
      isoDate(certificate.validFromMillis),
    )
  }
}

function requireStoredCertificate(ctx: HookContext): Record<string, string> {
  const credentials = ctx.account?.credentials
  if (!credentials || filledLotwSlots(credentials).length === 0) {
    throw new LotwAccountProblem('missing')
  }
  return credentials
}

/** RSA 1024 to 4096 bits: what a TQSL key signs with. */
const signatureBytes = { min: 128, max: 512 }

/** Signs LoTW's canonical record text with the key the app holds for `slot`. */
async function signSha1(
  host: LotwHostPorts,
  slot: LotwCertificateSlot,
  certificate: LotwCertificate,
  canonicalAscii: string,
): Promise<string> {
  if (!/^[\x20-\x7e]{1,1024}$/.test(canonicalAscii)) {
    throw new Error('Invalid LoTW signing data')
  }
  let signature: Uint8Array
  try {
    signature = await host.sign(slot.field, strToU8(canonicalAscii), 'SHA-1')
  } catch {
    // The app's own words name the field key, not the certificate.
    throw new LotwAccountProblem('unusable', certificate.callsign)
  }
  if (
    !(signature instanceof Uint8Array) ||
    signature.length < signatureBytes.min ||
    signature.length > signatureBytes.max
  ) {
    throw new LotwAccountProblem('unusable', certificate.callsign)
  }
  return bytesToBase64(signature)
}

export function createLotwRuntimeConnection({
  host = sdkHost,
  realNowMillis = Date.now,
}: {
  host?: LotwHostPorts
  realNowMillis?: () => number
} = {}) {
  const connection = createLotwConnection({
    host,
    realNowMillis,
    async loadCertificate(credentials, slot) {
      const certificate = readLotwCertificate(credentials, slot)
      checkCertificateDates(certificate, realNowMillis())
      return {
        certificate,
        signSha1: (text) => signSha1(host, slot, certificate, text),
        async gzip(text) {
          return gzipSync(strToU8(text), { mtime: 0 })
        },
      }
    },
    async checkCertificateStatus(serial, ctx) {
      if (!ctx.online) return 'offline'
      return checkLotwCertificateStatus(serial, (url, options) => host.fetch(url, options))
    },
  })
  return {
    account: connection.account,
    stationCalls(ctx: HookContext) {
      // Read the callsigns locally as Exports refreshes. Only Account Test
      // requests certificate status from LoTW. A certificate that cannot be
      // read, or is out of date, offers nothing and does not stop the
      // others; its failure goes back with them. Two for one callsign stop
      // them all: which one would sign is a guess, and the older may be
      // replaced.
      const credentials = requireStoredCertificate(ctx)
      const calls: string[] = []
      let failure: unknown
      for (const slot of filledLotwSlots(credentials)) {
        try {
          let certificate: LotwCertificate
          try {
            certificate = readLotwCertificate(credentials, slot)
          } catch (error) {
            throw new Error(certificateOpenMessage(error, slot))
          }
          checkCertificateDates(certificate, realNowMillis())
          calls.push(certificate.callsign)
        } catch (error) {
          failure ??= error
        }
      }
      const duplicate = calls.find((call, index) => calls.indexOf(call) !== index)
      if (duplicate !== undefined) throw new Error(duplicateCertificates(duplicate))
      return { calls, failure }
    },
    async connect(ctx: HookContext, stationCall?: string) {
      requireStoredCertificate(ctx)
      return connection.connect(ctx, stationCall)
    },
  }
}
