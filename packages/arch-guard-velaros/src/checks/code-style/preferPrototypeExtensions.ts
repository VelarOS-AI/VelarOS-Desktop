import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'
import type { FixContext } from '@velaros/arch-guard/core'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'
import { VelarosCodeStyleFixPhase } from './fixPhases'

const ExtensionsImplFile = 'packages/core/src/extensions.ts'

const ArrayFactoryMethodNames = new Set(['filter', 'flatMap', 'map', 'slice', 'sort', 'split'])
const StringFactoryMethodNames = new Set(['replace', 'slice', 'substring', 'toLowerCase', 'toUpperCase', 'trim'])
const ArrayReturningNamePattern =
  /(?:Artifacts|Branches|Candidates|Categories|Changes|Commands|Entries|Features|Files|Hints|Ids|IDs|Items|Keys|Labels|Lines|List|Lists|Manifests|Messages|Models|Nodes|Notes|Outputs|Paths|Ports|Results|Roles|Roots|Rows|Sessions|Snippets|Steps|Symbols|Tasks|Tools|Values|Windows)$/

/**
 * 鼓励使用项目级原型扩展 (packages/core/src/extensions.ts) 的 .isEmpty / .isBlank 替代
 * 手写的 .length === 0 / `=== ''` / .trim().length === 0 之类样板。
 *
 * 仅作用于运行时业务代码（_shared 已默认排除）。
 * 启发式判定 array-like / string-like：变量名后缀（Items、Names...），
 * 变量声明类型、形参类型，以及调用 .filter/.map/.split/...trim() 等"已知 string-producing"调用。
 */
const preferPrototypeExtensions = defineCheck({
  id: 'velaros/code-style/prefer-prototype-extensions',
  title: 'Prefer prototype extensions (.isEmpty / .isBlank)',
  description: '业务代码用 .isEmpty / .isBlank 表达空检查，避免 .length === 0 / "" 比较等样板。',
  verifies: [
    '识别 `xs.length === 0` / `> 0` / `!xs.length` 等；空 → **`.isEmpty`**，非空 → **`!.isEmpty`**（与 `> 0` 常见写法一致）。',
    '无 **可选链** 的此类比较可 **`arch-guard run --fix`**（可选链保留手写：`!!x && !x.isEmpty`）。',
    '识别 `s === ""` / `s.trim() === ""` 等检查并提示用 .isEmpty / .isBlank。',
    'extensions.ts 实现自身豁免；**`SkippedFilePatterns`** 另含 **logger** / **typeGuards** / **constants/features** 等（见 `_shared`）；portable 包整体豁免。',
  ],
  tags: ['code-style', 'extensions'],
  defaultSeverity: 'info',
  run({ context, report }) {
    const section = report.section('Prototype extension usage')
    for (const info of collectCodeStyleFiles(context)) {
      if (info.relativePath === ExtensionsImplFile) continue
      const sourceFile = getCachedSourceFile(context, info)
      const hints = collectRuntimeHints(sourceFile)
      walk(sourceFile, (node) => {
        const violation = detectViolation(node, sourceFile, hints)
        if (!violation) return
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: violation.ruleId,
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" ${violation.text}`,
          fingerprintInput: `${info.relativePath}::${line}::${violation.ruleId}`,
          ...(violation.fix
            ? {
                fixPhase: VelarosCodeStyleFixPhase.preferPrototypeIsEmpty,
                fixStartOffset: violation.fix.replaceNode.getStart(sourceFile),
                applyFix: fixReplaceLengthCheck(
                  info.relativePath,
                  sourceFile,
                  violation.fix.replaceNode,
                  violation.fix.replacement
                ),
              }
            : {}),
        })
      })
    }
  },
})

interface RuntimeHints {
  arrayLikeNames: Set<string>
  stringLikeNames: Set<string>
  arrayReturningFunctionNames: Set<string>
}

interface DetectedViolation {
  ruleId: string
  text: string
  fix?: { replaceNode: ts.Node; replacement: string }
}

function detectViolation(
  node: ts.Node,
  sourceFile: ts.SourceFile,
  hints: RuntimeHints
): DetectedViolation | undefined {
  const emptyStringOperand = readEmptyStringComparison(node)
  if (emptyStringOperand) {
    const helper = isTrimCall(emptyStringOperand) ? 'isBlank' : 'isEmpty'
    return {
      ruleId: `empty-string-${helper}`,
      text: `compares with an empty string. Use String.${helper} instead.`,
    }
  }

  const pattern = readLengthIsEmptyPattern(node)
  if (!pattern) return undefined

  const helper = helperFor(pattern.lengthAccess.expression, hints)
  if (!helper) return undefined

  const optionalGuidance = pattern.lengthAccess.getText(sourceFile).includes('?.')
    ? ` For optional values, preserve absent-as-false semantics with "!!base && !base.${helper}".`
    : ''

  const wantsNonEmpty = pattern.preferNonEmpty
  const example = wantsNonEmpty ? `!base.${helper}` : `base.${helper}`
  const baseText = pattern.lengthAccess.expression.getText(sourceFile)
  const replacement = wantsNonEmpty ? `!${baseText}.${helper}` : `${baseText}.${helper}`
  const fix =
    pattern.lengthAccess.questionDotToken === undefined
      ? { replaceNode: pattern.replaceNode, replacement }
      : undefined

  return {
    ruleId: 'length-empty-check',
    text: `checks emptiness through .length. Prefer **\`${example}\`** (replace base with the real receiver).${optionalGuidance}`,
    fix,
  }
}

