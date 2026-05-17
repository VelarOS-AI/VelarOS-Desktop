import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

/**
 * 三元/if 把 boolean 再"包装一次"是冗余的。
 *
 *   x ? true : false                 →  Boolean(x) 或 !!x（视项目风格）
 *   x ? false : true                 →  !x
 *   if (cond) return true; return false  →  return cond
 *   if (cond) { return true } else { return false }  →  return cond
 *
 * 这条规则只识别非常保守的模式（两边都是 true/false literal），不会误伤业务。
 */
const forbidUselessConditional = defineCheck({
  id: 'velaros/code-style/forbid-useless-conditional',
  title: 'Forbid useless boolean-returning conditionals',
  description: '把 boolean 再包装成 true/false 的三元/if 是冗余的；直接返回 boolean 表达式。',
  verifies: [
    '识别 `cond ? true : false` / `cond ? false : true` 三元。',
    '识别 `if (cond) return true; return false` / `if/else { return true } { return false }` 模式。',
  ],
  tags: ['code-style', 'readability'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const section = report.section('Useless boolean conditional')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (ts.isConditionalExpression(node)) {
          const flipped = readBooleanLiteralPair(node.whenTrue, node.whenFalse)
          if (!flipped) return
          const line = lineOf(sourceFile, node)
          section.add({
            ruleId: 'ternary-to-boolean',
            file: info.relativePath,
            line,
            message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" wraps a boolean inside a ternary. Return ${flipped.suggestion} directly.`,
            fingerprintInput: `${info.relativePath}::${line}::useless-ternary`,
          })
          return
        }
        if (ts.isIfStatement(node)) {
          const flipped = readIfReturnsBooleanPair(node)
          if (!flipped) return
          const line = lineOf(sourceFile, node)
          section.add({
            ruleId: 'if-to-boolean',
            file: info.relativePath,
            line,
            message: `${info.relativePath}:${line}: if/else returns boolean literals. Return ${flipped.suggestion} directly.`,
            fingerprintInput: `${info.relativePath}::${line}::useless-if-return`,
          })
        }
      })
    }
  },
})

function asBooleanLiteralKind(node: ts.Node): 'true' | 'false' | undefined {
  if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true'
  if (node.kind === ts.SyntaxKind.FalseKeyword) return 'false'
  return undefined
}

function readBooleanLiteralPair(
  a: ts.Node,
  b: ts.Node
): { positivePolarity: boolean; suggestion: string } | undefined {
  const left = asBooleanLiteralKind(a)
  const right = asBooleanLiteralKind(b)
  if (!left || !right) return undefined
  if (left === right) return undefined
  return left === 'true'
    ? { positivePolarity: true, suggestion: 'the condition' }
    : { positivePolarity: false, suggestion: 'the negation of the condition' }
}

function singleReturnExpression(stmt: ts.Statement): ts.Expression | undefined {
  if (ts.isReturnStatement(stmt)) return stmt.expression
  if (ts.isBlock(stmt) && stmt.statements.length === 1) {
    const inner = stmt.statements[0]
    if (!inner) return undefined
    return singleReturnExpression(inner)
  }
  return undefined
}

function readIfReturnsBooleanPair(node: ts.IfStatement): { suggestion: string } | undefined {
  const thenExpression = singleReturnExpression(node.thenStatement)
  if (!thenExpression) return undefined
  const thenKind = asBooleanLiteralKind(thenExpression)
  if (!thenKind) return undefined

  let elseExpression: ts.Expression | undefined
  if (node.elseStatement) {
    elseExpression = singleReturnExpression(node.elseStatement)
  } else {
    const parentBlock = node.parent
    if (
      !parentBlock ||
      (!ts.isBlock(parentBlock) && !ts.isSourceFile(parentBlock))
    ) {
      return undefined
    }
    const statements = parentBlock.statements
    const idx = statements.indexOf(node)
    if (idx === -1) return undefined
    // 守卫链豁免：如果这个 `if` 前后还有另一个返回 boolean literal 的 `if`，
    // 那这是 `guard return` 模式，整体可读性优于折叠为 `return !cond`，不报告。
    if (isPartOfBooleanGuardChain(statements, idx)) return undefined
    const next = statements[idx + 1]
    if (!next) return undefined
    elseExpression = singleReturnExpression(next)
  }
  if (!elseExpression) return undefined
  const elseKind = asBooleanLiteralKind(elseExpression)
  if (!elseKind || elseKind === thenKind) return undefined
  return { suggestion: thenKind === 'true' ? 'the condition' : 'the negation of the condition' }
}

/**
 * 判断 statements[index] 是否处于一段 boolean guard 链中。
 *
 * 形如：
 *   if (a) return false
 *   if (b) return false
 *   if (c) return false   // ← 处于链中
 *   return true
 * 这种"多步守卫 + 末尾兜底"的写法可读性比 `return !a && !b && !c` 高很多，不强求折叠。
 */
function isPartOfBooleanGuardChain(statements: readonly ts.Statement[], index: number): boolean {
  const sibling = (offset: number): ts.Statement | undefined => statements[index + offset]
  const isBooleanIf = (stmt: ts.Statement | undefined): boolean => {
    if (!stmt || !ts.isIfStatement(stmt)) return false
    const expression = singleReturnExpression(stmt.thenStatement)
    return !!expression && asBooleanLiteralKind(expression) !== undefined
  }
  return isBooleanIf(sibling(-1)) || isBooleanIf(sibling(1))
}

export { forbidUselessConditional }
