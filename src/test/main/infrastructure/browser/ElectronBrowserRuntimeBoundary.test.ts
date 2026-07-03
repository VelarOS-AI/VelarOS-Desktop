/**
 * @test-meta
 * title: ElectronBrowserRuntime 结构边界
 * summary: 主进程 · 基础设施浏览器：限制 external/webview 分叉扩散与上帝类回涨。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

function readSource(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), 'utf8')
}

function readRuntimeSource(): string {
  return readSource('packages/browser-runtime/src/ElectronBrowserRuntime.ts')
}

function slicePublicAsyncMethod(source: string, methodName: string): string {
  const marker = `  public async ${methodName}(`
  const start = source.indexOf(marker)
  assert.notEqual(start, -1, `Expected ${methodName} to exist in source.`)
  const candidates = ['\n  /**', '\n  public ', '\n  private ']
    .map((boundary) => source.indexOf(boundary, start + marker.length))
    .filter((index) => index !== -1)
  assert.notEqual(candidates.length, 0, `Expected ${methodName} to have a bounded method slice.`)
  return source.slice(start, Math.min(...candidates))
}

test('ElectronBrowserRuntime does not grow new external session branch points', () => {
  const source = readRuntimeSource()
  const branchPointCount = source.match(/\bgetExternalPageSession\(/g)?.length ?? 0

  assert.equal(
    branchPointCount <= 15,
    true,
    `Expected at most 15 external session branch points, found ${branchPointCount}. Add driver polymorphism instead of another getExternalPageSession branch.`
  )
})

test('ElectronBrowserRuntime stays an orchestration shell instead of regrowing into a god class', () => {
  const source = readRuntimeSource()
  const lineCount = source.split('\n').length

  // 拆解基线（截图/交互/页面数据/性能域迁出后）。新浏览器能力应落到领域 engine，
  // runtime 只加薄壳；确需增长时在对应 PR 里显式上调并说明原因。
  assert.equal(
    lineCount <= 1_950,
    true,
    `Expected ElectronBrowserRuntime to stay <= 1950 lines, found ${lineCount}. Put new browser capabilities into a domain engine instead.`
  )
})

test('BrowserInteractionEngine routes viewport and zoom through page driver polymorphism', () => {
  const source = readSource('packages/browser-runtime/src/BrowserInteractionEngine.ts')

  for (const methodName of ['setViewport', 'setPageZoom']) {
    const methodSource = slicePublicAsyncMethod(source, methodName)
    assert.doesNotMatch(methodSource, /\bgetExternalPageSession\(/)
    assert.match(methodSource, /\bgetLivePageDriverSessionUnlocked\(/)
  }
})