function readEmptyStringComparison(node: ts.Node): ts.Expression | undefined {
  if (!ts.isBinaryExpression(node)) return undefined
  if (!isEqualityOperator(node.operatorToken.kind)) return undefined
  if (isEmptyStringLiteral(node.left)) return node.right
  if (isEmptyStringLiteral(node.right)) return node.left
  return undefined
}

function isEqualityOperator(kind: ts.SyntaxKind): boolean {
  return (
    kind === ts.SyntaxKind.EqualsEqualsToken ||
    kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    kind === ts.SyntaxKind.ExclamationEqualsToken ||
    kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
  )
}

function isLengthOperator(kind: ts.SyntaxKind): boolean {
  return (
    isEqualityOperator(kind) ||
    kind === ts.SyntaxKind.GreaterThanToken ||
    kind === ts.SyntaxKind.GreaterThanEqualsToken ||
    kind === ts.SyntaxKind.LessThanToken ||
    kind === ts.SyntaxKind.LessThanEqualsToken
  )
}

function isEmptyStringLiteral(node: ts.Node): boolean {
  return ts.isStringLiteral(node) && node.text === ''
}

function isZeroLiteral(node: ts.Node): boolean {
  return ts.isNumericLiteral(node) && Number(node.text) === 0
}

function isOneLiteral(node: ts.Node): boolean {
  return ts.isNumericLiteral(node) && Number(node.text) === 1
}

interface LengthIsEmptyPattern {
  lengthAccess: ts.PropertyAccessExpression
  replaceNode: ts.Node
  /** `true` → 非空（`!.isEmpty`）；`false` → 空（`.isEmpty`） */
  preferNonEmpty: boolean
}

function readLengthIsEmptyPattern(node: ts.Node): LengthIsEmptyPattern | undefined {
  if (ts.isBinaryExpression(node) && isLengthOperator(node.operatorToken.kind)) {
    const L = node.left
    const R = node.right
    const op = node.operatorToken.kind
    const lenL = isLengthAccess(L)
    const lenR = isLengthAccess(R)
    const zL = isZeroLiteral(L)
    const zR = isZeroLiteral(R)
    const oL = isOneLiteral(L)
    const oR = isOneLiteral(R)

    if (lenL && zR) {
      if (op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        return { lengthAccess: L, replaceNode: node, preferNonEmpty: false }
      }
      if (op === ts.SyntaxKind.ExclamationEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        return { lengthAccess: L, replaceNode: node, preferNonEmpty: true }
      }
      if (op === ts.SyntaxKind.GreaterThanToken) {
        return { lengthAccess: L, replaceNode: node, preferNonEmpty: true }
      }
      if (op === ts.SyntaxKind.LessThanEqualsToken) {
        return { lengthAccess: L, replaceNode: node, preferNonEmpty: false }
      }
      return undefined
    }
    if (lenL && oR) {
      if (op === ts.SyntaxKind.GreaterThanEqualsToken) {
        return { lengthAccess: L, replaceNode: node, preferNonEmpty: true }
      }
      if (op === ts.SyntaxKind.LessThanToken) {
        return { lengthAccess: L, replaceNode: node, preferNonEmpty: false }
      }
      return undefined
    }
    if (zL && lenR) {
      if (op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        return { lengthAccess: R, replaceNode: node, preferNonEmpty: false }
      }
      if (op === ts.SyntaxKind.ExclamationEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        return { lengthAccess: R, replaceNode: node, preferNonEmpty: true }
      }
      if (op === ts.SyntaxKind.LessThanToken) {
        return { lengthAccess: R, replaceNode: node, preferNonEmpty: true }
      }
      if (op === ts.SyntaxKind.GreaterThanEqualsToken) {
        return { lengthAccess: R, replaceNode: node, preferNonEmpty: false }
      }
      return undefined
    }
    if (oL && lenR && op === ts.SyntaxKind.LessThanEqualsToken) {
      return { lengthAccess: R, replaceNode: node, preferNonEmpty: true }
    }
    return undefined
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.ExclamationToken &&
    isLengthAccess(node.operand)
  ) {
    return { lengthAccess: node.operand, replaceNode: node, preferNonEmpty: false }
  }
  if (isLengthAccess(node) && isBooleanContextNode(node)) {
    return { lengthAccess: node, replaceNode: node, preferNonEmpty: true }
  }
  return undefined
}

function isLengthAccess(node: ts.Node): node is ts.PropertyAccessExpression {
  return ts.isPropertyAccessExpression(node) && node.name.text === 'length'
}

