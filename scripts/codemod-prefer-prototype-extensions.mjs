#!/usr/bin/env node
/**
 * Codemod: 把 `.length === 0` / `.length > 0` / `!arr.length` 等空检查
 * 自动改写为 `.isEmpty` / `!isEmpty`；`.trim().length` 改写为 `.isBlank`。
 *
 * 安全策略：
 *   - 只改 arch-guard verify 真的报错的位置（先跑一次拿到精确的 file:line 集合）
 *   - 跳过任何含 `?.` 的可选链表达式（保留人工判断 absence semantics）
 *   - 跳过任何无法 1:1 等价替换的复杂情形
 *   - 每个文件一次性扫描所有命中点，按位置反向应用，避免偏移漂移
 *
 * 用法：
 *   node scripts/codemod-prefer-prototype-extensions.mjs           # 真改写
 *   node scripts/codemod-prefer-prototype-extensions.mjs --dry-run # 仅打印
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
      'node packages/arch-guard/bin/arch-guard.mjs run --no-baseline --only velaros/code-style/prefer-prototype-extensions',
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024 }
    ).toString()
  } catch (error) {
    output = error.stdout ? error.stdout.toString() : ''
    if (!output) throw error
  }
  const byFile = new Map()
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*\[error\]\s+(\S+):(\d+):/)
    if (!match) continue
    const filePath = match[1]
    const lineNumber = Number(match[2])
    if (!byFile.has(filePath)) byFile.set(filePath, new Set())
    byFile.get(filePath).add(lineNumber)
  }
  return byFile
}

function isLengthAccess(node) {
  return ts.isPropertyAccessExpression(node) && node.name.text === 'length'
}
function isZeroLiteral(node) {
  return ts.isNumericLiteral(node) && Number(node.text) === 0
}
function isOneLiteral(node) {
  return ts.isNumericLiteral(node) && Number(node.text) === 1
}
function isTrimCall(node) {
  return (
    ts.isCallExpression(node) &&
    node.arguments.length === 0 &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'trim'
  )
}
function isBooleanContextNode(node) {
  let current = node
  let parent = current.parent
  while (
    parent &&
    ts.isBinaryExpression(parent) &&
    (parent.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
  ) {
    current = parent
    parent = parent.parent
  }
  if (!parent) return false
  if (
    (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) &&
    parent.expression === current
  )
    return true
  if (ts.isConditionalExpression(parent) && parent.condition === current) return true
  if (ts.isForStatement(parent) && parent.condition === current) return true
  if (
    ts.isCallExpression(parent) &&
    ts.isIdentifier(parent.expression) &&
    parent.expression.text === 'Boolean' &&
    parent.arguments[0] === current
  )
    return true
  return false
}

/**
 * 把 length 访问的 receiver expression 序列化成文本。
 * 任一可选链情况都跳过（codemod 不动可选链——absent-as-false 语义要人工判断）：
 *   - `x?.length`            — length 访问本身就是 ?.（questionDotToken 在 lengthAccess 上）
 *   - `(x?.y).length`        — receiver 里有 ?.
 *   - `x?.y.trim().length`   — receiver 是 trim() 调用，再往里有 ?.
 * `.trim()` 调用 → 取它的 receiver，改用 .isBlank；否则用 .isEmpty。
 */
function readReceiver(lengthAccess, source) {
  if (lengthAccess.questionDotToken) return null
  const objectExpression = lengthAccess.expression
  const text = objectExpression.getText(source)
  if (text.includes('?.')) return null
  if (isTrimCall(objectExpression)) {
    const trimReceiver = objectExpression.expression.expression
    const trimText = trimReceiver.getText(source)
    if (trimText.includes('?.')) return null
    return { text: trimText, helper: 'isBlank' }
  }
  return { text, helper: 'isEmpty' }
}

function planReplacement(node, source) {
  if (ts.isBinaryExpression(node)) {
    const operatorKind = node.operatorToken.kind
    let lengthAccess
    let literal
    let literalSide
    if (isLengthAccess(node.left)) {
      lengthAccess = node.left
      literal = node.right
      literalSide = 'right'
    } else if (isLengthAccess(node.right)) {
      lengthAccess = node.right
      literal = node.left
      literalSide = 'left'
    } else {
      return null
    }
    const receiver = readReceiver(lengthAccess, source)
    if (!receiver) return null

    let isEmptySemantic = null
    if (isZeroLiteral(literal)) {
      if (operatorKind === ts.SyntaxKind.EqualsEqualsToken || operatorKind === ts.SyntaxKind.EqualsEqualsEqualsToken) {
        isEmptySemantic = true
      } else if (
        operatorKind === ts.SyntaxKind.ExclamationEqualsToken ||
        operatorKind === ts.SyntaxKind.ExclamationEqualsEqualsToken
      ) {
        isEmptySemantic = false
      } else if (operatorKind === ts.SyntaxKind.GreaterThanToken) {
        isEmptySemantic = literalSide === 'right' ? false : true
      } else if (operatorKind === ts.SyntaxKind.LessThanToken) {
        isEmptySemantic = literalSide === 'right' ? true : false
      } else if (operatorKind === ts.SyntaxKind.GreaterThanEqualsToken) {
        if (literalSide === 'right') return null
        isEmptySemantic = true
      } else if (operatorKind === ts.SyntaxKind.LessThanEqualsToken) {
        if (literalSide === 'right') isEmptySemantic = true
        else return null
      } else {
        return null
      }
    } else if (isOneLiteral(literal)) {
      if (operatorKind === ts.SyntaxKind.GreaterThanEqualsToken) {
        isEmptySemantic = literalSide === 'right' ? false : null
      } else if (operatorKind === ts.SyntaxKind.LessThanToken) {
        isEmptySemantic = literalSide === 'right' ? true : null
      } else {
        return null
      }
      if (isEmptySemantic === null) return null
    } else {
      return null
    }

    const replacement = isEmptySemantic
      ? `${receiver.text}.${receiver.helper}`
      : `!${receiver.text}.${receiver.helper}`
    return { start: node.getStart(source), end: node.getEnd(), replacement }
  }

  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.ExclamationToken &&
    isLengthAccess(node.operand)
  ) {
    const receiver = readReceiver(node.operand, source)
    if (!receiver) return null
    return {
      start: node.getStart(source),
      end: node.getEnd(),
      replacement: `${receiver.text}.${receiver.helper}`,
    }
  }

  if (isLengthAccess(node) && isBooleanContextNode(node)) {
    const receiver = readReceiver(node, source)
    if (!receiver) return null
    return {
      start: node.getStart(source),
      end: node.getEnd(),
      replacement: `!${receiver.text}.${receiver.helper}`,
    }
  }

  return null
}

function processFile(absolutePath, targetLines) {
  const source = readFileSync(absolutePath, 'utf-8')
  const sourceFile = ts.createSourceFile(absolutePath, source, ts.ScriptTarget.Latest, true)
  const edits = []
  const seenStarts = new Set()
  const visit = (node) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    if (targetLines.has(line + 1)) {
      const plan = planReplacement(node, sourceFile)
      if (plan && !seenStarts.has(plan.start)) {
        seenStarts.add(plan.start)
        edits.push(plan)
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
    console.log(`${DRY_RUN ? '[dry] ' : ''}${relativePath}: ${result.edits} edit(s), ${result.skipped} skipped (optional-chain/complex)`)
  } else if (result.skipped > 0) {
    totals.skipped += result.skipped
  }
}
console.log(`\n${DRY_RUN ? '[dry] ' : ''}done — ${totals.edits} replacements in ${totals.files} files, ${totals.skipped} sites skipped for manual review`)
