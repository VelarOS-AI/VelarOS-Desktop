import { existsSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

import { defineCheck } from '@velaros/arch-guard/plugin'
import { collectFiles } from '@velaros/arch-guard/plugin'
import { isAbsoluteLikePath, toRelativePosix } from '@velaros/arch-guard/plugin'

// kernel 簇十包已拆至 sibling 仓 velaros-kernel（2026-07-24 K2）。存量文档里指向
// packages/<kernel>/… 的相对链接改判为「在 sibling 仓同路径存在即通过」——链接不失明
// （目标真被删仍会红），全量文档改写为跨仓引用留待 docs 专项批。
const KernelSiblingPackageDirs = new Set([
  'agent-runtime',
  'cli',
  'computer-runtime',
  'computer-tools',
  'core',
  'kernel-protocol',
  'model-runtime',
  'office-tools',
  'system-tools',
  'workspace',
])

function resolveKernelSiblingFallback(rootDir: string, resolved: string): string | null {
  const rel = relative(rootDir, resolved).split('\\').join('/')
  const match = rel.match(/^packages\/([^/]+)(\/.*)?$/)
  if (!match || !KernelSiblingPackageDirs.has(match[1]!)) return null
  return resolve(rootDir, '../velaros-kernel/packages', match[1]!, `.${match[2] ?? ''}`)
}

/**
 * 通用规则：Markdown 内部链接必须可解析到真实文件。
 *
 * options:
 *   - `docsDirs`: 待扫描的文档目录列表，默认 `["docs"]`。
 *   - `markdownExtensions`: 文件后缀，默认 `[".md"]`。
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
    const section = report.section('Docs links')

    for (const dir of docsDirs) {
      const absoluteDir = resolve(context.rootDir, dir)
      for (const file of collectFiles(absoluteDir, extensions)) {
        const source = readFileSync(file, 'utf-8')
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
          const relFile = toRelativePosix(context.rootDir, file)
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
          const kernelSiblingTarget = existsSync(resolved)
            ? null
            : resolveKernelSiblingFallback(context.rootDir, resolved)
          if (kernelSiblingTarget && existsSync(kernelSiblingTarget)) continue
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