function isTrimCall(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    node.arguments.length === 0 &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'trim'
  )
}

function isBooleanContextNode(node: ts.Node): boolean {
  let expression: ts.Node = node
  let parent: ts.Node | undefined = expression.parent
  while (parent && ts.isBinaryExpression(parent) && isLogicalOperator(parent.operatorToken.kind)) {
    expression = parent
    parent = parent.parent
  }
  if (!parent) return false
  if (
    (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) &&
    parent.expression === expression
  ) {
    return true
  }
  if (ts.isConditionalExpression(parent) && parent.condition === expression) return true
  if (ts.isForStatement(parent) && parent.condition === expression) return true
  if (
    ts.isCallExpression(parent) &&
    ts.isIdentifier(parent.expression) &&
    parent.expression.text === 'Boolean' &&
    parent.arguments[0] === expression
  ) {
    return true
  }
  return false
}

function isLogicalOperator(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.AmpersandAmpersandToken
}

function helperFor(expression: ts.Expression, hints: RuntimeHints): 'isEmpty' | 'isBlank' | undefined {
  if (isTrimCall(expression)) return 'isBlank'
  if (ts.isIdentifier(expression)) {
    if (hints.stringLikeNames.has(expression.text)) return 'isEmpty'
    if (hints.arrayLikeNames.has(expression.text)) return 'isEmpty'
  }
  if (looksLikeArrayFactory(expression, hints)) return 'isEmpty'
  if (looksLikeStringFactory(expression)) return 'isEmpty'
  if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) return 'isEmpty'
  return undefined
}

function looksLikeArrayFactory(expression: ts.Expression, hints: RuntimeHints): boolean {
  if (ts.isArrayLiteralExpression(expression)) return true
  if (!ts.isCallExpression(expression)) return false
  const callee = expression.expression
  if (ts.isIdentifier(callee)) return hints.arrayReturningFunctionNames.has(callee.text)
  if (!ts.isPropertyAccessExpression(callee)) return false
  if (ArrayFactoryMethodNames.has(callee.name.text)) return true
  if (ts.isIdentifier(callee.expression)) {
    if (callee.expression.text === 'Array' && callee.name.text === 'from') return true
    if (callee.expression.text === 'Object' && ['entries', 'keys', 'values'].includes(callee.name.text)) {
      return true
    }
  }
  const name = readCalleeName(callee)
  return Boolean(name && ArrayReturningNamePattern.test(name))
}

function looksLikeStringFactory(expression: ts.Expression): boolean {
  if (ts.isStringLiteralLike(expression)) return true
  if (!ts.isCallExpression(expression)) return false
  if (!ts.isPropertyAccessExpression(expression.expression)) return false
  return StringFactoryMethodNames.has(expression.expression.name.text)
}

function readCalleeName(callee: ts.Expression): string | undefined {
  if (ts.isIdentifier(callee)) return callee.text
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  return undefined
}

function isArrayTypeNode(node: ts.TypeNode | undefined): boolean {
  if (!node) return false
  if (ts.isArrayTypeNode(node)) return true
  if (!ts.isTypeReferenceNode(node)) return false
  const name = node.typeName.getText()
  return name === 'Array' || name === 'ReadonlyArray'
}

function isStringTypeNode(node: ts.TypeNode | undefined): boolean {
  return node?.kind === ts.SyntaxKind.StringKeyword
}

function collectRuntimeHints(sourceFile: ts.SourceFile): RuntimeHints {
  const hints: RuntimeHints = {
    arrayLikeNames: new Set(),
    stringLikeNames: new Set(),
    arrayReturningFunctionNames: new Set(),
  }

  const collectFunctions = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name && isArrayTypeNode(node.type)) {
      hints.arrayReturningFunctionNames.add(node.name.text)
    }
    ts.forEachChild(node, collectFunctions)
  }
  collectFunctions(sourceFile)

  const collectNames = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const init = node.initializer
      if (isArrayTypeNode(node.type) || (init && looksLikeArrayFactory(init, hints))) {
        hints.arrayLikeNames.add(node.name.text)
      }
      if (isStringTypeNode(node.type) || (init && looksLikeStringFactory(init))) {
        hints.stringLikeNames.add(node.name.text)
      }
    }
    if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      if (isArrayTypeNode(node.type)) hints.arrayLikeNames.add(node.name.text)
      if (isStringTypeNode(node.type)) hints.stringLikeNames.add(node.name.text)
    }
    ts.forEachChild(node, collectNames)
  }
  collectNames(sourceFile)

  return hints
}

function fixReplaceLengthCheck(
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node,
  replacement: string
): (ctx: FixContext) => void {
  return (ctx) => {
    const text = ctx.readTextFile(relativePath)
    const start = node.getStart(sourceFile)
    const end = node.getEnd()
    ctx.writeTextFile(relativePath, `${text.slice(0, start)}${replacement}${text.slice(end)}`)
  }
}

export { preferPrototypeExtensions }
