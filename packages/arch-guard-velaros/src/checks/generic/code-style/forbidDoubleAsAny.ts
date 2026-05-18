import { defineCheck } from '@velaros/arch-guard/core'

import { scanLines } from './_lineScanner'

const DoubleAsAnyPattern = /\bas\s+any\s+as\s+\w/

/**
 * 通用规则：禁止 `x as any as T` 双重断言。
 *
 * options:
 *   - `include` / `exclude` / `roots` / `extensions`: 标准扫描过滤。
 */
const forbidDoubleAsAny = defineCheck({
  id: 'code-style/forbid-double-as-any',
  title: 'Forbid double "as any" assertions',
  description: '禁止 x as any as T 这类绕过类型系统的双重断言，动态边界改用 unknown 收窄。',
  verifies: ['扫描受覆盖文件中是否出现 `as any as` 双重断言模式。'],
  tags: ['code-style', 'types'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Double as-any assertions')
    for (const item of scanLines(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
      roots: context.options.roots as readonly string[] | undefined,
      extensions: context.options.extensions as readonly string[] | undefined,
    })) {
      if (!DoubleAsAnyPattern.test(item.text)) continue
      section.add({
        ruleId: 'double-as-any',
        message: `${item.relativeFile}:${item.line}: double "as any" assertion. Narrow to unknown at the boundary instead.`,
        file: item.relativeFile,
        line: item.line,
        fingerprintInput: `${item.relativeFile}::${item.line}::double-as-any`,
      })
    }
  },
})

export { forbidDoubleAsAny }
