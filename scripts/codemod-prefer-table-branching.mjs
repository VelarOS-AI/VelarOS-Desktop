#!/usr/bin/env node
/**
 * Codemod: 把 `if (x === 'a') return A; if (x === 'b') return B; return C` 这类
 * "同一 discriminant 多分支" 的 if-chain 改写为 switch（或 2-outcome 全 return 时的 ternary）。
 *
 * 严格复用 prefer-table-branching 检查的 AST 判定条件——只在所有分支体都是 simple-exit
 * （return X / throw X，或包一层 block 但只含一条）时才动；任何含副作用、复杂控制流的
 * 链条跳过。
 *
 * 输出形态：
 *   - 2 outcomes 且全 return（无 throw）→ ternary
 *   - 其他（含 throw / 3+ outcomes）→ switch
 *
 * 用法：
 *   node scripts/codemod-prefer-table-branching.mjs --dry-run
 *   node scripts/codemod-prefer-table-branching.mjs
 */
import { execSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import ts from 'typescript'

const ROOT = resolve(import.meta.dirname, '..')
const DRY_RUN = process.argv.includes('--dry-run')

function listViolations() {
  let output = ''
  try {
    output = execSync(
      'bun --conditions=source packages/arch-guard/src/bin.ts run --no-baseline --only velaros/code-style/prefer-table-branching',
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }
    ).toString()
  } catch (error) {
    output = error.stdout ? error.stdout.toString() : ''
    if (!output) throw error
  }
  const byFile = new Map()
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*\[(?:error|warning|info)\]\s+(\S+):(\d+):/)
    if (!match) continue
    const filePath = match[1]
    const lineNumber = Number(match[2])
    if (!byFile.has(filePath)) byFile.set(filePath, new Set())
    byFile.get(filePath).add(lineNumber)
  }
  return byFile
}

function unwrap(node) {
  let current = node
  while (ts.isParenthesizedExpression(current)) current = current.expression
  return current
}

function isLiteralCase(node) {
  const expression = unwrap(node)
  if (ts.isStringLiteralLike(expression) || ts.isNumericLiteral(expression)) return true
  return (
    expression.kind === ts.SyntaxKind.TrueKeyword ||
    expression.kind === ts.SyntaxKind.FalseKeyword ||
    expression.kind === ts.SyntaxKind.NullKeyword
  )
}

function readEqualityComparison(sourceFile, expression) {
  const expr = unwrap(expression)
  if (!ts.isBinaryExpression(expr)) return null
  const kind = expr.operatorToken.kind
  // 只接受 `===`。`==` 在 switch case 里行为不同（switch 走严格相等，会丢掉 `null` ↔ `undefined`
  // 的双向匹配语义），从而悄悄改语义；保守跳过。
  if (kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) {
    return null
  }
  if (isLiteralCase(expr.left) && !isLiteralCase(expr.right)) {
    return {
      caseText: expr.left.getText(sourceFile),
      discriminantText: expr.right.getText(sourceFile),
    }
  }
  if (isLiteralCase(expr.right) && !isLiteralCase(expr.left)) {
    return {
      caseText: expr.right.getText(sourceFile),
      discriminantText: expr.left.getText(sourceFile),
    }
  }
  return null
}

/**
 * 把分支体序列化成 switch case 内部的 statement 文本（含末尾 `return`/`throw`/打断 case 的语义）。
 * 返回 { text, isThrow }；text 已是单条 statement（不含外层 block 大括号）。
 */
function readSimpleExit(sourceFile, statement) {
  if (!statement) return null
  if (ts.isReturnStatement(statement)) {
    const expression = statement.expression
    return {
      kind: 'return',
      expressionText: expression ? expression.getText(sourceFile) : null,
    }
  }
  if (ts.isThrowStatement(statement)) {
    return { kind: 'throw', expressionText: statement.expression.getText(sourceFile) }
  }
  if (ts.isBlock(statement) && statement.statements.length === 1) {
    return readSimpleExit(sourceFile, statement.statements[0])
  }
  return null
}

function exitStatementText(exit) {
  if (exit.kind === 'return') {
    return exit.expressionText === null ? 'return' : `return ${exit.expressionText}`
  }
  return `throw ${exit.expressionText}`
}

function isElseIfStatement(node) {
  return ts.isIfStatement(node.parent) && node.parent.elseStatement === node
}

/**
 * 收集 else-if 链：返回 cases + 可选 defaultExit + 整个 ifStatement 的 (start,end)。
 */
function collectElseIfChain(sourceFile, ifStatement) {
  const cases = []
  let discriminantText = null
  let defaultExit = null
  let current = ifStatement
  while (current) {
    const cmp = readEqualityComparison(sourceFile, current.expression)
    if (!cmp) return null
    if (discriminantText && discriminantText !== cmp.discriminantText) return null
    const thenExit = readSimpleExit(sourceFile, current.thenStatement)
    if (!thenExit) return null
    discriminantText = cmp.discriminantText
    cases.push({ caseText: cmp.caseText, exit: thenExit })
    const next = current.elseStatement
    if (!next) break
    if (ts.isIfStatement(next)) {
      current = next
      continue
    }
    const elseExit = readSimpleExit(sourceFile, next)
    if (!elseExit) return null
    defaultExit = elseExit
    break
  }
  return {
    discriminantText,
    cases,
    defaultExit,
    start: ifStatement.getStart(sourceFile),
    end: ifStatement.getEnd(),
    isElseIf: true,
  }
}

/**
 * 收集 block 内顺序 if 链 + 紧随其后的 default-exit。
 */
