import { resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/engineering/guard/plugin'
import { collectFiles } from '@velaros-ai/engineering/guard/plugin'
import { toRelativePosix } from '@velaros-ai/engineering/guard/plugin'

/**
 * 通用规则：Markdown 文件路径必须全小写。
 *
 * 避免大小写敏感文件系统差异（macOS vs Linux）。
 *
 * options:
 *   - `docsDirs`: 默认 `["docs"]`。
 *   - `allowedFiles`: 白名单（README.md 等）的相对路径列表。
 */
const markdownPathLowercase = defineCheck({
  id: 'docs/markdown-path-lowercase',
  title: 'Markdown Path Lowercase',
  description: 'Markdown 文件路径全部小写，避免跨平台大小写差异。',
  verifies: [
    'docsDirs 下的所有 .md 文件路径每段都必须是小写。',
    'allowedFiles 中的相对路径例外。',
  ],
  tags: ['docs'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const docsDirs = (context.options.docsDirs as readonly string[] | undefined) ?? ['docs']
    const extensions = new Set(
      (context.options.markdownExtensions as readonly string[] | undefined) ?? ['.md']
    )
    const allowedFiles = new Set(
      (context.options.allowedFiles as readonly string[] | undefined) ?? []
    )
    const section = report.section('Docs filenames')

    for (const dir of docsDirs) {
      for (const file of collectFiles(resolve(context.rootDir, dir), extensions)) {
        const relative = toRelativePosix(context.rootDir, file)
        if (allowedFiles.has(relative)) continue
        const segments = relative.split('/')
        if (segments.some((segment) => segment !== segment.toLowerCase())) {
          section.add({
            ruleId: 'uppercase-path',
            message: `${relative}: docs paths must be lowercase.`,
            file: relative,
            fingerprintInput: `${relative}::uppercase`,
          })
        }
      }
    }
  },
})

export { markdownPathLowercase }
