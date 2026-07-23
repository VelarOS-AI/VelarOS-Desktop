import { existsSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'

import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard/plugin'
import { collectFiles, isInsideDirectory } from '@velaros/arch-guard/plugin'

import { VelarosPaths } from '../../paths'
import { VelarosNoTailwindMarker } from '../../policies'

const SourceExtensions = new Set(['.ts', '.tsx'])
const StyleExtensions = new Set(['.css', '.scss', '.sass', '.less'])

const rendererStyles = defineCheck({
  id: 'velaros/renderer-styles',
  title: 'Renderer Styles',
  description: 'renderer 样式文件、Tailwind 禁用标记和设计 token 使用范围必须可追踪。',
  verifies: [
    'renderer styles 中是否存在重复 basename 导致 CSS module 归属不清。',
    '标记 @velaros-no-tailwind 的文件是否仍使用 @reference 或 @apply。',
    '--workbench-* token 是否只出现在 workbench 或组件库视觉域。',
    '所有 var(--ui-*) token 是否在 renderer index.css 或 @velaros/ui design-tokens.css 中声明。',
    'CSS module class 组合是否统一通过 const cx = StyleUtils.bindCx(styles) 完成。',
  ],
  tags: ['velaros', 'styles'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const duplicateSection = report.section('Duplicate renderer style filenames')
    const noTailwindSection = report.section('No-tailwind style files')
    const workbenchTokenSection = report.section('Workbench token scope')
    const undefinedTokenSection = report.section('Undefined UI tokens')
    const cssModuleBindingSection = report.section('CSS module class binding')

    const rendererAliasDir = resolve(context.rootDir, VelarosPaths.rendererAliasDir)
    const rendererComponentLibraryDir = resolve(
      context.rootDir,
      VelarosPaths.rendererComponentLibraryDir
    )
    const rendererStylesDir = resolve(context.rootDir, VelarosPaths.rendererStylesDir)
    const rendererWorkbenchFeatureDir = resolve(
      context.rootDir,
      VelarosPaths.rendererWorkbenchFeatureDir
    )
    const rendererWorkbenchStyleFile = resolve(
      context.rootDir,
      VelarosPaths.rendererWorkbenchStyleFile
    )

    const styleFiles = collectFiles(rendererStylesDir, StyleExtensions)
    const styleFileGroups = new Map<string, string[]>()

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

    const rendererStyleFiles = collectFiles(rendererAliasDir, StyleExtensions)
    const declaredUiTokens = new Set([
      ...collectUiTokenNamesFromCssFile(
        context.cache.readSource.bind(context.cache),
        resolve(context.rootDir, VelarosPaths.rendererIndexCssFile)
      ),
      ...collectUiTokenNamesFromCssFile(
        context.cache.readSource.bind(context.cache),
        resolve(context.rootDir, VelarosPaths.uiFoundationDesignTokensFile)
      ),
    ])
    const rendererSourceFiles = context.files
      .collect(['apps/desktop/src'], SourceExtensions)
      .filter((file) => isInsideDirectory(file, rendererAliasDir))
    const seenRendererVisualFiles = [...new Set([...rendererSourceFiles, ...rendererStyleFiles])]

    for (const file of rendererStyleFiles) {
      const source = context.cache.readSource(file)

      if (!source.includes(VelarosNoTailwindMarker)) {
        continue
      }

      if (/@reference\b/.test(source)) {
        noTailwindSection.add(`${file}: ${VelarosNoTailwindMarker} files must not use @reference.`)
      }

      if (/@apply\b/.test(source)) {
        noTailwindSection.add(`${file}: ${VelarosNoTailwindMarker} files must not use @apply.`)
      }
    }

    for (const file of seenRendererVisualFiles) {
      const source = context.cache.readSource(file)

      if (
        /--workbench-[\w-]+/.test(source) &&
        !isAllowedWorkbenchTokenFile(file, {
          rendererComponentLibraryDir,
          rendererWorkbenchFeatureDir,
          rendererWorkbenchStyleFile,
        })
      ) {
        workbenchTokenSection.add(
          `${file}: --workbench-* tokens are scoped to the workbench visual domain.`
        )
      }

      for (const match of source.matchAll(/var\(\s*(--ui-[\w-]+)/g)) {
        const tokenName = match[1]
        if (tokenName && !declaredUiTokens.has(tokenName)) {
          undefinedTokenSection.add(
            `${file}: ${tokenName} is used but not declared in renderer index.css or packages/ui/src/styles/tokens/design-tokens.css.`
          )
        }
      }

      checkCssModuleClassBinding(file, source, cssModuleBindingSection)
    }
  },
})

function isAllowedWorkbenchTokenFile(
  file: string,
  paths: {
    rendererComponentLibraryDir: string
    rendererWorkbenchFeatureDir: string
    rendererWorkbenchStyleFile: string
  }
): boolean {
  return (
    file === paths.rendererWorkbenchStyleFile ||
    isInsideDirectory(file, paths.rendererWorkbenchFeatureDir) ||
    isInsideDirectory(file, paths.rendererComponentLibraryDir)
  )
}

function collectUiTokenNamesFromCssFile(
  readSource: (filePath: string) => string,
  filePath: string,
  visited = new Set<string>()
): string[] {
  if (!existsSync(filePath)) return []
  if (visited.has(filePath)) return []
  visited.add(filePath)

  const source = readSource(filePath)
  const importedTokenNames = [...source.matchAll(/@import\s+['"]([^'"]+)['"]/g)]
    .flatMap((match) => {
      const importPath = match[1]
      if (!importPath || !importPath.startsWith('.')) return []
      return collectUiTokenNamesFromCssFile(
        readSource,
        resolve(dirname(filePath), importPath),
        visited
      )
    })

  return [
    ...importedTokenNames,
    ...[...source.matchAll(/(--ui-[\w-]+)\s*:/g)]
      .map((match) => match[1])
      .filter((tokenName): tokenName is string => Boolean(tokenName)),
  ]
}

function normalizeStyleFileName(filePath: string): string {
  return basename(filePath).replace(/\.(module\.)?(css|scss|sass|less)$/, '')
}

function getLineNumber(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

function collectCssModuleImportNames(sourceFile: ts.SourceFile): string[] {
  const names: string[] = []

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

function isCssModuleAccess(node: ts.Node, cssModuleNames: ReadonlySet<string>): boolean {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) return cssModuleNames.has(node.expression.text)

  if (ts.isElementAccessExpression(node) && ts.isIdentifier(node.expression)) return cssModuleNames.has(node.expression.text)

  return false
}

function containsCssModuleAccess(node: ts.Node, cssModuleNames: ReadonlySet<string>): boolean {
  let found = false

  function visit(child: ts.Node): void {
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

function isStyleUtilsClassCompositionCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'StyleUtils' &&
    (node.expression.name.text === 'cx' || node.expression.name.text === 'cn')
  )
}

function getArrayJoinTarget(node: ts.Node): ts.ArrayLiteralExpression | undefined {
  if (!ts.isCallExpression(node)) return undefined
  if (!ts.isPropertyAccessExpression(node.expression)) return undefined
  if (node.expression.name.text !== 'join') return undefined
  if (node.arguments.length !== 1) return undefined

  const separator = node.arguments[0]
  if (!separator || !ts.isStringLiteral(separator) || separator.text !== ' ') return undefined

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

function checkCssModuleClassBinding(
  file: string,
  source: string,
  section: { add(message: string): void }
): void {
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
  if (cssModuleNames.size === 0) return

  function visit(node: ts.Node): void {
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

export { rendererStyles }
