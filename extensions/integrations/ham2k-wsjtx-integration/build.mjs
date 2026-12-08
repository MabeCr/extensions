// Copyright ©️ 2026 Sebastian Delmont <sd@ham2k.com>
// SPDX-License-Identifier: MIT
//
// Builds this extension the way any third party builds one — see the
// repository README.
//
//   node build.mjs && npx h2kext-pack build --force-name

import { build } from 'esbuild'
import { buildExtension } from '@ham2k/extension-tools'

const { outDir } = await buildExtension(build, { dir: import.meta.dirname })

console.log('built', outDir)
