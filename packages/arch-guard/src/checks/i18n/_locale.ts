import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import ts from 'typescript'

import {
  getPropertyNameText,
  isStringLeafExpression,
  parseSourceFile,
  unwrapExpression,
} from '../../utils/ts'

/**
 * 解析一个 TS locale 文件，返回 `{ key path → text }` 平铺映射。
 *
 * 约定 locale 文件 export 一个名字以 "Messages" 结尾的对象字面量。
 * 名称模式可由 caller 覆盖。
 */
function readLocaleMessageLeaves(filePath: string, namePattern: RegExp): Map<string, string> {
  const source = readFileSync(filePath, 'utf-8')
  const sourceFile = parseSourceFile(filePath, source)
  const messagesObject = findExportedMessagesObject(sourceFile, namePattern)
  if (!messagesObject) {
    throw new Error(`arch-guard/i18n: unable to find exported messages object in ${filePath}`)
  }
  return collectMessageLeavesFromObject(messagesObject)
}

function findExportedMessagesObject(
  sourceFile: ts.SourceFile,
  namePattern: RegExp
): Nullable<ts.ObjectLiteralExpression> {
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
      if (ts.isObjectLiteralExpression(initializer)) return initializer
    }
  }
  return null
}

function collectMessageLeavesFromObject(
  object: ts.ObjectLiteralExpression,
  prefix = '',
  leaves: Map<string, string> = new Map()
): Map<string, string> {
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue
    const name = getPropertyNameText(property.name)
    if (!name) continue
    const key = prefix ? `${prefix}.${name}` : name
    const initializer = unwrapExpression(property.initializer)
    if (isStringLeafExpression(initializer)) {
      leaves.set(
        key,
        (initializer as ts.StringLiteral | ts.NoSubstitutionTemplateLiteral).text
      )
      continue
    }
    if (ts.isObjectLiteralExpression(initializer)) {
      collectMessageLeavesFromObject(initializer, key, leaves)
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

export { collectInterpolationParams, listLocaleFiles, readLocaleMessageLeaves }
