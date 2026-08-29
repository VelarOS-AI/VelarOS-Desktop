// VelarOS project architecture checks.
import { readFileSync } from 'node:fs'

import ts from 'typescript'

function unwrapTsExpression(expression) {
  let current = expression

  while (
    ts.isAsExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isSatisfiesExpression?.(current)
  ) {
    current = current.expression
  }

  return current
}

function getTsPropertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text

  return null
}

function isTsStringLeafExpression(expression) {
  const unwrapped = unwrapTsExpression(expression)

  return ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)
}

function findExportedMessagesObject(sourceFile) {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue

    const isExported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
    if (!isExported) continue

    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue
      if (!declaration.name.text.endsWith('Messages')) continue

      const initializer = unwrapTsExpression(declaration.initializer)
      if (ts.isObjectLiteralExpression(initializer)) return initializer
    }
  }

  return null
}

function collectMessageLeavesFromObject(object, prefix = '', leaves = new Map()) {
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue

    const name = getTsPropertyNameText(property.name)
    if (!name) continue

    const key = prefix ? `${prefix}.${name}` : name
    const initializer = unwrapTsExpression(property.initializer)

    if (isTsStringLeafExpression(initializer)) {
      leaves.set(key, initializer.text)
      continue
    }

    if (ts.isObjectLiteralExpression(initializer)) {
      collectMessageLeavesFromObject(initializer, key, leaves)
    }
  }

  return leaves
}

function readLocaleMessageLeaves(filePath) {
  const source = readFileSync(filePath, 'utf-8')
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  )
  const messagesObject = findExportedMessagesObject(sourceFile)

  if (!messagesObject) {
    throw new Error(`Unable to find exported *Messages object in ${filePath}`)
  }

  return collectMessageLeavesFromObject(messagesObject)
}

function collectInterpolationParams(message) {
  return [...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
}

function collectStringEnumMembers(filePath, enumName) {
  const source = readFileSync(filePath, 'utf-8')
  const enumMatch = source.match(new RegExp(`export\\s+enum\\s+${enumName}\\s*{([\\s\\S]*?)\\n}`))

  if (!enumMatch) {
    throw new Error(`Unable to find enum ${enumName} in ${filePath}`)
  }

  return new Map(
    [...enumMatch[1].matchAll(/\b([A-Za-z0-9_]+)\s*=\s*'([^']+)'/g)].map((match) => [
      match[1],
      match[2],
    ])
  )
}

function collectIpcContractMembers(filePath) {
  const source = readFileSync(filePath, 'utf-8')
  return new Set(
    [...source.matchAll(/\[\s*IpcChannel\.([A-Za-z0-9_]+)\s*\]\s*:/g)].map((match) => match[1])
  )
}

export {
  collectInterpolationParams,
  collectIpcContractMembers,
  collectStringEnumMembers,
  readLocaleMessageLeaves,
}
