import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros/arch-guard/core'
import {
  collectFiles,
  escapeRegExp,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros/arch-guard/utils'

import { VelarosPaths } from '../../paths'
import {
  VelarosAppSharedImplementationAllowlist,
  VelarosSharedCoreCompatibilityReexports,
} from '../../policies'

const SourceExtensions = new Set(['.ts', '.tsx'])

const sharedCoreSingleSource = defineCheck({
  id: 'velaros/shared-core-single-source',
  title: 'Shared/Core Single Source',
  description: '通用核心实现以 @velaros/core 为源，src/shared 只保留兼容转发或 app 私有协议。',
  verifies: [
    'shared 兼容文件是否只 re-export 对应 @velaros/core public import。',
    '新增 src/shared 文件是否属于 app-only allowlist，避免通用实现继续沉积在 app shared。',
  ],
  tags: ['velaros', 'shared'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const sharedSection = report.section('Shared/core single source')
    const sharedDir = resolve(context.rootDir, VelarosPaths.sharedAliasDir)

    for (const [relativePath, specifier] of VelarosSharedCoreCompatibilityReexports) {
      const sharedFile = resolve(sharedDir, relativePath)
      const sharedSource = existsSync(sharedFile)
        ? stripCodeComments(context.cache.readSource(sharedFile)).trim()
        : ''
      const expectedReexportPattern = new RegExp(
        `^export\\s+\\*\\s+from\\s+['"]${escapeRegExp(specifier)}['"];?$`
      )

      if (!expectedReexportPattern.test(sharedSource)) {
        sharedSection.add(`src/shared/${relativePath} must only re-export from ${specifier}.`)
      }
    }

    for (const sharedFile of collectFiles(sharedDir, SourceExtensions)) {
      const relativePath = normalizePathSeparators(relative(sharedDir, sharedFile))
      if (
        VelarosSharedCoreCompatibilityReexports.has(relativePath) ||
        VelarosAppSharedImplementationAllowlist.has(relativePath)
      ) {
        continue
      }

      sharedSection.add(
        `src/shared/${relativePath} must either re-export @velaros/core or be listed as an app-only shared contract.`
      )
    }
  },
})

export { sharedCoreSingleSource }
