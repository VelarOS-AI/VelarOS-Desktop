import ts from 'typescript'

import { type CheckReportSection, defineCheck } from '@velaros/arch-guard'
import type { FixContext } from '@velaros/arch-guard/core'
import { replaceModuleSpecifierLiterals } from '@velaros/arch-guard/utils'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'
import { VelarosCodeStyleFixPhase } from './fixPhases'

/** 权威的 JSON 「plain object」读取器 —— 唯一定义克隆入口。 */
const CanonicalUnknownJsonRecordFile = 'packages/core/src/utils/unknownJsonRecord.ts'

/** 渲染进程仅此文件允许直引 `@velaros/core/.../unknownJsonRecord`，并再 export 给业务。 */
const RendererUnknownJsonWhitelist = new Set(['src/renderer/src/utils/index.ts'])

const CoreUnknownJsonRecordSpecifier = '@velaros/core/utils/unknownJsonRecord'
const UnknownJsonRecordImportSpecifiers = new Set([CoreUnknownJsonRecordSpecifier, '@utils'])

/** 禁止在业务源码里手写与 canonical 模块同名的局部克隆。 */
const ForbiddenDuplicateHelperNames = new Set(['asRecord', 'readRecord'])

/**
 * 强制使用 `packages/core/src/utils/unknownJsonRecord.ts`（及渲染层 `@utils` re-export）解析 `unknown`/JSON，
 * 禁止散落 `function asRecord`/`readRecord` 副本；渲染目录禁止绕过 `@utils` barrel 直引 core。
 */
const canonicalUnknownJsonRecord = defineCheck({
  id: 'velaros/code-style/canonical-unknown-json-record',
  title: 'Canonical unknown JSON record helpers',
  description:
    'JSON payload 收窄与字段读取必须使用 packages/core/utils/unknownJsonRecord；渲染层经由 `src/renderer/src/utils/index.ts` re-export，业务从 `@utils` import。',
  verifies: [
    '除权威文件外，禁止声明名为 asRecord/readRecord 的函数、方法与同名 const 箭头克隆。',
    'src/renderer/src/ 下除 utils/index.ts 外，禁止从 @velaros/core/utils/unknownJsonRecord import（须从 `@utils` 取用 barrel re-export）。',
  ],
  tags: ['code-style', 'json', 'architecture'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Canonical unknown JSON record')
    const rendererPrefix = 'src/renderer/src/'

    for (const info of collectCodeStyleFiles(context)) {
      if (info.relativePath === CanonicalUnknownJsonRecordFile) {
        continue
      }

      const sourceFile = getCachedSourceFile(context, info)

      walk(sourceFile, (node) =>
        reportForbiddenDuplicateDeclarations(section, info.relativePath, sourceFile, node)
      )

      reportReadStringNullishChains(section, info.relativePath, sourceFile)

      if (
        info.relativePath.startsWith(rendererPrefix) &&
        !RendererUnknownJsonWhitelist.has(info.relativePath)
      ) {
        walk(sourceFile, (node) =>
          reportRendererCoreDirectImport(section, info.relativePath, sourceFile, node)
        )
      }
    }
  },
})

function reportForbiddenDuplicateDeclarations(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node
): void {
  const name = readForbiddenBoundName(node)
  if (!name) {
    return
  }

  const line = lineOf(sourceFile, node)
  section.add({
    ruleId: 'duplicate-unknown-json-helper',
    file: relativePath,
    line,
    message: `${relativePath}:${line}: local "${name}" duplicates @velaros/core/utils/unknownJsonRecord — import isRecord/readRecord/asRecord from the canonical module instead (${snippetOf(sourceFile, node)}).`,
    fingerprintInput: `${relativePath}::${line}::${name}`,
    suggestion: `Delete this helper and use \`${name}\` from \`@velaros/core/utils/unknownJsonRecord\`, or — in renderer code — import from \`@utils\` (see src/renderer/src/utils/index.ts).`,
  })
}

