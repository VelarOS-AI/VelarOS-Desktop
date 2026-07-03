/**
 * @test-meta
 * title: Renderer CSS reference paths
 * summary: 渲染层 · 样式：所有相对 Tailwind @reference 都必须解析到真实文件。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererStylesDir = resolve(TestDir, '../../../renderer/src/styles')

function listCssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = resolve(dir, entry.name)

    if (entry.isDirectory()) return listCssFiles(entryPath)
    if (entry.isFile() && entry.name.endsWith('.css')) return [entryPath]

    return []
  })
}

test('renderer CSS files use resolvable relative Tailwind reference paths', () => {
  const failures: string[] = []

  for (const filePath of listCssFiles(RendererStylesDir)) {
    const source = readFileSync(filePath, 'utf8')
    for (const match of source.matchAll(/@reference\s+["'](?<path>[^"']+)["']/gu)) {
      const referencePath = match.groups?.path
      if (!referencePath?.startsWith('.')) continue

      const resolvedPath = resolve(dirname(filePath), referencePath)
      if (!existsSync(resolvedPath)) {
        failures.push(`${filePath}: ${referencePath}`)
      }
    }
  }

  assert.deepEqual(failures, [])
})
