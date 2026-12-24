import ts from 'typescript'

import {
  collectCodeStyleFiles,
  getCachedSourceFile,
  lineOf,
  snippetOf,
  walk,
} from '@velaros-ai/engineering/guard/checks/code-style'
import { type CheckReportSection, defineCheck } from '@velaros-ai/engineering/guard'

/** BCP 47-ish locale tag（用于排除 localeCompare 等 API 的地区码，而非界面文案）。 */
const LocaleTagTextPattern = /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/i

/**
 * 禁止 `isZh ? '中文' : 'English'` 这种在组件内双语硬编码。
 * 应使用 `useI18n().t(...)` 与消息表，由 locale 驱动。
 */
const forbidIsZhLocaleCopyTernary = defineCheck({
  id: 'velaros/code-style/forbid-iszh-locale-copy-ternary',
  title: 'Forbid isZh ? copy ternary',
  description: '禁止 `isZh ? … : …` 形式的界面文案双语三元组；请使用 i18n `t()` 与字典键。',
  verifies: [
    '在 .tsx 中扫描条件为标识符 `isZh` 的三元表达式；当两侧均为字符串字面量（或纯模板串）时报告。',
    '两侧均为地区标签（如 zh-CN / en-US）时豁免，供 localeCompare 等合法用法。',
  ],
  tags: ['code-style', 'react', 'i18n'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('isZh copy ternary')
    for (const info of collectCodeStyleFiles(context, { frontendOnly: true })) {
      if (!info.relativePath.endsWith('.tsx')) continue
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) =>
        reportIsZhTernaryIfNeeded(section, info.relativePath, sourceFile, node)
      )
    }
  },
})

function reportIsZhTernaryIfNeeded(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node
): void {
  if (!ts.isConditionalExpression(node)) return
  if (!ts.isIdentifier(node.condition) || node.condition.escapedText !== 'isZh') return
  const whenTrue = unwrapExpression(node.whenTrue)
  const whenFalse = unwrapExpression(node.whenFalse)
  if (!isPlainStringLike(whenTrue) || !isPlainStringLike(whenFalse)) return
  const a = stringBody(whenTrue)
  const b = stringBody(whenFalse)
  if (!a || !b) return
  if (isLocaleTagText(a) && isLocaleTagText(b)) return
  const line = lineOf(sourceFile, node)
  section.add({
    ruleId: 'iszh-locale-copy-ternary',
    file: relativePath,
    line,
    message: `${relativePath}:${line}: 禁止 isZh 三元文案（${snippetOf(sourceFile, node)}）；请用 useI18n().t('…') 与 zh-CN/en-US 消息表。`,
    fingerprintInput: `${relativePath}::${line}::iszh-locale-copy-ternary`,
    suggestion:
      "将两侧文案迁入 i18n messages；组件内只保留 t('componentLibrary…') 或相应命名空间键。",
  })
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current: ts.Expression = expression
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression
  }
  return current
}

function isPlainStringLike(expression: ts.Expression): boolean {
  return ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)
}

function stringBody(expression: ts.Expression): string | undefined {
  if (ts.isStringLiteral(expression)) return expression.text
  if (ts.isNoSubstitutionTemplateLiteral(expression)) return expression.text
  return undefined
}

function isLocaleTagText(value: string): boolean {
  return value.length <= 16 && LocaleTagTextPattern.test(value)
}

export { forbidIsZhLocaleCopyTernary }
