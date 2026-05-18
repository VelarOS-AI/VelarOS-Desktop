import { defineCheck } from '@velaros/arch-guard/core'
import { extractImports } from '@velaros/arch-guard/utils'

import { collectSourceFilesForCheck, isStringRecord, readOption, rel } from '../_helpers'

/**
 * 通用规则：要求通过 barrel/统一入口导入，禁止深路径直引。
 *
 * options:
 *   - `entries`: { 深路径 specifier → 推荐的 barrel specifier } 映射。
 *   - `include` / `exclude`: 限定扫描文件 glob。
 *
 * 命中时建议将深路径替换为对应 barrel。
 */
const requireBarrelImports = defineCheck({
  id: 'imports/require-barrel-imports',
  title: 'Require Barrel Imports',
  description: '统一某些深层 import 必须通过 barrel 入口引入。',
  verifies: [
    'options.entries 中列出的深路径 specifier 不得出现在源码中。',
    '命中时给出对应 barrel 替换建议。',
  ],
  tags: ['imports'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const entries = readOption(context, 'entries', {}, isStringRecord)
    if (Object.keys(entries).length === 0) return

    const files = collectSourceFilesForCheck(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
    })

    const section = report.section('Barrel import enforcement')

    for (const file of files) {
      const source = context.cache.readSource(file)
      const imports = extractImports(source)
      for (const specifier of imports) {
        const barrel = entries[specifier]
        if (!barrel) continue
        section.add({
          ruleId: 'deep-import',
          message: `${rel(context, file)} imports deep "${specifier}". Use barrel "${barrel}" instead.`,
          file: rel(context, file),
          suggestion: `import from "${barrel}"`,
          fingerprintInput: `${rel(context, file)}::${specifier}`,
        })
      }
    }
  },
})

export { requireBarrelImports }
