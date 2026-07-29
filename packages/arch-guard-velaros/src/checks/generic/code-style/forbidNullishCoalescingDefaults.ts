import { defineCheck } from '@velaros-ai/arch-guard/plugin'

import { scanLines } from './_lineScanner'

const NullishToUndefinedPattern = /\?\?\s*undefined\b/
const NullishToNullPattern = /\?\?\s*null\b/

/**
 * 通用规则：禁止 `value ?? undefined` 和 `value ?? null` 这类内联缺省归一化。
 *
 * options:
 *   - `include` / `exclude` / `roots` / `extensions`: 标准扫描过滤。
 */
const forbidNullishCoalescingDefaults = defineCheck({
  id: 'code-style/forbid-nullish-coalescing-defaults',
  title: 'Forbid `?? undefined` / `?? null` defaults',
  description: '禁止使用 `?? undefined` / `?? null` 这类内联缺省归一化，缺席语义直接由 contract 表达。',
  verifies: [
    '扫描受覆盖文件中是否出现 `?? undefined` 或 `?? null` 写法。',
  ],
  tags: ['code-style'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Nullish coalescing defaults')
    for (const item of scanLines(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
      roots: context.options.roots as readonly string[] | undefined,
      extensions: context.options.extensions as readonly string[] | undefined,
    })) {
      if (NullishToUndefinedPattern.test(item.text)) {
        section.add({
          ruleId: 'coalesce-undefined',
          message: `${item.relativeFile}:${item.line}: \`?? undefined\` is forbidden. Omit the field or use conditional spread instead.`,
          file: item.relativeFile,
          line: item.line,
          fingerprintInput: `${item.relativeFile}::${item.line}::?? undefined`,
        })
      }
      if (NullishToNullPattern.test(item.text)) {
        section.add({
          ruleId: 'coalesce-null',
          message: `${item.relativeFile}:${item.line}: \`?? null\` is forbidden. Express absence at the boundary instead.`,
          file: item.relativeFile,
          line: item.line,
          fingerprintInput: `${item.relativeFile}::${item.line}::?? null`,
        })
      }
    }
  },
})

export { forbidNullishCoalescingDefaults }
