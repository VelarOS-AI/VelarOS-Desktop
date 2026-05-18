import { defineCheck } from '@velaros/arch-guard/core'

import { scanLines } from './_lineScanner'

const ExplicitNullableUnionPattern =
  /:\s*\w[\w<>\u005B\u005D,\s|]*?\|\s*(?:null|undefined)\b|:\s*(?:null|undefined)\s*\|\s*\w/

/**
 * 通用规则：契约类型禁止手写 `T | null` / `T | undefined`。
 *
 * options:
 *   - `include` / `exclude` / `roots` / `extensions`: 标准扫描过滤。
 *
 * 该规则是行级启发式，主要覆盖类型注解中明显的 nullish union 写法；
 * 真正彻底的检查应该走 AST + ts.TypeChecker（后续可扩展）。
 */
const forbidExplicitNullableUnions = defineCheck({
  id: 'code-style/forbid-explicit-nullable-unions',
  title: 'Forbid `T | null` / `T | undefined`',
  description: '类型契约不要手写 nullable union，统一使用项目约定的 LooseOptional 等类型别名。',
  verifies: ['扫描受覆盖文件中是否出现 `: ... | null` / `: ... | undefined` 类型注解。'],
  tags: ['code-style', 'types'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const section = report.section('Explicit nullable unions')
    for (const item of scanLines(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
      roots: context.options.roots as readonly string[] | undefined,
      extensions: context.options.extensions as readonly string[] | undefined,
    })) {
      if (!ExplicitNullableUnionPattern.test(item.text)) continue
      section.add({
        ruleId: 'nullable-union',
        message: `${item.relativeFile}:${item.line}: explicit \`| null\` / \`| undefined\` union. Use a nullable contract type alias instead.`,
        file: item.relativeFile,
        line: item.line,
        fingerprintInput: `${item.relativeFile}::${item.line}::nullable-union`,
      })
    }
  },
})

export { forbidExplicitNullableUnions }
