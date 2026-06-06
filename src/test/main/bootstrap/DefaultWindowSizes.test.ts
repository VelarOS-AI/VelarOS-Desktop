/**
 * @test-meta
 * title: 主窗口默认尺寸
 * summary: 主进程 · 启动：验证主窗口最小宽度不小于应用侧栏宽度。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(TestDir, '../../../..')
const WindowManagerPath = resolve(RootDir, 'src/main/bootstrap/WindowManager.ts')
const DesignTokensPath = resolve(RootDir, 'packages/ui/src/styles/tokens/design-tokens.css')

function readSource(path: string): string {
  return readFileSync(path, 'utf8')
}

function readCssWithImports(path: string, seen = new Set<string>()): string {
  if (seen.has(path)) return ''
  seen.add(path)

  const source = readSource(path)
  const imported = [...source.matchAll(/@import\s+['"](?<path>[^'"]+)['"]\s*;/gu)]
    .map((match) => match.groups?.path)
    .filter((item): item is string => !!item)
    .map((importPath) => readCssWithImports(resolve(dirname(path), importPath), seen))
    .join('\n')

  return `${source}\n${imported}`
}

test('main window starts from default size and only constrains the minimum width', () => {
  const windowManager = readSource(WindowManagerPath)
  const designTokens = readCssWithImports(DesignTokensPath)
  const sidebarWidthMatch = designTokens.match(
    /--shell-sidebar-expanded-width\s*:\s*(?<width>\d+)px\s*;/u
  )

  assert.ok(sidebarWidthMatch?.groups?.width, 'expected sidebar width token to exist')
  assert.match(
    windowManager,
    /DEFAULT_VELAROS_WINDOW_SIZE\s*=\s*\{\s*width:\s*1280,\s*height:\s*820\s*\}/u
  )
  assert.match(
    windowManager,
    new RegExp(
      `DEFAULT_MAIN_WINDOW_MIN_SIZE\\s*=\\s*\\{\\s*minWidth:\\s*${sidebarWidthMatch.groups.width}\\b`,
      'u'
    )
  )
  assert.doesNotMatch(
    windowManager,
    /DEFAULT_MAIN_WINDOW_MIN_SIZE\s*=\s*\{[^}]*\b(?:width|height)\s*:/u
  )
  assert.match(
    windowManager,
    /\.\.\.(?:this\.)?DEFAULT_VELAROS_WINDOW_SIZE[\s\S]*\.\.\.(?:this\.)?DEFAULT_MAIN_WINDOW_MIN_SIZE/u
  )
})
