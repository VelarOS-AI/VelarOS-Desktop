import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

/**
 * 禁止 `value as any as T` 这种"用 any 当跳板"的双重断言。
 *
 * 强类型抗腐蚀的关键：要绕开类型系统，至少绕得审慎——通过 unknown 转一手，或定义一层 boundary type。
 * any 双断言会让任何错误都通过编译，掩盖真实问题。
 */
const forbidDoubleAsAny = defineCheck({
  id: 'velaros/code-style/forbid-double-as-any',
  title: 'Forbid double-as-any assertions',
  description: '禁止 "value as any as T"；要绕开类型系统请通过 unknown 或显式 boundary type。',
  verifies: ['识别 `<expr> as any as <T>` 形态并报告。'],
  tags: ['code-style', 'type-safety'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Unsafe any assertions')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!ts.isAsExpression(node)) return
        if (!ts.isAsExpression(node.expression)) return
        if (node.expression.type.kind !== ts.SyntaxKind.AnyKeyword) return
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: 'double-as-any',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" uses double-as-any. Cast through unknown or add a narrow boundary type.`,
          fingerprintInput: `${info.relativePath}::${line}::double-as-any`,
          suggestion: 'Use `as unknown as T`, or introduce a typed boundary helper.',
        })
      })
    }
  },
})

export { forbidDoubleAsAny }
