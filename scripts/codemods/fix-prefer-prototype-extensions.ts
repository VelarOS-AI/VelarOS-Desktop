/**
 * One-shot codemod: apply velaros/code-style/prefer-prototype-extensions fixes.
 * Mirrors detection in packages/arch-guard-velaros/src/checks/code-style/preferPrototypeExtensions.ts
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const ExtensionsImplFile = 'packages/core/src/extensions.ts'

const ArrayFactoryMethodNames = new Set(['filter', 'flatMap', 'map', 'slice', 'sort', 'split'])
const StringFactoryMethodNames = new Set(['replace', 'slice', 'substring', 'toLowerCase', 'toUpperCase', 'trim'])
const ArrayReturningNamePattern =
  /(?:Artifacts|Branches|Candidates|Categories|Changes|Commands|Entries|Features|Files|Hints|Ids|IDs|Items|Keys|Labels|Lines|List|Lists|Manifests|Messages|Models|Nodes|Notes|Outputs|Paths|Ports|Results|Roles|Roots|Rows|Sessions|Snippets|Steps|Symbols|Tasks|Tools|Values|Windows)$/

const RuntimeSourceRoots: readonly string[] = [
  'src/main/',
  'src/preload/',
  'src/renderer/src/',
  'src/shared/',
  'packages/agent-runtime/src/',
  'packages/browser-runtime/src/',
  'packages/browser-tools/src/',
  'packages/core/src/',
  'packages/memory-knowledge/src/',
  'packages/model-runtime/src/',
  'packages/office-tools/src/',
  'packages/system-tools/src/',
  'packages/ui-foundation/src/',
  'packages/ui-velar/src/',
  'packages/workspace-tools/src/',
  'packages/workspace/src/',
]

const PortableLibraryPrefixes: readonly string[] = [
  'packages/arch-guard/',
  'packages/arch-guard-velaros/',
  'packages/workspace/',
]

const SkippedFilePatterns: readonly RegExp[] = [
  /\.d\.ts$/,
  /\.generated\./,
  /\/generated\//,
  /\/fixtures?\//,
  /\/mocks?\//,
  /\/test\//,
  /\/tests\//,
  /\/__tests__\//,
]

interface RuntimeHints {
  arrayLikeNames: Set<string>
  stringLikeNames: Set<string>
  arrayReturningFunctionNames: Set<string>
}

interface DetectedViolation {
  ruleId: string
  text: string
}

function scriptKindFor(filePath: string): ts.ScriptKind {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.tsx') return ts.ScriptKind.TSX
  if (ext === '.jsx') return ts.ScriptKind.JSX
  if (ext === '.js' || ext === '.mjs') return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

function isPortableLibraryFile(relativePath: string): boolean {
  return PortableLibraryPrefixes.some((prefix) => relativePath.startsWith(prefix))
}

function collectTsFiles(repoRoot: string): string[] {
  const out: string[] = []
  const roots = ['src', 'packages']

  const walk = (dir: string): void => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      const abs = path.join(dir, ent.name)
      const rel = path.relative(repoRoot, abs).replaceAll('\\', '/')
      if (ent.isDirectory()) {
        if (['node_modules', 'dist', 'build', 'out', 'coverage'].includes(ent.name)) continue
        walk(abs)
      } else if (/\.(tsx|ts)$/.test(ent.name) && !ent.name.endsWith('.d.ts')) {
        if (SkippedFilePatterns.some((p) => p.test(rel))) continue
        if (isPortableLibraryFile(rel)) continue
        if (!RuntimeSourceRoots.some((root) => rel.startsWith(root))) continue
        if (!roots.some((r) => rel.startsWith(`${r}/`) || rel.startsWith(`${r}\\`))) continue
        out.push(abs)
      }
    }
  }

  for (const r of roots) walk(path.join(repoRoot, r))
  return out.sort()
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

function readEmptyStringComparison(node: ts.Node): ts.Expression | undefined {
  if (!ts.isBinaryExpression(node)) return undefined
  if (!isEqualityOperator(node.operatorToken.kind)) return undefined
  if (isEmptyStringLiteral(node.left)) return node.right
  if (isEmptyStringLiteral(node.right)) return node.left
  return undefined
}

function isLogicalOperator(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.AmpersandAmpersandToken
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

function readLengthBooleanContext(node: ts.Node): ts.PropertyAccessExpression | undefined {
  if (ts.isBinaryExpression(node) && isLengthOperator(node.operatorToken.kind)) {
    if (isLengthAccess(node.left) && isZeroLiteral(node.right)) return node.left
    if (isZeroLiteral(node.left) && isLengthAccess(node.right)) return node.right
    return undefined
  }
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.ExclamationToken &&
    isLengthAccess(node.operand)
  ) {
    return node.operand
  }
  if (isLengthAccess(node) && isBooleanContextNode(node)) return node
  return undefined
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
      text: '',
    }
  }

  const lengthAccess = readLengthBooleanContext(node)
  if (!lengthAccess) return undefined

  const helper = helperFor(lengthAccess.expression, hints)
  if (!helper) return undefined

  return {
    ruleId: 'length-empty-check',
    text: '',
  }
}

function walk(node: ts.Node, visitor: (n: ts.Node) => void): void {
  visitor(node)
  ts.forEachChild(node, (child) => walk(child, visitor))
}

/** Expand detection for length comparisons the linter reports but readLengthBooleanContext misses alone */
function readExtendedLengthBinary(
  node: ts.Node
): { lengthNode: ts.PropertyAccessExpression; op: ts.SyntaxKind; zeroSide: 'left' | 'right' } | undefined {
  if (!ts.isBinaryExpression(node)) return undefined
  const op = node.operatorToken.kind
  if (!isLengthOperator(op)) return undefined
  if (isLengthAccess(node.left)) {
    if (isZeroLiteral(node.right) || isOneLiteral(node.right)) return { lengthNode: node.left, op, zeroSide: 'right' }
    return undefined
  }
  if (isLengthAccess(node.right)) {
    if (isZeroLiteral(node.left) || isOneLiteral(node.left)) return { lengthNode: node.right, op, zeroSide: 'left' }
    return undefined
  }
  return undefined
}

