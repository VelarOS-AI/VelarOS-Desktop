import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

import { collectFiles, collectFilesIfExists } from './architectureFileUtils.mjs'
import {
  PACKAGES_DIR,
  RENDERER_CHAT_RUNTIME_README_FILE,
  SOURCE_EXTENSIONS,
  SRC_DIR,
} from './architecturePaths.mjs'

function collectPackageSourceFiles() {
  if (!existsSync(PACKAGES_DIR)) {
    return []
  }

  return readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => collectFilesIfExists(resolve(PACKAGES_DIR, entry.name, 'src'), SOURCE_EXTENSIONS))
}

function createArchitectureContext() {
  if (!existsSync(RENDERER_CHAT_RUNTIME_README_FILE)) {
    throw new Error(
      'Renderer chat runtime README not found. Expected hooks/chat/runtime/readme.md.'
    )
  }

  return {
    allTypeScriptFiles: [
      ...collectFiles(SRC_DIR, SOURCE_EXTENSIONS),
      ...collectPackageSourceFiles(),
    ],
    sourceFiles: collectFiles(SRC_DIR, SOURCE_EXTENSIONS),
  }
}

export { createArchitectureContext }
