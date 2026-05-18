import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'
import type { FixContext } from '@velaros/arch-guard/core'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

/**
 * 禁止业务代码用手写 `typeof … === '…'`（除 `'undefined'` 由 forbid-redundant-strict-literal-comparison 覆盖）、
 * `Array.isArray`，以及可合并的 `typeof x === 'object' && x !== null`；统一用全局 `isString` / `isObject` / `isArray` 等。
 *
 * 自动修复：`arch-guard run --fix` 或配置 `fix: true`（仍遵守按 rule 关闭 `fix: false`）。
 */
const forbidRawRuntimeTypeGuards = defineCheck({
  id: 'velaros/code-style/forbid-raw-runtime-type-guards',
  title: 'Forbid raw typeof / Array.isArray (use global TypeGuards)',
  description:
    '手写 `typeof` 与 string literal 比较（object 合并形态除外由本规则收拢为 isObject）、`Array.isArray` 应改为全局 isString/isNumber/…/isArray/isObject。',
  verifies: [
    '`typeof expr ===/!== primitive`（primitive 为 string/number/boolean/function/bigint/symbol/object）。',
    '`typeof expr === \'object\' && expr !== null` 合并为 `isObject(expr)`。',
    '`Array.isArray(x)` → `isArray(x)`。',
  ],
  tags: ['code-style', 'type-guards'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Raw runtime type guards')
    for (const info of collectCodeStyleFiles(context)) {
      if (info.relativePath === 'packages/core/src/typeGuards.ts') continue

      const sourceFile = getCachedSourceFile(context, info)

      walk(sourceFile, (node) => {
        if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
          const merged = readTypeofObjectStrictNotNullMerge(node, sourceFile)
          if (merged) {
            const line = lineOf(sourceFile, node)
            const replacement = `isObject(${formatGuardOperand(merged.expr, sourceFile)})`
            section.add({
              ruleId: 'merge-typeof-object-not-null',
              file: info.relativePath,
              line,
              message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" — \`!== null\` 与 \`typeof … === 'object'\` 联写时冗余；同一值应整体写成 isObject(${formatGuardOperand(merged.expr, sourceFile)})（等价于 typeof === 'object' 且排除 null）。`,
              fingerprintInput: `${info.relativePath}::${line}::merge-typeof-object`,
              applyFix: fixReplaceRange(info.relativePath, sourceFile, node, replacement),
            })
            return
          }
        }

        if (ts.isCallExpression(node) && isBareArrayIsArrayCall(node)) {
          const arg = node.arguments[0]
          if (!arg) return
          const line = lineOf(sourceFile, node)
          const inner = formatGuardOperand(arg, sourceFile)
          const replacement = `isArray(${inner})`
          section.add({
            ruleId: 'array-is-array',
            file: info.relativePath,
            line,
            message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" — use ${replacement}.`,
            fingerprintInput: `${info.relativePath}::${line}::array-is-array`,
            applyFix: fixReplaceRange(info.relativePath, sourceFile, node, replacement),
          })
          return
        }

        if (!ts.isBinaryExpression(node)) return
        const op = node.operatorToken.kind
        if (op !== ts.SyntaxKind.EqualsEqualsEqualsToken && op !== ts.SyntaxKind.ExclamationEqualsEqualsToken) {
          return
        }
        if (isUnderTypeofObjectMerge(node)) return

        const typeofPrim = readTypeofComparedToNonUndefinedString(node)
        if (!typeofPrim) return

        if (typeofPrim.primitive === 'undefined') return

        const line = lineOf(sourceFile, node)

        if (typeofPrim.primitive === 'object') {
          section.add({
            ruleId: 'typeof-object-raw',
            file: info.relativePath,
            line,
            message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" — typeof null is also 'object'. Use isObject(...) after excluding null, or combine checks; add @arch-guard:suspend if you truly need raw typeof.`,
            fingerprintInput: `${info.relativePath}::${line}::typeof-object`,
          })
          return
        }

        const guardFn = typeofPrimitiveToGuard(typeofPrim.primitive)
        if (!guardFn) return

        const inner = formatGuardOperand(typeofPrim.operand, sourceFile)
        const negated = op === ts.SyntaxKind.ExclamationEqualsEqualsToken
        const replacement = negated ? `!${guardFn}(${inner})` : `${guardFn}(${inner})`
        section.add({
          ruleId: `typeof-${typeofPrim.primitive}`,
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" — use ${replacement}.`,
          fingerprintInput: `${info.relativePath}::${line}::typeof-${typeofPrim.primitive}`,
          applyFix: fixReplaceRange(info.relativePath, sourceFile, node, replacement),
        })
      })
    }
  },
})