function helperAppliesToLengthExpr(expr: ts.Expression, hints: RuntimeHints): boolean {
  return helperFor(expr, hints) !== undefined
}

function computeReplacement(
  node: ts.Node,
  violation: DetectedViolation,
  sourceFile: ts.SourceFile,
  hints: RuntimeHints
): string | undefined {
  const sf = sourceFile

  if (violation.ruleId.startsWith('empty-string')) {
    if (!ts.isBinaryExpression(node)) return undefined
    const operand = readEmptyStringComparison(node)!
    const helper = violation.ruleId.endsWith('isBlank') ? 'isBlank' : 'isEmpty'
    const op = node.operatorToken.kind
    const neg =
      op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken
    const inner = `${operand.getText(sf)}.${helper}`
    return neg ? `!${inner}` : inner
  }

  if (violation.ruleId !== 'length-empty-check') return undefined

  const ext = readExtendedLengthBinary(node)
  if (ext && helperAppliesToLengthExpr(ext.lengthNode.expression, hints)) {
    const recv = ext.lengthNode.expression.getText(sf)
    const { op } = ext
    const other = ext.zeroSide === 'right' ? node.right : node.left

    if (isZeroLiteral(other)) {
      if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return `${recv}.isEmpty`
      if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken)
        return `!${recv}.isEmpty`
      if (op === ts.SyntaxKind.GreaterThanToken) return `!${recv}.isEmpty`
      if (op === ts.SyntaxKind.LessThanEqualsToken) return `${recv}.isEmpty`
      // `length >= 0` / `length < 0` are not equivalent to isEmpty; skip (leave for manual review if flagged).
      if (op === ts.SyntaxKind.GreaterThanEqualsToken || op === ts.SyntaxKind.LessThanToken) return undefined
    }
    if (isOneLiteral(other)) {
      if (op === ts.SyntaxKind.GreaterThanEqualsToken) return `!${recv}.isEmpty`
      if (op === ts.SyntaxKind.LessThanToken) return `${recv}.isEmpty`
    }
  }

  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.ExclamationToken &&
    isLengthAccess(node.operand)
  ) {
    const recv = node.operand.expression.getText(sf)
    return `${recv}.isEmpty`
  }

  if (isLengthAccess(node) && isBooleanContextNode(node)) {
    const recv = node.expression.getText(sf)
    return `!${recv}.isEmpty`
  }

  return undefined
}

function processFile(absPath: string, repoRoot: string): boolean {
  const relativePath = path.relative(repoRoot, absPath).replaceAll('\\', '/')
  if (relativePath === ExtensionsImplFile) return false

  const original = fs.readFileSync(absPath, 'utf8')
  const sourceFile = ts.createSourceFile(absPath, original, ts.ScriptTarget.Latest, true, scriptKindFor(absPath))

  const hints = collectRuntimeHints(sourceFile)
  const replacements: Array<{ start: number; end: number; text: string }> = []

  walk(sourceFile, (node) => {
    const v = detectViolation(node, sourceFile, hints)
    if (!v) return
    const text = computeReplacement(node, v, sourceFile, hints)
    if (!text) return
    replacements.push({ start: node.getStart(sourceFile), end: node.getEnd(), text })
  })

  if (replacements.length === 0) return false

  replacements.sort((a, b) => b.start - a.start)
  let out = original
  for (const r of replacements) {
    out = `${out.slice(0, r.start)}${r.text}${out.slice(r.end)}`
  }
  if (out !== original) {
    fs.writeFileSync(absPath, out, 'utf8')
    console.error(`fixed ${replacements.length} → ${relativePath}`)
    return true
  }
  return false
}

const repoRoot = path.resolve(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'))

let touched = 0
for (const f of collectTsFiles(repoRoot)) {
  if (processFile(f, repoRoot)) touched += 1
}

console.error(`Done. Files modified: ${touched}`)