function reportRendererCoreDirectImport(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node
): void {
  if (
    !ts.isImportDeclaration(node) ||
    !node.moduleSpecifier ||
    !ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return
  }

  if (node.moduleSpecifier.text !== CoreUnknownJsonRecordSpecifier) {
    return
  }

  const line = lineOf(sourceFile, node)
  section.add({
    ruleId: 'renderer-direct-unknown-json-record-import',
    file: relativePath,
    line,
    message: `${relativePath}:${line}: renderer code must import from "@utils" (utils/index.ts re-export) instead of "${CoreUnknownJsonRecordSpecifier}".`,
    fingerprintInput: `${relativePath}::${line}::direct-core-unknown-json-record`,
    suggestion: `Change the module specifier to "@utils".`,
    fixStartOffset: node.getFullStart(),
    applyFix: (fixCtx) => {
      const text = fixCtx.readTextFile(relativePath)
      const next = replaceModuleSpecifierLiterals(text, CoreUnknownJsonRecordSpecifier, '@utils')
      if (next !== text) fixCtx.writeTextFile(relativePath, next)
    },
  })
}

interface UnknownJsonImportInfo {
  node: ts.ImportDeclaration
  hasReadFirstString: boolean
}

interface ReadStringOperandPlan {
  accessText: string
}

interface ReadStringChainFixPlan {
  node: ts.Expression
  replacement: string
  readStringIdentifierStarts: readonly number[]
}

interface TextReplacement {
  start: number
  end: number
  replacement: string
}

function reportReadStringNullishChains(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile
): void {
  const importInfo = findUnknownJsonReadStringImport(sourceFile)
  if (!importInfo) {
    return
  }

  const plans = collectReadStringNullishChainPlans(sourceFile)
  if (plans.length === 0) {
    return
  }

  const firstPlan = plans[0]
  const line = lineOf(sourceFile, firstPlan.node)
  section.add({
    ruleId: 'prefer-read-first-string',
    file: relativePath,
    line,
    message: `${relativePath}:${line}: ${plans.length} readString nullish chain(s) can use readFirstString(...) with optional chaining.`,
    fingerprintInput: `${relativePath}::prefer-read-first-string`,
    suggestion:
      'Use `readFirstString(record?.field, fallback?.field)` for multi-field string fallbacks.',
    fixPhase: VelarosCodeStyleFixPhase.preferReadFirstString,
    fixStartOffset: firstPlan.node.getStart(sourceFile),
    applyFix: fixReadStringNullishChains(relativePath, sourceFile, importInfo, plans),
  })
}

function findUnknownJsonReadStringImport(
  sourceFile: ts.SourceFile
): UnknownJsonImportInfo | undefined {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue
    }

    if (!UnknownJsonRecordImportSpecifiers.has(statement.moduleSpecifier.text)) {
      continue
    }

    const namedBindings = statement.importClause?.namedBindings
    if (!namedBindings || !ts.isNamedImports(namedBindings)) {
      continue
    }

    const hasReadString = namedBindings.elements.some(
      (element) => !element.propertyName && element.name.text === 'readString'
    )
    if (!hasReadString) {
      continue
    }

    return {
      node: statement,
      hasReadFirstString: namedBindings.elements.some(
        (element) => !element.propertyName && element.name.text === 'readFirstString'
      ),
    }
  }

  return undefined
}

function collectReadStringNullishChainPlans(sourceFile: ts.SourceFile): ReadStringChainFixPlan[] {
  const plans: ReadStringChainFixPlan[] = []

  walk(sourceFile, (node) => {
    if (!isNullishBinary(node) || hasNullishBinaryParent(node)) {
      return
    }

    const plan = buildReadStringNullishChainPlan(sourceFile, node)
    if (plan) {
      plans.push(plan)
    }
  })

  return plans
}

