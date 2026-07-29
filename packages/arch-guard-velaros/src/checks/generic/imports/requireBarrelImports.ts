import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { extractImports, replaceModuleSpecifierLiterals } from '@velaros-ai/arch-guard/plugin'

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
      const relPath = rel(context, file)
      const source = context.cache.readSource(file)
      const imports = extractImports(source)
      for (const specifier of imports) {
        const barrel = entries[specifier]
        if (!barrel) continue
        const fixStartOffset = lastQuotedSpecifierOffset(source, specifier)
        section.add({
          ruleId: 'deep-import',
          message: `${relPath} imports deep "${specifier}". Use barrel "${barrel}" instead.`,
          file: relPath,
          suggestion: `import from "${barrel}"`,
          fingerprintInput: `${relPath}::${specifier}`,
          fixStartOffset,
          applyFix: (fixCtx) => {
            const text = fixCtx.readTextFile(relPath)
            const next = replaceModuleSpecifierLiterals(text, specifier, barrel)
            if (next !== text) fixCtx.writeTextFile(relPath, next)
          },
        })
      }
    }
  },
})

export { requireBarrelImports }

function lastQuotedSpecifierOffset(source: string, specifier: string): number {
  const a = source.lastIndexOf(`'${specifier}'`)
  const b = source.lastIndexOf(`"${specifier}"`)
  return Math.max(a, b)
}
