import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/engineering/guard/plugin'
import { collectFiles } from '@velaros-ai/engineering/guard/plugin'
import { isAbsoluteLikePath, toRelativePosix } from '@velaros-ai/engineering/guard/plugin'

/** Fenced examples describe syntax; only prose links address repository files. */
function withoutFencedExamples(source: string): string {
  let fence: { character: string; length: number } | undefined
  return source.split(/\r?\n/u).map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(line)
    if (fence) {
      if (marker && marker[1]![0] === fence.character && marker[1]!.length >= fence.length && !marker[2]!.trim()) fence = undefined
      return ''
    }
    if (marker) {
      fence = { character: marker[1]![0]!, length: marker[1]!.length }
      return ''
    }
    return line
  }).join('\n')
}

/**
 * 通用规则：Markdown 内部链接必须可解析到真实文件。
 *
 * options:
 *   - `docsDirs`: 待扫描的文档目录列表，默认 `["docs"]`。
 *   - `markdownExtensions`: 文件后缀，默认 `[".md"]`。
 *   - `excludedPathPrefixes`: 不参与现行链接契约的仓库相对路径前缀。
 *   - `allowedMissingTargets`: 历史冻结文档中允许保留的旧拓扑链接，格式为 `文档::原始目标`。
 */
const markdownLinkIntegrity = defineCheck({
  id: 'docs/markdown-link-integrity',
  title: 'Markdown Link Integrity',
  description: 'Markdown 内部链接必须能从当前文件解析到真实存在的目标。',
  verifies: [
    '不允许使用机器本地绝对路径（C:\\... / /Users/...）。',
    '相对路径必须能从当前文件解析到存在的文件。',
    '忽略 http/https/mailto 等外链。',
  ],
  tags: ['docs'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const docsDirs = (context.options.docsDirs as readonly string[] | undefined) ?? ['docs']
    const extensions = new Set(
      (context.options.markdownExtensions as readonly string[] | undefined) ?? ['.md']
    )
    const allowedMissingTargets = new Set(
      (context.options.allowedMissingTargets as readonly string[] | undefined) ?? []
    )
    const excludedPathPrefixes =
      (context.options.excludedPathPrefixes as readonly string[] | undefined) ?? []
    const section = report.section('Docs links')

    for (const dir of docsDirs) {
      const absoluteDir = resolve(context.rootDir, dir)
      for (const file of collectFiles(absoluteDir, extensions)) {
        const relFile = toRelativePosix(context.rootDir, file)
        if (excludedPathPrefixes.some((prefix) => relFile.startsWith(prefix))) continue
        const source = withoutFencedExamples(readFileSync(file, 'utf-8'))
        for (const match of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
          const rawTarget = match[1]!.trim()
          const targetPath = rawTarget.split('#')[0]!
          if (
            targetPath.length === 0 ||
            targetPath.startsWith('http://') ||
            targetPath.startsWith('https://') ||
            targetPath.startsWith('mailto:')
          ) {
            continue
          }
          if (allowedMissingTargets.has(`${relFile}::${rawTarget}`)) continue
          if (isAbsoluteLikePath(targetPath)) {
            section.add({
              ruleId: 'absolute-path',
              message: `${relFile} -> ${rawTarget}: use a repository-relative link, not a machine-local absolute path.`,
              file: relFile,
              fingerprintInput: `${relFile}::abs::${rawTarget}`,
            })
            continue
          }
          const resolved = resolve(dirname(file), targetPath)
          if (!existsSync(resolved)) {
            section.add({
              ruleId: 'broken-link',
              message: `${relFile} -> ${rawTarget}: target does not exist.`,
              file: relFile,
              fingerprintInput: `${relFile}::miss::${rawTarget}`,
            })
          }
        }
      }
    }
  },
})

export { markdownLinkIntegrity }
