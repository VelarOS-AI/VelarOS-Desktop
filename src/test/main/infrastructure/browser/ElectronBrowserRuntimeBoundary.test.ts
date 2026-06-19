/**
 * @test-meta
 * title: ElectronBrowserRuntime 结构边界
 * summary: 主进程 · 基础设施浏览器：限制 external/webview 分叉继续扩散。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

test('ElectronBrowserRuntime does not grow new external session branch points', () => {
  const root = process.cwd()
  const source = readFileSync(
    resolve(root, 'packages/browser-runtime/src/ElectronBrowserRuntime.ts'),
    'utf8'
  )
  const branchPointCount = source.match(/\bgetExternalPageSession\(/g)?.length ?? 0

  assert.equal(
    branchPointCount <= 39,
    true,
    `Expected at most 39 external session branch points, found ${branchPointCount}. Add driver polymorphism instead of another getExternalPageSession branch.`
  )
})