function buildReadStringNullishChainPlan(
  sourceFile: ts.SourceFile,
  node: ts.BinaryExpression
): ReadStringChainFixPlan | undefined {
  const operands = flattenNullishOperands(node)
  const readStringOperands: ReadStringOperandPlan[] = []
  const readStringIdentifierStarts: number[] = []

  let index = 0
  for (; index < operands.length; index += 1) {
    const operand = readReadStringOperand(sourceFile, operands[index])
    if (!operand) {
      break
    }

    readStringOperands.push(operand)
    readStringIdentifierStarts.push(...readReadStringIdentifierStarts(operands[index]))
  }

  if (readStringOperands.length < 2) {
    return undefined
  }

  const readFirstStringCall = `readFirstString(${readStringOperands
    .map((operand) => operand.accessText)
    .join(', ')})`
  const fallbackOperands = operands.slice(index)
  const replacement =
    fallbackOperands.length === 0
      ? readFirstStringCall
      : `${readFirstStringCall} ?? ${fallbackOperands
          .map((operand) => operand.getText(sourceFile))
          .join(' ?? ')}`

  return {
    node,
    replacement,
    readStringIdentifierStarts,
  }
}

function readReadStringOperand(
  sourceFile: ts.SourceFile,
  operand: ts.Expression
): ReadStringOperandPlan | undefined {
  const expression = stripParentheses(operand)
  const call = readDirectReadStringCall(expression)
  if (call) {
    return { accessText: formatOptionalPropertyAccess(sourceFile, call.base, call.key) }
  }

  if (!ts.isConditionalExpression(expression)) {
    return undefined
  }

  if (!isNullishLiteral(stripParentheses(expression.whenFalse))) {
    return undefined
  }

  const guardedCall = readDirectReadStringCall(stripParentheses(expression.whenTrue))
  if (!guardedCall) {
    return undefined
  }

  const conditionText = stripParentheses(expression.condition).getText(sourceFile)
  const baseText = guardedCall.base.getText(sourceFile)
  if (conditionText !== baseText) {
    return undefined
  }

  return { accessText: formatOptionalPropertyAccess(sourceFile, guardedCall.base, guardedCall.key) }
}

function readDirectReadStringCall(
  expression: ts.Expression
): { base: ts.Expression; key: string } | undefined {
  if (!ts.isCallExpression(expression) || !ts.isIdentifier(expression.expression)) {
    return undefined
  }

  if (expression.expression.text !== 'readString' || expression.arguments.length < 2) {
    return undefined
  }

  const key = expression.arguments[1]
  if (!isStringLiteralLike(key)) {
    return undefined
  }

  return {
    base: expression.arguments[0],
    key: key.text,
  }
}

function readReadStringIdentifierStarts(expression: ts.Expression): number[] {
  const starts: number[] = []
  walk(expression, (node) => {
    if (ts.isIdentifier(node) && node.text === 'readString') {
      starts.push(node.getStart())
    }
  })
  return starts
}

function flattenNullishOperands(expression: ts.Expression): ts.Expression[] {
  const unwrapped = stripParentheses(expression)
  if (isNullishBinary(unwrapped)) {
    return [...flattenNullishOperands(unwrapped.left), ...flattenNullishOperands(unwrapped.right)]
  }
  return [unwrapped]
}

function isNullishBinary(node: ts.Node): node is ts.BinaryExpression {
  return (
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  )
}

function hasNullishBinaryParent(node: ts.Node): boolean {
  let parent = node.parent
  while (parent && ts.isParenthesizedExpression(parent)) {
    parent = parent.parent
  }
  return Boolean(parent && isNullishBinary(parent))
}

function stripParentheses<T extends ts.Expression>(expression: T): ts.Expression {
  let current: ts.Expression = expression
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression
  }
  return current
}

function isNullishLiteral(expression: ts.Expression): boolean {
  return (
    expression.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(expression) && expression.text === 'undefined')
  )
}

function isStringLiteralLike(
  node: ts.Node
): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
}

function formatOptionalPropertyAccess(
  sourceFile: ts.SourceFile,
  base: ts.Expression,
  key: string
): string {
  const baseText = formatOptionalAccessBase(sourceFile, base)
  return isIdentifierKey(key) ? `${baseText}?.${key}` : `${baseText}?.[${JSON.stringify(key)}]`
}

function formatOptionalAccessBase(sourceFile: ts.SourceFile, base: ts.Expression): string {
  const text = base.getText(sourceFile)
  return canUseOptionalAccessBaseDirectly(base) ? text : `(${text})`
}

