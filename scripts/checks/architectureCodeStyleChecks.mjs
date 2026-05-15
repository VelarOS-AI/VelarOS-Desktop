import { readFileSync } from 'node:fs'

import ts from 'typescript'

import { normalizePathSeparators } from './architectureFileUtils.mjs'

const SAME_SOURCE_FIELD_THRESHOLD = 8
const DATA_CARRIER_SOURCE_PATTERN =
  /^(?:input|args|config|options|payload|record|row|data|request|response|event\.payload)$/

const DATA_BOUNDARY_FILE_PATTERNS = [
  /\.d\.ts$/,
  /\.generated\./,
  /\/generated\//,
  /\/i18n\/messages\//,
  /\/test\//,
  /\/tests\//,
  /\/__tests__\//,
  /\/fixtures?\//,
  /\/mocks?\//,
  /contract/i,
  /schema/i,
  /normalizer/i,
  /mapper/i,
  /adapter/i,
  /repository/i,
  /rows/i,
  /ipc/i,
]

function isDataBoundaryFile(file) {
  const normalizedFile = normalizePathSeparators(file)
  return DATA_BOUNDARY_FILE_PATTERNS.some((pattern) => pattern.test(normalizedFile))
}

function getLineNumber(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

function getNullishKind(node) {
  if (node.kind === ts.SyntaxKind.NullKeyword) return 'null'
  if (ts.isIdentifier(node) && node.text === 'undefined') return 'undefined'
  if (ts.isVoidExpression(node)) return 'undefined'

  return undefined
}

function getExpressionPropertyName(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text
  }

  return undefined
}

function getSameSourceFieldAssignment(sourceFile, property) {
  if (!ts.isPropertyAssignment(property)) return undefined

  const propertyName = getExpressionPropertyName(property.name)
  if (!propertyName || !ts.isPropertyAccessExpression(property.initializer)) return undefined

  const initializer = property.initializer
  if (initializer.name.text !== propertyName) return undefined

  return {
    propertyName,
    sourceText: initializer.expression.getText(sourceFile),
  }
}

function addSameSourceFieldRemapViolations(file, sourceFile, objectLiteral, section) {
  if (isDataBoundaryFile(file)) return
  if (objectLiteral.properties.some((property) => ts.isSpreadAssignment(property))) return

  const sourceGroups = new Map()

  for (const property of objectLiteral.properties) {
    const assignment = getSameSourceFieldAssignment(sourceFile, property)
    if (!assignment) continue

    const group = sourceGroups.get(assignment.sourceText) ?? []
    group.push(assignment.propertyName)
    sourceGroups.set(assignment.sourceText, group)
  }

  for (const [sourceText, propertyNames] of sourceGroups.entries()) {
    if (!DATA_CARRIER_SOURCE_PATTERN.test(sourceText)) continue
    if (propertyNames.length < SAME_SOURCE_FIELD_THRESHOLD) continue

    const line = getLineNumber(sourceFile, objectLiteral)
    section.add(
      `${file}:${line}: ${propertyNames.length} same-name fields are copied from ${sourceText}. Prefer object spread plus explicit overrides, or move boundary mapping into a mapper/normalizer file. Fields: ${propertyNames.join(', ')}.`
    )
  }
}

function addNullishFallbackViolation(file, sourceFile, node, section) {
  if (!ts.isBinaryExpression(node)) return
  if (node.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken) return

  const fallbackKind = getNullishKind(node.right)
  if (!fallbackKind) return
  if (fallbackKind !== 'undefined') return

  const line = getLineNumber(sourceFile, node)
  section.add(
    `${file}:${line}: "${node.getText(sourceFile)}" falls back to ${fallbackKind}. Do not normalize absence inline; keep the existing value or normalize at an explicit boundary helper.`
  )
}

function extractNullishComparison(sourceFile, node) {
  if (!ts.isBinaryExpression(node)) return undefined

  const equalityOperators = new Set([
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ])

  if (!equalityOperators.has(node.operatorToken.kind)) return undefined

  const leftKind = getNullishKind(node.left)
  const rightKind = getNullishKind(node.right)
  if (!leftKind && !rightKind) return undefined

  const expressionNode = leftKind ? node.right : node.left
  const nullishKind = leftKind ?? rightKind
  const isEquality =
    node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
    node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken

  return {
    expressionText: expressionNode.getText(sourceFile),
    isEquality,
    nullishKind,
  }
}

function addNullishTernaryViolation(file, sourceFile, node, section) {
  if (!ts.isConditionalExpression(node)) return

  const comparison = extractNullishComparison(sourceFile, node.condition)
  if (!comparison) return

  const nullishBranch = comparison.isEquality ? node.whenTrue : node.whenFalse
  const nonNullishBranch = comparison.isEquality ? node.whenFalse : node.whenTrue
  const nullishBranchKind = getNullishKind(nullishBranch)

  if (!nullishBranchKind) return
  if (nullishBranchKind === comparison.nullishKind) return
  if (nonNullishBranch.getText(sourceFile) !== comparison.expressionText) return

  const line = getLineNumber(sourceFile, node)
  section.add(
    `${file}:${line}: "${node.getText(sourceFile)}" converts ${comparison.nullishKind} to ${nullishBranchKind}. Keep absence semantics stable or isolate the conversion in a boundary helper.`
  )
}

function addAnyDoubleAssertionViolation(file, sourceFile, node, section) {
  if (!ts.isAsExpression(node)) return
  if (!ts.isAsExpression(node.expression)) return
  if (node.expression.type.kind !== ts.SyntaxKind.AnyKeyword) return

  const line = getLineNumber(sourceFile, node)
  section.add(
    `${file}:${line}: "${node.getText(sourceFile)}" uses an any double assertion. Cast through unknown or add a narrow boundary type before asserting.`
  )
}

function visitCodeStyleNode(file, sourceFile, node, sections) {
  addNullishFallbackViolation(file, sourceFile, node, sections.nullish)
  addNullishTernaryViolation(file, sourceFile, node, sections.nullish)
  addAnyDoubleAssertionViolation(file, sourceFile, node, sections.assertions)

  if (ts.isObjectLiteralExpression(node)) {
    addSameSourceFieldRemapViolations(file, sourceFile, node, sections.fieldRemap)
  }

  ts.forEachChild(node, (child) => visitCodeStyleNode(file, sourceFile, child, sections))
}

function checkCodeStyleGuardrails(context, report) {
  const nullish = report.section('Nullish normalization churn')
  const fieldRemap = report.section('Manual field remapping')
  const assertions = report.section('Unsafe any assertions')
  const files = context.allTypeScriptFiles ?? context.sourceFiles

  for (const file of files) {
    const source = readFileSync(file, 'utf-8')
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )

    visitCodeStyleNode(file, sourceFile, sourceFile, { assertions, fieldRemap, nullish })
  }
}

export { checkCodeStyleGuardrails }
