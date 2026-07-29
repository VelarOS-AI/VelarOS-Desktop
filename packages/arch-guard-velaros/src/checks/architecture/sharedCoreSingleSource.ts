import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { collectFiles, normalizePathSeparators } from '@velaros-ai/arch-guard/plugin'

import { VelarosPaths } from '../../paths'
import { VelarosAppSharedImplementationAllowlist } from '../../policies'

const SourceExtensions = new Set(['.ts', '.tsx'])

const sharedCoreSingleSource = defineCheck({
  id: 'velaros/shared-core-single-source',
  title: 'Shared/Core Single Source',
  description:
    'apps/desktop/src/shared 只保留 app 私有协议；核心符号从 @velaros-ai/core/* 直接导入，不再经 @shared 兼容层。',
  verifies: [
    'apps/desktop/src/shared 内文件是否属于 app-only allowlist（含 extensions 副作用入口）。',
    '新增 apps/desktop/src/shared 文件是否被登记为 app-only 契约，避免通用实现继续沉积在 app shared。',
  ],
  tags: ['velaros', 'shared'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const sharedSection = report.section('Shared/core single source')
    const sharedDir = resolve(context.rootDir, VelarosPaths.sharedAliasDir)

    if (!existsSync(sharedDir)) return

    for (const sharedFile of collectFiles(sharedDir, SourceExtensions)) {
      const relativePath = normalizePathSeparators(relative(sharedDir, sharedFile))
      if (VelarosAppSharedImplementationAllowlist.has(relativePath)) {
        continue
      }

      sharedSection.add(
        `apps/desktop/src/shared/${relativePath} is not an app-only shared contract. Import core symbols from @velaros-ai/core/* directly and remove the shim, or add it to VelarosAppSharedImplementationAllowlist with justification.`
      )
    }
  },
})

export { sharedCoreSingleSource }
