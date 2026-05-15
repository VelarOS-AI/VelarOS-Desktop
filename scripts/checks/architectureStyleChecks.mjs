import { readFileSync } from 'node:fs'

import {
  collectFiles,
  collectUiTokenNamesFromCssFile,
  isInsideDirectory,
  normalizeStyleFileName,
} from './architectureFileUtils.mjs'
import { detectLayer } from './architectureImportUtils.mjs'
import {
  RENDERER_ALIAS_DIR,
  RENDERER_COMPONENT_LIBRARY_DIR,
  RENDERER_INDEX_CSS_FILE,
  RENDERER_STYLES_DIR,
  RENDERER_WORKBENCH_FEATURE_DIR,
  RENDERER_WORKBENCH_STYLE_FILE,
  STYLE_EXTENSIONS,
  UI_FOUNDATION_DESIGN_TOKENS_FILE,
} from './architecturePaths.mjs'
import { NO_TAILWIND_MARKER } from './architecturePolicies.mjs'

function isAllowedWorkbenchTokenFile(file) {
  return (
    file === RENDERER_WORKBENCH_STYLE_FILE ||
    isInsideDirectory(file, RENDERER_WORKBENCH_FEATURE_DIR) ||
    isInsideDirectory(file, RENDERER_COMPONENT_LIBRARY_DIR)
  )
}

function checkRendererStyles(context, report) {
  const duplicateSection = report.section('Duplicate renderer style filenames')
  const noTailwindSection = report.section('No-tailwind style files')
  const workbenchTokenSection = report.section('Workbench token scope')
  const undefinedTokenSection = report.section('Undefined UI tokens')

  const styleFiles = collectFiles(RENDERER_STYLES_DIR, STYLE_EXTENSIONS)
  const styleFileGroups = new Map()

  for (const file of styleFiles) {
    const normalizedName = normalizeStyleFileName(file)
    const group = styleFileGroups.get(normalizedName) ?? []
    group.push(file)
    styleFileGroups.set(normalizedName, group)
  }

  for (const [name, group] of styleFileGroups.entries()) {
    if (group.length > 1) {
      duplicateSection.add(`${name}: ${group.join(', ')}`)
    }
  }

  const rendererStyleFiles = collectFiles(RENDERER_ALIAS_DIR, STYLE_EXTENSIONS)
  const declaredUiTokens = new Set([
    ...collectUiTokenNamesFromCssFile(RENDERER_INDEX_CSS_FILE),
    ...collectUiTokenNamesFromCssFile(UI_FOUNDATION_DESIGN_TOKENS_FILE),
  ])
  const rendererVisualFiles = [
    ...context.sourceFiles.filter((file) => detectLayer(file) === 'renderer'),
    ...rendererStyleFiles,
  ]
  const seenRendererVisualFiles = [...new Set(rendererVisualFiles)]

  for (const file of rendererStyleFiles) {
    const source = readFileSync(file, 'utf-8')

    if (!source.includes(NO_TAILWIND_MARKER)) {
      continue
    }

    if (/@reference\b/.test(source)) {
      noTailwindSection.add(`${file}: ${NO_TAILWIND_MARKER} files must not use @reference.`)
    }

    if (/@apply\b/.test(source)) {
      noTailwindSection.add(`${file}: ${NO_TAILWIND_MARKER} files must not use @apply.`)
    }
  }

  for (const file of seenRendererVisualFiles) {
    const source = readFileSync(file, 'utf-8')

    if (/--workbench-[\w-]+/.test(source) && !isAllowedWorkbenchTokenFile(file)) {
      workbenchTokenSection.add(
        `${file}: --workbench-* tokens are scoped to the workbench visual domain.`
      )
    }

    for (const match of source.matchAll(/var\(\s*(--ui-[\w-]+)/g)) {
      const tokenName = match[1]
      if (!declaredUiTokens.has(tokenName)) {
        undefinedTokenSection.add(
          `${file}: ${tokenName} is used but not declared in renderer index.css or packages/ui-foundation design-tokens.css.`
        )
      }
    }
  }
}

export { checkRendererStyles }
