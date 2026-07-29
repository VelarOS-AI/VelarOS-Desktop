import { existsSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { collectFiles } from '@velaros-ai/arch-guard/plugin'
import { toRelativePosix } from '@velaros-ai/arch-guard/plugin'

/**
 * 通用规则：模块文档索引必须包含所有模块文档。
 *
 * options:
 *   - `indexFile`: 索引文件相对路径（如 `docs/modules/readme.md`）。
 *   - `moduleDir`: 模块文档所在目录（如 `docs/modules`）。
 *   - `extensions`: 模块文档后缀，默认 `[".md"]`。
 */
const moduleDocsIndex = defineCheck({
  id: 'docs/module-docs-index',
  title: 'Module Docs Index',
  description: '模块文档索引文件必须列出每一个模块文档。',
  verifies: [
    'indexFile 必须存在。',
    'moduleDir 中除 indexFile 外的每个文档都必须出现在 indexFile 中（以 ./fileName 形式）。',
  ],
  tags: ['docs'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const indexFileOption = context.options.indexFile
    const moduleDirOption = context.options.moduleDir
    if (typeof indexFileOption !== 'string' || typeof moduleDirOption !== 'string') return

    const indexPath = resolve(context.rootDir, indexFileOption)
    const moduleDir = resolve(context.rootDir, moduleDirOption)
    if (!existsSync(indexPath) || !existsSync(moduleDir)) return

    const extensions = new Set(
      (context.options.extensions as readonly string[] | undefined) ?? ['.md']
    )
    const section = report.section('Module docs index')
    const indexSource = readFileSync(indexPath, 'utf-8')

    const moduleFiles = collectFiles(moduleDir, extensions)
      .filter((file) => file !== indexPath)
      .map((file) => basename(file))

    for (const fileName of moduleFiles) {
      if (!indexSource.includes(`./${fileName}`)) {
        const indexRelative = toRelativePosix(context.rootDir, indexPath)
        section.add({
          ruleId: 'missing-index-link',
          message: `${indexRelative} does not link to ${fileName}.`,
          file: indexRelative,
          fingerprintInput: `${indexRelative}::missing::${fileName}`,
        })
      }
    }
  },
})

export { moduleDocsIndex }
