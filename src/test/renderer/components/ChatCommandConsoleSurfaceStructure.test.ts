/**
 * @test-meta
 * title: 聊天命令控制台浮层
 * summary: 渲染层 · 命令控制台：验证默认居中显示，并且头部不再展示命令计数徽标。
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

function sliceCssBlock(source: string, marker: string): string {
  const start = source.indexOf(marker)
  assert.notEqual(start, -1, `expected CSS block marker to exist: ${marker}`)

  const braceStart = source.indexOf('{', start)
  assert.notEqual(braceStart, -1, `expected CSS block to open: ${marker}`)

  let depth = 0
  for (let index = braceStart; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }

  assert.fail(`expected CSS block to close: ${marker}`)
}

test('command console panel defaults to the screen center', () => {
  const styles = readRendererFile('styles/features/chat/ChatCommandConsole.module.css')
  const panelBlock = sliceCssBlock(styles, '.panel')

  assert.match(panelBlock, /top:\s*50%\s*;/u)
  assert.match(panelBlock, /left:\s*50%\s*;/u)
  assert.match(panelBlock, /transform:\s*translate\(-50%,\s*-50%\)\s*;/u)
  assert.doesNotMatch(panelBlock, /right:\s*1\.5rem\s*;/u)
  assert.doesNotMatch(styles, /\.panel\s*\{[\s\S]*?right:/u)
})

test('command console header keeps only title and close action', () => {
  const source = readRendererFile('features/chat/surfaces/ChatCommandConsoleSurface.tsx')
  const styles = readRendererFile('styles/features/chat/ChatCommandConsole.module.css')
  const headerBlock = sliceCssBlock(styles, '.panelHeader')
  const headerActions = source.match(
    /<div className=\{styles\.panelHeaderActions\}>(?<body>[\s\S]*?)<\/div>/u
  )?.groups?.body

  assert.match(headerBlock, /px-3/u)
  assert.match(headerBlock, /py-2/u)
  assert.doesNotMatch(headerBlock, /px-4/u)
  assert.doesNotMatch(headerBlock, /py-3/u)
  assert.ok(headerActions)
  assert.doesNotMatch(headerActions, /entries\.length/u)
  assert.doesNotMatch(headerActions, /panelCount/u)
  assert.doesNotMatch(source, /className=\{styles\.panelCount\}/u)
})
