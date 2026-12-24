import { defineCheck } from '@velaros-ai/engineering/guard/plugin'
import { extractImports } from '@velaros-ai/engineering/guard/plugin'
import { collectSourceFilesForCheck, isStringRecord, readOption, rel } from '../_helpers'

/**
 * 通用规则：禁止特定 import specifier。
 *
 * options:
 *   - `entries`: { specifier → suggestion } 映射；suggestion 写明替代品。
 *   - `prefixes`: { prefix → suggestion } 映射；按 specifier 前缀匹配（如 `@radix-ui/`）。
 *   - `include` / `exclude`: 限定扫描文件 glob。
 *
 * 命中策略：先精确匹配 entries，再走 prefixes；匹配到的违规附带 suggestion 文案。
 */
const forbiddenImports = defineCheck({
  id: 'imports/forbidden-imports',
  title: 'Forbidden Imports',
  description: '禁止某些 npm specifier / 别名 specifier 被业务源码引用。',
  verifies: [
    'options.entries 中的精确 specifier 不得出现在被覆盖的源码中。',
    'options.prefixes 中的 specifier 前缀不得出现在被覆盖的源码中。',
    '命中时输出文件路径以及建议的替代写法。',
  ],
  tags: ['imports'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const entries = readOption(context, 'entries', {}, isStringRecord)
    const prefixes = readOption(context, 'prefixes', {}, isStringRecord)
    if (Object.keys(entries).length === 0 && Object.keys(prefixes).length === 0) return

    const files = collectSourceFilesForCheck(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
    })

    const section = report.section('Forbidden import specifiers')

    for (const file of files) {
      const source = context.cache.readSource(file)
      const imports = extractImports(source)
      for (const specifier of imports) {
        const exactSuggestion = entries[specifier]
        if (exactSuggestion) {
          section.add({
            ruleId: 'exact',
            message: `${rel(context, file)} imports forbidden specifier "${specifier}". ${exactSuggestion}`,
            file: rel(context, file),
            suggestion: exactSuggestion,
            fingerprintInput: `${rel(context, file)}::${specifier}`,
          })
          continue
        }
        const matchedPrefix = Object.keys(prefixes).find((prefix) => specifier.startsWith(prefix))
        if (matchedPrefix) {
          const suggestion = prefixes[matchedPrefix]
          section.add({
            ruleId: 'prefix',
            message: `${rel(context, file)} imports forbidden prefix "${specifier}" (matches "${matchedPrefix}"). ${suggestion}`,
            file: rel(context, file),
            suggestion,
            fingerprintInput: `${rel(context, file)}::${matchedPrefix}::${specifier}`,
          })
        }
      }
    }
  },
})

export { forbiddenImports }
