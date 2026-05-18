import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

/**
 * 禁止"内联 null/undefined 归一化"——`x ?? null`、`x ?? undefined`、`x == null ? null : x` 这类。
 *
 * 需要把 `null | undefined` 收成 **`Nullable<T>`（`T | null`）** 时，不要写裸 `?? null`：
 * 使用全局 **`toNullable(expr)`**（在进程入口加载 `@velaros/core/extensions` 后可用，实现于 `packages/core/src/extensions.ts`）。
 *
 * 其它 absence 语义仍应在专用边界 helper（normalizer / adapter / mapper）里一次处理，
 * 避免在业务逻辑里反复转换或把 `undefined` 偷偷换成 `null` 的语义漂移。
 *
 * 合并了旧的两段子规则：
 *  - nullish-fallback churn （`x ?? null/undefined`）
 *  - nullish-ternary churn  （`cond == null ? null : x` 之类）
 */
const forbidNullishChurn = defineCheck({
  id: 'velaros/code-style/forbid-nullish-churn',
  title: 'Forbid inline null/undefined normalization churn',
  description:
    '业务代码不要内联做 null/undefined 转换；归一到 `null` 时用全局 toNullable（extensions），其余在边界 helper 处理。',
  verifies: [
    '识别 `?? null`、`?? undefined` 这种 fallback churn（`?? null` 的修复面：toNullable）。',
    '识别 `x == null ? null : x` 这种 nullish ternary churn。',
  ],
  tags: ['code-style', 'nullish-discipline'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Nullish normalization churn')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        const fallback = readNullishFallback(node)
        if (fallback) {
          const line = lineOf(sourceFile, node)
          const fixHint =
            fallback === 'null'
              ? ' Use global toNullable(...) instead (process entry must load @velaros/core/extensions).'
              : ' Keep the existing value or normalize at a boundary helper.'
          section.add({
            ruleId: 'fallback-to-nullish',
            file: info.relativePath,
            line,
            message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" falls back to ${fallback}.${fixHint}`,
            fingerprintInput: `${info.relativePath}::${line}::fallback::${fallback}`,
          })
          return
        }
        const ternary = readNullishTernaryChurn(sourceFile, node)
        if (ternary) {
          const line = lineOf(sourceFile, node)
          section.add({
            ruleId: 'ternary-nullish-churn',
            file: info.relativePath,
            line,
            message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" converts ${ternary.from} to ${ternary.to}. If the goal is Nullable<T>, use global toNullable(...); otherwise isolate conversion in a boundary helper.`,
            fingerprintInput: `${info.relativePath}::${line}::ternary::${ternary.from}->${ternary.to}`,
          })
        }
      })
    }
  },
})

function getNullishKind(node: ts.Node): 'null' | 'undefined' | undefined {
  if (node.kind === ts.SyntaxKind.NullKeyword) return 'null'
  if (ts.isIdentifier(node) && node.text === 'undefined') return 'undefined'
  if (ts.isVoidExpression(node)) return 'undefined'
  return undefined
}

function readNullishFallback(node: ts.Node): 'null' | 'undefined' | undefined {
  if (!ts.isBinaryExpression(node)) return undefined
  if (node.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken) return undefined
  return getNullishKind(node.right)
}

interface NullishComparison {
  expressionText: string
  isEquality: boolean
  nullishKind: 'null' | 'undefined'
}

function readNullishComparison(sourceFile: ts.SourceFile, node: ts.Node): NullishComparison | undefined {
  if (!ts.isBinaryExpression(node)) return undefined
  const kind = node.operatorToken.kind
  const isEqualityOp =
    kind === ts.SyntaxKind.EqualsEqualsToken || kind === ts.SyntaxKind.EqualsEqualsEqualsToken
  const isInequalityOp =
    kind === ts.SyntaxKind.ExclamationEqualsToken || kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
  if (!isEqualityOp && !isInequalityOp) return undefined
  const leftNullish = getNullishKind(node.left)
  const rightNullish = getNullishKind(node.right)
  if (!leftNullish && !rightNullish) return undefined
  const expressionNode = leftNullish ? node.right : node.left
  return {
    expressionText: expressionNode.getText(sourceFile),
    isEquality: isEqualityOp,
    nullishKind: (leftNullish ?? rightNullish)!,
  }
}

function readNullishTernaryChurn(
  sourceFile: ts.SourceFile,
  node: ts.Node
): { from: string; to: string } | undefined {
  if (!ts.isConditionalExpression(node)) return undefined
  const comparison = readNullishComparison(sourceFile, node.condition)
  if (!comparison) return undefined
  const nullishBranch = comparison.isEquality ? node.whenTrue : node.whenFalse
  const nonNullishBranch = comparison.isEquality ? node.whenFalse : node.whenTrue
  const nullishBranchKind = getNullishKind(nullishBranch)
  if (!nullishBranchKind) return undefined
  if (nullishBranchKind === comparison.nullishKind) return undefined
  if (nonNullishBranch.getText(sourceFile) !== comparison.expressionText) return undefined
  return { from: comparison.nullishKind, to: nullishBranchKind }
}

export { forbidNullishChurn }
