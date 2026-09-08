import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  getPropertyNameText,
  parseSourceFile,
  unwrapExpression,
} from '@velaros-ai/arch-guard/plugin'
import ts from 'typescript'

const SharedConversationModule = '@velaros-ai/ui/conversation'
const SharedConversationMergeExport = 'mergeConversationMessages'
const SharedConversationCatalogArtifact =
  'node_modules/@velaros-ai/ui/dist/conversation/i18n/conversationMessageCatalog.js'
const SharedConversationCatalogExports = [
  'conversationEnUSMessages',
  'conversationZhCNMessages',
] as const

type SharedConversationCatalogExport = (typeof SharedConversationCatalogExports)[number]

interface LocaleMessageDefinition {
  readonly localLeaves: ReadonlyMap<string, string>
  readonly sharedCatalogExport?: SharedConversationCatalogExport
}

interface SharedConversationImports {
  readonly catalogBindings: ReadonlyMap<string, SharedConversationCatalogExport>
  readonly mergeBindings: ReadonlySet<string>
}

/**
 * 解析一个 TS locale 文件，返回 `{ key path → text }` 平铺映射。
 *
 * 约定 locale 文件 export 一个名字以 "Messages" 结尾的对象字面量，
 * 或者用 Platform 的共享 conversation catalog 与行内宿主 override 合并。
 * 名称模式可由 caller 覆盖。
 */
function readLocaleMessageLeaves(filePath: string, namePattern: RegExp): Map<string, string> {
  return new Map(readLocaleMessageDefinition(filePath, namePattern).localLeaves)
}

function readLocaleMessageDefinition(
  filePath: string,
  namePattern: RegExp
): LocaleMessageDefinition {
  const source = readFileSync(filePath, 'utf-8')
  const sourceFile = parseSourceFile(filePath, source)
  const definition = findExportedMessagesDefinition(
    sourceFile,
    namePattern,
    collectSharedConversationImports(sourceFile)
  )
  if (!definition) {
    throw new Error(`arch-guard/i18n: unable to find exported messages object in ${filePath}`)
  }
  return definition
}

function findExportedMessagesDefinition(
  sourceFile: ts.SourceFile,
  namePattern: RegExp,
  sharedConversationImports: SharedConversationImports
): LocaleMessageDefinition | null {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const isExported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
    if (!isExported) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue
      if (!namePattern.test(declaration.name.text)) continue
      const initializer = unwrapExpression(declaration.initializer)
      if (ts.isObjectLiteralExpression(initializer)) {
        return { localLeaves: collectMessageLeavesFromObject(initializer) }
      }
      if (ts.isCallExpression(initializer)) {
        return readSharedConversationOverrides(initializer, sharedConversationImports)
      }
      throw new Error(
        `arch-guard/i18n: exported messages must be an object literal or a controlled ${SharedConversationMergeExport}(sharedBase, objectLiteralOverrides) call`
      )
    }
  }
  return null
}

function collectSharedConversationImports(sourceFile: ts.SourceFile): SharedConversationImports {
  const catalogBindings = new Map<string, SharedConversationCatalogExport>()
  const mergeBindings = new Set<string>()

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
    if (statement.moduleSpecifier.text !== SharedConversationModule) continue
    const namedBindings = statement.importClause?.namedBindings
    if (!namedBindings || !ts.isNamedImports(namedBindings)) continue

    for (const specifier of namedBindings.elements) {
      const importedName = specifier.propertyName
        ? specifier.propertyName.text
        : specifier.name.text
      if (importedName === SharedConversationMergeExport) {
        mergeBindings.add(specifier.name.text)
        continue
      }
      if (isSharedConversationCatalogExport(importedName)) {
        catalogBindings.set(specifier.name.text, importedName)
      }
    }
  }

  return { catalogBindings, mergeBindings }
}

function readSharedConversationOverrides(
  call: ts.CallExpression,
  imports: SharedConversationImports
): LocaleMessageDefinition {
  const callee = unwrapExpression(call.expression)
  const [baseArgument, overridesArgument] = call.arguments
  const base = baseArgument ? unwrapExpression(baseArgument) : undefined
  const overrides = overridesArgument ? unwrapExpression(overridesArgument) : undefined
  const isControlledMerge =
    call.arguments.length === 2 &&
    ts.isIdentifier(callee) &&
    imports.mergeBindings.has(callee.text) &&
    base !== undefined &&
    ts.isIdentifier(base) &&
    imports.catalogBindings.has(base.text) &&
    overrides !== undefined &&
    ts.isObjectLiteralExpression(overrides)

  if (!isControlledMerge) {
    throw new Error(
      `arch-guard/i18n: only ${SharedConversationMergeExport}(sharedBase, objectLiteralOverrides) imported from ${SharedConversationModule} is allowed`
    )
  }
  const sharedCatalogExport = imports.catalogBindings.get(base.text)
  if (!sharedCatalogExport) {
    throw new Error('arch-guard/i18n: controlled conversation catalog import was not resolved')
  }
  return {
    localLeaves: collectMessageLeavesFromObject(overrides),
    sharedCatalogExport,
  }
}

