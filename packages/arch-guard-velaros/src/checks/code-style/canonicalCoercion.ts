import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'

import { collectCodeStyleFiles, FrontendSourceRoots, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

/**
 * 显式类型转换的"前后端一致风格"约定：
 *
 *  - 前端 / UI 代码：用符号形式 `!!value`、`+value`、`String(value)`
 *    （这里 String 是字面 to-string，本来就两边都行，规则集中在 Boolean/Number/`+`）
 *  - 后端 / runtime 代码：用函数形式 `Boolean(value)`、`Number(value)`
 *  - 永远不要 `new Boolean(...)` / `new Number(...)` / `new String(...)`（基本永远是 bug）
 *
 * 这条规则的价值在于：风格一致让 review 时一眼看出"这是显式 cast 还是 wrapper 实例化"，
 * 也让前端开发避免无意中 import 出 Wrapper 对象。
 */
const canonicalCoercion = defineCheck({
  id: 'velaros/code-style/canonical-coercion',
  title: 'Canonical type coercion style',
  description: '前端用 !!/+ 符号转换，后端用 Boolean()/Number() 函数转换；禁用 new Boolean/Number/String。',
  verifies: [
    '后端代码中 `+value` 数字转换 → 改用 Number(value)。',
    '前端代码中 Boolean(...) → 改用 !!value；Number(...) → 改用 +value。',
    '前端代码中把 Boolean 当 callback 传递 → 改成显式 v => !!v。',
    '前端代码中 new Boolean/Number/String → 永远不要。',
  ],
  tags: ['code-style', 'coercion'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Canonical type coercion')
    for (const info of collectCodeStyleFiles(context)) {
      const isFrontend = FrontendSourceRoots.some((root) => info.relativePath.startsWith(root))
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        const message = describeCoercionViolation(node, sourceFile, isFrontend)
        if (!message) return
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: message.ruleId,
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: ${message.text}`,
          fingerprintInput: `${info.relativePath}::${line}::${message.ruleId}`,
        })
      })
    }
  },
})

interface CoercionViolation {
  ruleId: string
  text: string
}

function describeCoercionViolation(
  node: ts.Node,
  sourceFile: ts.SourceFile,
  isFrontend: boolean
): CoercionViolation | undefined {
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.PlusToken && !isFrontend) {
    return {
      ruleId: 'backend-symbolic-number',
      text: `"${snippetOf(sourceFile, node)}" uses symbolic numeric coercion outside frontend/UI code. Use Number(value).`,
    }
  }

  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    if (isFrontend && node.expression.text === 'Boolean') {
      return {
        ruleId: 'frontend-Boolean-call',
        text: `"${snippetOf(sourceFile, node)}" uses Boolean(...) in frontend/UI code. Use !!value.`,
      }
    }
    if (isFrontend && node.expression.text === 'Number') {
      return {
        ruleId: 'frontend-Number-call',
        text: `"${snippetOf(sourceFile, node)}" uses Number(...) in frontend/UI code. Use +value.`,
      }
    }
  }

  if (isFrontend && ts.isIdentifier(node) && node.text === 'Boolean') {
    const parent = node.parent
    if (ts.isCallExpression(parent) && parent.expression === node) return undefined
    if (ts.isNewExpression(parent) && parent.expression === node) return undefined
    return {
      ruleId: 'frontend-Boolean-callback',
      text: `"${snippetOf(sourceFile, node)}" passes Boolean as a frontend/UI coercion helper. Use an explicit callback such as value => !!value.`,
    }
  }

  if (
    isFrontend &&
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ['Boolean', 'Number', 'String'].includes(node.expression.text)
  ) {
    return {
      ruleId: 'frontend-primitive-wrapper',
      text: `"${snippetOf(sourceFile, node)}" constructs a primitive wrapper in frontend/UI code. Use a primitive conversion function or a typed value.`,
    }
  }

  return undefined
}

export { canonicalCoercion }
