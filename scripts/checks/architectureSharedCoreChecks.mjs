import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import {
  collectFilesIfExists,
  escapeRegExp,
  normalizePathSeparators,
  stripCodeComments,
} from './architectureFileUtils.mjs'
import { SHARED_ALIAS_DIR, SOURCE_EXTENSIONS } from './architecturePaths.mjs'
import {
  APP_SHARED_IMPLEMENTATION_ALLOWLIST,
  SHARED_CORE_COMPATIBILITY_REEXPORTS,
} from './architecturePolicies.mjs'

function checkSharedCoreSingleSource(_context, report) {
  const sharedSection = report.section('Shared/core single source')

  for (const [relativePath, specifier] of SHARED_CORE_COMPATIBILITY_REEXPORTS) {
    const sharedFile = resolve(SHARED_ALIAS_DIR, relativePath)
    const sharedSource = stripCodeComments(readFileSync(sharedFile, 'utf-8')).trim()
    const expectedReexportPattern = new RegExp(
      `^export\\s+\\*\\s+from\\s+['"]${escapeRegExp(specifier)}['"];?$`
    )

    if (!expectedReexportPattern.test(sharedSource)) {
      sharedSection.add(`src/shared/${relativePath} must only re-export from ${specifier}.`)
    }
  }

  for (const sharedFile of collectFilesIfExists(SHARED_ALIAS_DIR, SOURCE_EXTENSIONS)) {
    const relativePath = normalizePathSeparators(relative(SHARED_ALIAS_DIR, sharedFile))
    if (
      SHARED_CORE_COMPATIBILITY_REEXPORTS.has(relativePath) ||
      APP_SHARED_IMPLEMENTATION_ALLOWLIST.has(relativePath)
    ) {
      continue
    }

    sharedSection.add(
      `src/shared/${relativePath} must either re-export @velaros/core or be listed as an app-only shared contract.`
    )
  }
}

export { checkSharedCoreSingleSource }