function canUseOptionalAccessBaseDirectly(base: ts.Expression): boolean {
  return (
    ts.isIdentifier(base) ||
    base.kind === ts.SyntaxKind.ThisKeyword ||
    ts.isPropertyAccessExpression(base) ||
    ts.isElementAccessExpression(base) ||
    ts.isCallExpression(base) ||
    ts.isNonNullExpression(base)
  )
}

function isIdentifierKey(key: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(key)
}

function fixReadStringNullishChains(
  relativePath: string,
  sourceFile: ts.SourceFile,
  importInfo: UnknownJsonImportInfo,
  plans: readonly ReadStringChainFixPlan[]
): (ctx: FixContext) => void {
  return (ctx) => {
    const replacements = buildReadFirstStringReplacements(sourceFile, importInfo, plans)
    let text = ctx.readTextFile(relativePath)
    for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
      text = `${text.slice(0, replacement.start)}${replacement.replacement}${text.slice(replacement.end)}`
    }
    ctx.writeTextFile(relativePath, text)
  }
}

function buildReadFirstStringReplacements(
  sourceFile: ts.SourceFile,
  importInfo: UnknownJsonImportInfo,
  plans: readonly ReadStringChainFixPlan[]
): TextReplacement[] {
  const replacements: TextReplacement[] = plans.map((plan) => ({
    start: plan.node.getStart(sourceFile),
    end: plan.node.end,
    replacement: plan.replacement,
  }))

  const removeReadString = shouldRemoveReadStringImport(sourceFile, plans)
  const importReplacement = formatUnknownJsonImport(sourceFile, importInfo, removeReadString)
  if (importReplacement !== importInfo.node.getText(sourceFile)) {
    replacements.push({
      start: importInfo.node.getStart(sourceFile),
      end: importInfo.node.end,
      replacement: importReplacement,
    })
  }

  return replacements
}

function shouldRemoveReadStringImport(
  sourceFile: ts.SourceFile,
  plans: readonly ReadStringChainFixPlan[]
): boolean {
  const coveredStarts = new Set(plans.flatMap((plan) => plan.readStringIdentifierStarts))
  let hasUncoveredReadStringReference = false

  walk(sourceFile, (node) => {
    if (!ts.isIdentifier(node) || node.text !== 'readString') {
      return
    }

    if (isImportSpecifierIdentifier(node)) {
      return
    }

    if (!coveredStarts.has(node.getStart())) {
      hasUncoveredReadStringReference = true
    }
  })

  return !hasUncoveredReadStringReference
}

function isImportSpecifierIdentifier(node: ts.Identifier): boolean {
  return ts.isImportSpecifier(node.parent)
}

function formatUnknownJsonImport(
  sourceFile: ts.SourceFile,
  importInfo: UnknownJsonImportInfo,
  removeReadString: boolean
): string {
  const importClause = importInfo.node.importClause
  const namedBindings = importClause?.namedBindings
  if (!importClause || !namedBindings || !ts.isNamedImports(namedBindings)) {
    return importInfo.node.getText(sourceFile)
  }

  const moduleSpecifier = importInfo.node.moduleSpecifier.getText(sourceFile)
  const specifiers = namedBindings.elements
    .filter(
      (element) =>
        !(removeReadString && !element.propertyName && element.name.text === 'readString')
    )
    .map((element) => element.getText(sourceFile))

  if (!importInfo.hasReadFirstString) {
    const readStringIndex = specifiers.findIndex((specifier) => specifier === 'readString')
    if (readStringIndex === -1) {
      specifiers.push('readFirstString')
    } else {
      specifiers.splice(readStringIndex, 0, 'readFirstString')
    }
  }

  return `import { ${specifiers.join(', ')} } from ${moduleSpecifier}`
}

function readForbiddenBoundName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) && node.name && ts.isIdentifier(node.name)) {
    return ForbiddenDuplicateHelperNames.has(node.name.text) ? node.name.text : undefined
  }

  if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name)) {
    return ForbiddenDuplicateHelperNames.has(node.name.text) ? node.name.text : undefined
  }

  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    if (!ForbiddenDuplicateHelperNames.has(node.name.text)) {
      return undefined
    }
    if (
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      return node.name.text
    }
  }

  return undefined
}

export { canonicalUnknownJsonRecord }
