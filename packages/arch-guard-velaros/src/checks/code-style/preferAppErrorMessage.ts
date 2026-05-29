import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'
import type { FixContext } from '@velaros/arch-guard/core'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'
import { VelarosCodeStyleFixPhase } from './fixPhases'

interface ErrorMessageConditional {
  messageArgumentText: string
}

const preferAppErrorMessage = defineCheck({
  id: 'velaros/code-style/prefer-app-error-message',
  title: 'Prefer AppError.getMessage for unknown errors',
  description:
    '将 `error instanceof Error ? error.message : String(error)` 统一为 AppError.getMessage(error)。',
  verifies: [
    '识别 catch unknown 常见 message 三元。',
    '自动替换为 `AppError.getMessage(error)`。',
    'AppError 由 extensions 注入全局，fix 不额外插入 import。',
  ],
  tags: ['code-style', 'error-handling'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Prefer AppError.getMessage')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!ts.isConditionalExpression(node)) return
        const conditional = readErrorMessageConditional(sourceFile, node)
        if (!conditional) return

        const line = lineOf(sourceFile, node)
        const replacement = `AppError.getMessage(${conditional.messageArgumentText})`
        section.add({
          ruleId: 'prefer-app-error-message',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" — use ${replacement}.`,
          fingerprintInput: `${info.relativePath}::${line}::prefer-app-error-message`,
          fixPhase: VelarosCodeStyleFixPhase.preferAppErrorMessage,
          fixStartOffset: node.getStart(sourceFile),
          applyFix: fixReplaceText(info.relativePath, sourceFile, node, replacement),
        })
      })
    }
  },
})

function readErrorMessageConditional(
  sourceFile: ts.SourceFile,
  node: ts.ConditionalExpression
): ErrorMessageConditional | undefined {
  const errorExpression = readInstanceofErrorExpression(node.condition)
  if (!errorExpression) return undefined

  const errorExpressionText = errorExpression.getText(sourceFile)
  if (!isMessageAccessOf(node.whenTrue, errorExpressionText, sourceFile)) return undefined
  const messageArgumentText = readStringCallArgumentText(
    node.whenFalse,
    errorExpressionText,
    sourceFile
  )
  if (!messageArgumentText) return undefined

  return { messageArgumentText }
}

function readInstanceofErrorExpression(expression: ts.Expression): ts.Expression | undefined {
  const unwrapped = unwrapParens(expression)
  if (
    !ts.isBinaryExpression(unwrapped) ||
    unwrapped.operatorToken.kind !== ts.SyntaxKind.InstanceOfKeyword
  ) {
    return undefined
  }
  const right = unwrapParens(unwrapped.right)
  return ts.isIdentifier(right) && right.text === 'Error' ? unwrapped.left : undefined
}

function isMessageAccessOf(
  expression: ts.Expression,
  errorExpressionText: string,
  sourceFile: ts.SourceFile
): boolean {
  const unwrapped = unwrapParens(expression)
  return (
    ts.isPropertyAccessExpression(unwrapped) &&
    unwrapped.name.text === 'message' &&
    unwrapped.expression.getText(sourceFile) === errorExpressionText
  )
}

function readStringCallArgumentText(
  expression: ts.Expression,
  errorExpressionText: string,
  sourceFile: ts.SourceFile
): string | undefined {
  const unwrapped = unwrapParens(expression)
  if (!ts.isCallExpression(unwrapped) || unwrapped.arguments.length !== 1) {
    return undefined
  }
  const callee = unwrapParens(unwrapped.expression)
  if (!ts.isIdentifier(callee) || callee.text !== 'String') {
    return undefined
  }

  const arg = unwrapped.arguments[0]
  if (!arg) return undefined
  if (arg.getText(sourceFile) === errorExpressionText) return errorExpressionText
  if (isEmptyStringNullishFallback(arg, errorExpressionText, sourceFile)) {
    return arg.getText(sourceFile)
  }
  return undefined
}

function isEmptyStringNullishFallback(
  expression: ts.Expression,
  errorExpressionText: string,
  sourceFile: ts.SourceFile
): boolean {
  const unwrapped = unwrapParens(expression)
  if (
    !ts.isBinaryExpression(unwrapped) ||
    unwrapped.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken
  ) {
    return false
  }
  if (unwrapped.left.getText(sourceFile) !== errorExpressionText) {
    return false
  }
  const right = unwrapParens(unwrapped.right)
  return ts.isStringLiteralLike(right) && right.text === ''
}

function unwrapParens<T extends ts.Expression>(expression: T): ts.Expression {
  let current: ts.Expression = expression
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression
  }
  return current
}

function fixReplaceText(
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

export { preferAppErrorMessage }