function typeofPrimitiveToGuard(primitive: string): string | undefined {
  switch (primitive) {
    case 'string':
      return 'isString'
    case 'number':
      return 'isNumber'
    case 'boolean':
      return 'isBoolean'
    case 'function':
      return 'isFunction'
    case 'bigint':
      return 'isBigInt'
    case 'symbol':
      return 'isSymbol'
    default:
      return undefined
  }
}

function fixReplaceRange(
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node,
  replacement: string
): (ctx: FixContext) => void {
  return (ctx) => {
    const text = ctx.readTextFile(relativePath)
    const start = node.getFullStart()
    const end = node.getEnd()
    ctx.writeTextFile(relativePath, `${text.slice(0, start)}${replacement}${text.slice(end)}`)
  }
}

function isBareArrayIsArrayCall(node: ts.CallExpression): boolean {
  if (node.arguments.length !== 1) return false
  const ex = node.expression
  if (!ts.isPropertyAccessExpression(ex) || ex.name.text !== 'isArray') return false
  return ts.isIdentifier(ex.expression) && ex.expression.text === 'Array'
}

function readTypeofObjectStrictNotNullMerge(
  node: ts.BinaryExpression,
  sourceFile: ts.SourceFile
): { expr: ts.Expression } | undefined {
  const left = tryParseTypeofEqualsPrimitive(node.left, 'object')
  const rightNull = tryParseStrictInequalityNull(node.right)
  if (left && rightNull && expressionsTextEqual(left, rightNull, sourceFile)) {
    return { expr: left }
  }
  const leftNull = tryParseStrictInequalityNull(node.left)
  const rightObj = tryParseTypeofEqualsPrimitive(node.right, 'object')
  if (leftNull && rightObj && expressionsTextEqual(leftNull, rightObj, sourceFile)) {
    return { expr: leftNull }
  }
  return undefined
}

function tryParseTypeofEqualsPrimitive(
  node: ts.Node,
  primitive: string
): ts.Expression | undefined {
  if (!ts.isBinaryExpression(node)) return undefined
  if (node.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return undefined
  if (ts.isTypeOfExpression(node.left) && ts.isStringLiteral(node.right) && node.right.text === primitive) {
    return node.left.expression
  }
  if (ts.isTypeOfExpression(node.right) && ts.isStringLiteral(node.left) && node.left.text === primitive) {
    return node.right.expression
  }
  return undefined
}

function tryParseStrictInequalityNull(node: ts.Node): ts.Expression | undefined {
  if (!ts.isBinaryExpression(node)) return undefined
  if (node.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return undefined
  if (node.left.kind === ts.SyntaxKind.NullKeyword) {
    return node.right
  }
  if (node.right.kind === ts.SyntaxKind.NullKeyword) {
    return node.left
  }
  return undefined
}

function expressionsTextEqual(a: ts.Expression, b: ts.Expression, sourceFile: ts.SourceFile): boolean {
  return a.getText(sourceFile) === b.getText(sourceFile)
}

function isUnderTypeofObjectMerge(node: ts.BinaryExpression): boolean {
  const parent = node.parent
  if (!ts.isBinaryExpression(parent) || parent.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) {
    return false
  }
  return readTypeofObjectStrictNotNullMerge(parent, node.getSourceFile()) !== undefined
}

function readTypeofComparedToNonUndefinedString(node: ts.BinaryExpression): { operand: ts.Expression; primitive: string } | undefined {
  const op = node.operatorToken.kind
  if (op !== ts.SyntaxKind.EqualsEqualsEqualsToken && op !== ts.SyntaxKind.ExclamationEqualsEqualsToken) {
    return undefined
  }

  let typeofExpr: ts.TypeOfExpression | undefined
  let lit: ts.StringLiteral | undefined
  if (ts.isTypeOfExpression(node.left) && ts.isStringLiteral(node.right)) {
    typeofExpr = node.left
    lit = node.right
  } else if (ts.isTypeOfExpression(node.right) && ts.isStringLiteral(node.left)) {
    typeofExpr = node.right
    lit = node.left
  } else {
    return undefined
  }

  return { operand: typeofExpr.expression, primitive: lit.text }
}

function formatGuardOperand(expression: ts.Expression, sourceFile: ts.SourceFile): string {
  const text = expression.getText(sourceFile)
  if (
    ts.isIdentifier(expression) ||
    expression.kind === ts.SyntaxKind.ThisKeyword ||
    expression.kind === ts.SyntaxKind.SuperKeyword ||
    ts.isNonNullExpression(expression) ||
    ts.isPropertyAccessExpression(expression) ||
    ts.isElementAccessExpression(expression) ||
    ts.isMetaProperty(expression)
  ) {
    return text
  }
  return `(${text})`
}

export { forbidRawRuntimeTypeGuards, readTypeofObjectStrictNotNullMerge }
