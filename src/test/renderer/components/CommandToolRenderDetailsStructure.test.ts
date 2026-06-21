/**
 * @test-meta
 * title: 命令工具详情
 * summary: 渲染层 · 命令工具详情：验证折叠标题被省略时，展开内容会重新显示完整命令。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('command details repeat the full command inside expanded content', () => {
  const details = readRendererFile(
    'components/debug/toolRenders/command/CommandToolRenderDetails.tsx'
  )
  const zh = readRendererFile('i18n/messages/zh-CN.ts')
  const en = readRendererFile('i18n/messages/en-US.ts')

  assert.match(details, /normalizeArgs/u)
  assert.match(details, /resolveDisplayCommand/u)
  assert.match(details, /result\?\.command/u)
  assert.match(details, /normalizeArgs\(block\.args\)\.command/u)
  assert.match(details, /commandTool\.sectionCommand/u)
  assert.match(details, /<pre className=\{styles\.code\}>\{displayCommand\}<\/pre>/u)
  assert.match(zh, /sectionCommand:\s*'命令'/u)
  assert.match(en, /sectionCommand:\s*'Command'/u)
})
