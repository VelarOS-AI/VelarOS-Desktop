import { readFileSync } from 'node:fs'

import ts from 'typescript'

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

function getLineNumber(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

function collectCssModuleImportNames(sourceFile) {
  const names = []

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
    if (!/\.module\.(?:css|scss|sass|less)$/.test(statement.moduleSpecifier.text)) continue

    const defaultImport = statement.importClause?.name?.text
    if (defaultImport) {
      names.push(defaultImport)
    }
  }

  return names
}

function isCssModuleAccess(node, cssModuleNames) {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    return cssModuleNames.has(node.expression.text)
  }

  if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) {
    return cssModuleNames.has(node.expression.text)
  }

  return false
}

function containsCssModuleAccess(node, cssModuleNames) {
  let found = false

  function visit(child) {
    if (found) return
    if (isCssModuleAccess(child, cssModuleNames)) {
      found = true
      return
    }
    ts.forEachChild(child, visit)
  }

  visit(node)
  return found
}

function isStyleUtilsClassCompositionCall(node) {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'StyleUtils' &&
    (node.expression.name.text === 'cx' || node.expression.name.text === 'cn')
  )
}

function getArrayJoinTarget(node) {
  if (!ts.isCallExpression(node)) return undefined
  if (!ts.isPropertyAccessExpression(node.expression)) return undefined
  if (node.expression.name.text !== 'join') return undefined
  if (node.arguments.length !== 1) return undefined
  if (!ts.isStringLiteral(node.arguments[0]) || node.arguments[0].text !== ' ') return undefined

  let target = node.expression.expression
  if (
    ts.isCallExpression(target) &&
    ts.isPropertyAccessExpression(target.expression) &&
    target.expression.name.text === 'filter'
  ) {
    target = target.expression.expression
  }

  return ts.isArrayLiteralExpression(target) ? target : undefined
}

function checkCssModuleClassBinding(file, source, section) {
  if (!/\.(?:ts|tsx)$/.test(file)) return
  if (!source.includes('.module.')) return

  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const cssModuleNames = new Set(collectCssModuleImportNames(sourceFile))
  if (!cssModuleNames.size) return

  function visit(node) {
    if (
      isStyleUtilsClassCompositionCall(node) &&
      node.arguments.some((argument) => containsCssModuleAccess(argument, cssModuleNames))
    ) {
      const line = getLineNumber(sourceFile, node)
      section.add(
        `${file}:${line}: CSS module class composition must use const cx = StyleUtils.bindCx(styles), then cx('className', condition && 'modifier').`
      )
      return
    }

    const arrayJoinTarget = getArrayJoinTarget(node)
    if (arrayJoinTarget && containsCssModuleAccess(arrayJoinTarget, cssModuleNames)) {
      const line = getLineNumber(sourceFile, node)
      section.add(
        `${file}:${line}: CSS module class arrays must use const cx = StyleUtils.bindCx(styles), not array.filter(Boolean).join(' ').`
      )
      return
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
}

function checkRendererStyles(context, report) {
  const duplicateSection = report.section('Duplicate renderer style filenames')
  const noTailwindSection = report.section('No-tailwind style files')
  const workbenchTokenSection = report.section('Workbench token scope')
  const undefinedTokenSection = report.section('Undefined UI tokens')
  const cssModuleBindingSection = report.section('CSS module class binding')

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

    checkCssModuleClassBinding(file, source, cssModuleBindingSection)
  }
}

export { checkRendererStyles }
