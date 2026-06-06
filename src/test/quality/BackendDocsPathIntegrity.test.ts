/**
 * @test-meta
 * title: 后端模块文档路径完整性
 * summary: 质量元测试：后端/模型模块文档中的仓库内代码路径必须指向当前真实文件或目录。
 * area: quality
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const BackendModuleDocs = [
  'src/main/README.md',
  'docs/modules/readme.md',
  'docs/modules/services.md',
  'docs/modules/domain-execution.md',
  'docs/modules/agent-runtime.md',
  'docs/modules/model-runtime.md',
]

function extractInlineCodeReferences(markdown: string): string[] {
  return [...markdown.matchAll(/`([^`\n]+)`/gu)]
    .map((match) => match[1]?.trim() ?? '')
    .filter((value) => /^(src|packages|docs)\//u.test(value))
}

function resolveReferencePath(reference: string): string {
  const wildcardIndex = reference.search(/[*{]/u)
  const normalized = wildcardIndex >= 0 ? reference.slice(0, wildcardIndex) : reference

  return normalized.replace(/[、,，].*$/u, '').replace(/\/$/u, '')
}

test('backend module docs only reference existing repository paths', () => {
  const missingReferences = BackendModuleDocs.flatMap((docPath) => {
    const markdown = readFileSync(resolve(RootDir, docPath), 'utf8')

    return extractInlineCodeReferences(markdown)
      .map((reference) => ({
        reference,
        resolvedPath: resolveReferencePath(reference),
      }))
      .filter(({ resolvedPath }) => !existsSync(resolve(RootDir, resolvedPath)))
      .map(({ reference }) => `${docPath}:${reference}`)
  })

  assert.deepEqual(missingReferences, [])
})
