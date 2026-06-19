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

function readRuntimeSource(): string {
  const root = process.cwd()
  return readFileSync(
    resolve(root, 'packages/browser-runtime/src/ElectronBrowserRuntime.ts'),
    'utf8'
  )
}

function slicePublicAsyncMethod(source: string, methodName: string): string {
  const marker = `  public async ${methodName}(`
  const start = source.indexOf(marker)
  assert.notEqual(start, -1, `Expected ${methodName} to exist in ElectronBrowserRuntime.`)
  const nextMethod = source.indexOf('\n  /**', start + marker.length)
  assert.notEqual(nextMethod, -1, `Expected ${methodName} to have a bounded method slice.`)
  return source.slice(start, nextMethod)
}

test('ElectronBrowserRuntime does not grow new external session branch points', () => {
  const source = readRuntimeSource()
  const branchPointCount = source.match(/\bgetExternalPageSession\(/g)?.length ?? 0

  assert.equal(
    branchPointCount <= 38,
    true,
    `Expected at most 38 external session branch points, found ${branchPointCount}. Add driver polymorphism instead of another getExternalPageSession branch.`
  )
})

test('ElectronBrowserRuntime routes viewport and zoom through page driver polymorphism', () => {
  const source = readRuntimeSource()

  for (const methodName of ['setViewport', 'setPageZoom']) {
    const methodSource = slicePublicAsyncMethod(source, methodName)
    assert.doesNotMatch(methodSource, /\bgetExternalPageSession\(/)
    assert.match(methodSource, /\bgetLivePageDriverSessionUnlocked\(/)
  }
})