function isSharedConversationCatalogExport(
  value: string
): value is SharedConversationCatalogExport {
  return SharedConversationCatalogExports.some((candidate) => candidate === value)
}

function readSharedConversationCatalogs(
  rootDir: string
): ReadonlyMap<SharedConversationCatalogExport, ReadonlyMap<string, string>> {
  const artifactPath = resolve(rootDir, SharedConversationCatalogArtifact)
  if (!existsSync(artifactPath)) {
    throw new Error(
      `arch-guard/i18n: installed Platform conversation catalog artifact is missing: ${artifactPath}`
    )
  }

  const sourceFile = parseSourceFile(artifactPath, readFileSync(artifactPath, 'utf8'))
  const catalogs = new Map<SharedConversationCatalogExport, ReadonlyMap<string, string>>()
  for (const exportName of SharedConversationCatalogExports) {
    const catalogObject = findExportedObjectLiteral(sourceFile, exportName)
    if (!catalogObject) {
      throw new Error(
        `arch-guard/i18n: installed Platform conversation catalog artifact is missing exported object ${exportName}`
      )
    }
    catalogs.set(
      exportName,
      collectMessageLeavesFromObject(catalogObject, '', new Map(), artifactPath)
    )
  }
  return catalogs
}

function findExportedObjectLiteral(
  sourceFile: ts.SourceFile,
  exportName: string
): ts.ObjectLiteralExpression | null {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const isExported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
    if (!isExported) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== exportName) continue
      if (!declaration.initializer) return null
      const initializer = unwrapExpression(declaration.initializer)
      return ts.isObjectLiteralExpression(initializer) ? initializer : null
    }
  }
  return null
}

function resolveLocaleMessageLeaves(
  definition: LocaleMessageDefinition,
  sharedCatalogs: ReadonlyMap<SharedConversationCatalogExport, ReadonlyMap<string, string>>
): Map<string, string> {
  if (!definition.sharedCatalogExport) return new Map(definition.localLeaves)
  const sharedLeaves = sharedCatalogs.get(definition.sharedCatalogExport)
  if (!sharedLeaves) {
    throw new Error(
      `arch-guard/i18n: installed Platform conversation catalog does not contain ${definition.sharedCatalogExport}`
    )
  }
  return new Map([...sharedLeaves, ...definition.localLeaves])
}

function collectMessageLeavesFromObject(
  object: ts.ObjectLiteralExpression,
  prefix = '',
  leaves: Map<string, string> = new Map(),
  strictSource?: string
): Map<string, string> {
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) {
      if (strictSource) {
        throw new Error(
          `arch-guard/i18n: installed Platform conversation catalog must contain only property assignments: ${strictSource}`
        )
      }
      continue
    }
    const name = getPropertyNameText(property.name)
    if (!name) {
      if (strictSource) {
        throw new Error(
          `arch-guard/i18n: installed Platform conversation catalog contains an unsupported property name: ${strictSource}`
        )
      }
      continue
    }
    const key = prefix ? `${prefix}.${name}` : name
    const initializer = unwrapExpression(property.initializer)
    if (ts.isStringLiteral(initializer) || ts.isNoSubstitutionTemplateLiteral(initializer)) {
      leaves.set(key, initializer.text)
      continue
    }
    if (ts.isObjectLiteralExpression(initializer)) {
      collectMessageLeavesFromObject(initializer, key, leaves, strictSource)
      continue
    }
    if (strictSource) {
      throw new Error(
        `arch-guard/i18n: installed Platform conversation catalog contains a non-literal message at ${key}: ${strictSource}`
      )
    }
  }
  return leaves
}

/** 收集字符串中所有 `{param}` 插值参数名（排序去重）。 */
function collectInterpolationParams(message: string): string[] {
  const params = new Set<string>()
  for (const match of message.matchAll(/\{(\w+)\}/g)) {
    if (match[1] !== undefined) params.add(match[1])
  }
  return [...params].sort()
}

/** 列出 messagesDir 内所有 locale 文件路径（按 baseName 排序）。 */
function listLocaleFiles(messagesDir: string): string[] {
  if (!existsSync(messagesDir)) return []
  return readdirSync(messagesDir)
    .filter((name) => name.endsWith('.ts') && name !== 'index.ts')
    .map((name) => resolve(messagesDir, name))
    .sort()
}

export {
  collectInterpolationParams,
  listLocaleFiles,
  readLocaleMessageDefinition,
  readLocaleMessageLeaves,
  readSharedConversationCatalogs,
  resolveLocaleMessageLeaves,
}
export type { LocaleMessageDefinition, SharedConversationCatalogExport }
