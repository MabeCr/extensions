// Copyright © 2026 Robert Jackson
// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
import type { HookContext } from '@ham2k/extension-sdk'
import { createLotwAccountHook, type LotwAccountPorts, loadLotwAccountFor } from './account.ts'
import { createLotwHostAdapters, type LotwHostPorts } from './host.ts'
import type { LotwTransferConnection } from './transfer.ts'

export interface LotwConnectionPorts {
  host?: LotwHostPorts
  // The provider reads the certificate and checks its dates. Its signer
  // signs through the app, which holds the key.
  loadCertificate: LotwAccountPorts['loadCertificate']
  checkCertificateStatus?: LotwAccountPorts['checkCertificateStatus']
  realNowMillis(): number
}

/** Compose the upload transport with a certificate signing provider. */
export function createLotwConnection(ports: LotwConnectionPorts) {
  const adapters = createLotwHostAdapters(ports.host)
  const accountPorts: LotwAccountPorts = {
    loadCertificate: ports.loadCertificate,
    checkCertificateStatus: ports.checkCertificateStatus,
  }
  return {
    account: createLotwAccountHook(accountPorts),
    async connect(ctx: HookContext, stationCall?: string): Promise<LotwTransferConnection> {
      return {
        signing: await loadLotwAccountFor(ctx.account?.credentials, ctx, accountPorts, stationCall),
        transport: adapters.transport,
        realNowMillis: () => ports.realNowMillis(),
      }
    },
  }
}
