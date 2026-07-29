import { defineCheck } from '@velaros-ai/arch-guard/plugin'

import { scanLines } from './_lineScanner'

const DoubleAsAnyPattern = /\bas\s+any\s+as\s+\w/

/**
 * 历史 opt-in 通用规则：禁止 any 跳板式双重断言。
 *
 * 该规则不再放进默认 generic code-style bundle。需要更强约束的宿主可显式启用；
 * VelarOS 本身允许动态边界直接使用 any，不再强迫通过 unknown 做双重断言。
 *
 * options:
 *   - `include` / `exclude` / `roots` / `extensions`: 标准扫描过滤。
 */
const forbidDoubleAsAny = defineCheck({
  id: 'code-style/forbid-double-as-any',
  title: 'Forbid double "as any" assertions',
  description:
    '历史 opt-in 规则：禁止 double-as-any；默认 bundle 不启用，动态边界可直接用 any。',
  verifies: ['扫描受覆盖文件中是否出现 any 跳板式双重断言。'],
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
        message: `${item.relativeFile}:${item.line}: double "as any" assertion reported by legacy opt-in rule. Keep it only at true dynamic boundaries, or replace it with a typed helper.`,
        file: item.relativeFile,
        line: item.line,
        fingerprintInput: `${item.relativeFile}::${item.line}::double-as-any`,
      })
    }
  },
})

export { forbidDoubleAsAny }