function collectSequentialChainAt(sourceFile, statements, startIndex) {
  const first = statements[startIndex]
  if (!first || !ts.isIfStatement(first) || first.elseStatement) return null
  const firstCmp = readEqualityComparison(sourceFile, first.expression)
  if (!firstCmp) return null
  const firstExit = readSimpleExit(sourceFile, first.thenStatement)
  if (!firstExit) return null
  const cases = [{ caseText: firstCmp.caseText, exit: firstExit }]
  let i = startIndex + 1
  while (i < statements.length) {
    const stmt = statements[i]
    if (!stmt || !ts.isIfStatement(stmt) || stmt.elseStatement) break
    const cmp = readEqualityComparison(sourceFile, stmt.expression)
    if (!cmp || cmp.discriminantText !== firstCmp.discriminantText) break
    const exit = readSimpleExit(sourceFile, stmt.thenStatement)
    if (!exit) break
    cases.push({ caseText: cmp.caseText, exit })
    i += 1
  }
  let defaultExit = null
  let lastNode = statements[i - 1]
  if (i < statements.length) {
    const candidateExit = readSimpleExit(sourceFile, statements[i])
    if (candidateExit) {
      defaultExit = candidateExit
      lastNode = statements[i]
    }
  }
  return {
    discriminantText: firstCmp.discriminantText,
    cases,
    defaultExit,
    start: first.getStart(sourceFile),
    end: lastNode.getEnd(),
    isElseIf: false,
  }
}

function indentOf(source, startOffset) {
  let lineStart = startOffset
  while (lineStart > 0 && source[lineStart - 1] !== '\n') lineStart -= 1
  let column = 0
  while (lineStart + column < source.length && (source[lineStart + column] === ' ' || source[lineStart + column] === '\t')) {
    column += 1
  }
  return source.slice(lineStart, lineStart + column)
}

/**
 * 生成 ternary 表达式（仅当 2 cases 全 return 且有 default-return 时使用）。
 * 返回 `return discriminant === 'a' ? A : B` 或 null（无法 ternary）。
 */
function renderTernary(chain) {
  if (chain.cases.length !== 1 || !chain.defaultExit) return null
  if (chain.cases[0].exit.kind !== 'return') return null
  if (chain.defaultExit.kind !== 'return') return null
  const caseExpression = chain.cases[0].exit.expressionText
  const defaultExpression = chain.defaultExit.expressionText
  if (caseExpression === null || defaultExpression === null) return null
  return `return ${chain.discriminantText} === ${chain.cases[0].caseText} ? ${caseExpression} : ${defaultExpression}`
}

function renderSwitch(chain, indent) {
  const inner = `${indent}  `
  const body = `${indent}  `
  const parts = []
  for (const { caseText, exit } of chain.cases) {
    parts.push(`${inner}case ${caseText}: {\n${body}  ${exitStatementText(exit)}\n${inner}}`)
  }
  if (chain.defaultExit) {
    parts.push(`${inner}default: {\n${body}  ${exitStatementText(chain.defaultExit)}\n${inner}}`)
  }
  return `switch (${chain.discriminantText}) {\n${parts.join('\n')}\n${indent}}`
}

function processFile(absolutePath, targetLines) {
  const source = readFileSync(absolutePath, 'utf-8')
  const sourceFile = ts.createSourceFile(absolutePath, source, ts.ScriptTarget.Latest, true)
  const edits = []
  const consumed = new Set()
  const tryEmit = (chain) => {
    if (!chain) return
    if (consumed.has(chain.start)) return
    const { line } = sourceFile.getLineAndCharacterOfPosition(chain.start)
    if (!targetLines.has(line + 1)) return
    consumed.add(chain.start)
    const indent = indentOf(source, chain.start)
    let replacement = null
    if (chain.cases.length === 1 && chain.defaultExit) {
      replacement = renderTernary(chain)
    }
    if (replacement === null) replacement = renderSwitch(chain, indent)
    edits.push({ start: chain.start, end: chain.end, replacement })
  }
  const visit = (node) => {
    if (ts.isIfStatement(node) && !isElseIfStatement(node)) {
      tryEmit(collectElseIfChain(sourceFile, node))
    }
    if (
      ts.isBlock(node) ||
      ts.isSourceFile(node) ||
      ts.isCaseClause(node) ||
      ts.isDefaultClause(node)
    ) {
      const statements = node.statements
      for (let i = 0; i < statements.length; i += 1) {
        tryEmit(collectSequentialChainAt(sourceFile, statements, i))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  if (edits.length === 0) return { edits: 0, skipped: targetLines.size }
  edits.sort((a, b) => b.start - a.start)
  let out = source
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end)
  }
  if (!DRY_RUN) writeFileSync(absolutePath, out, 'utf-8')
  return { edits: edits.length, skipped: Math.max(0, targetLines.size - edits.length) }
}

const byFile = listViolations()
const totals = { files: 0, edits: 0, skipped: 0 }
for (const [relativePath, lineSet] of [...byFile.entries()].sort()) {
  const absolutePath = resolve(ROOT, relativePath)
  const result = processFile(absolutePath, lineSet)
  if (result.edits > 0) {
    totals.files += 1
    totals.edits += result.edits
    console.log(`${DRY_RUN ? '[dry] ' : ''}${relativePath}: ${result.edits} edit(s)${result.skipped > 0 ? `, ${result.skipped} skipped` : ''}`)
  } else if (result.skipped > 0) {
    totals.skipped += result.skipped
  }
}
console.log(`\n${DRY_RUN ? '[dry] ' : ''}done — ${totals.edits} chains transformed across ${totals.files} files, ${totals.skipped} sites skipped`)
