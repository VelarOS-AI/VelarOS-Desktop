/**
 * @test-meta
 * title: 应用侧栏布局样式
 * summary: 渲染层 · 应用外壳：验证侧栏宽度由统一 token 驱动，窄屏时侧栏覆盖主内容而不占布局空间。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(TestDir, '../../../..')
const DesignTokensPath = resolve(
  RootDir,
  'packages/ui/src/styles/tokens/design-tokens.css'
)
const AppShellStylesPath = resolve(RootDir, 'packages/ui/src/styles/components/product.css')
const SidebarStylesPath = resolve(
  RootDir,
  'src/renderer/src/styles/components/shell/Sidebar.module.css'
)

function readCss(path: string, seen = new Set<string>()): string {
  if (seen.has(path)) return ''
  seen.add(path)

  const source = readFileSync(path, 'utf8')
  const imported = [...source.matchAll(/@import\s+['"](?<path>[^'"]+)['"]\s*;/gu)]
    .map((match) => match.groups?.path)
    .filter((item): item is string => !!item)
    .map((importPath) => readCss(resolve(dirname(path), importPath), seen))
    .join('\n')

  return `${source}\n${imported}`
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

test('expanded app sidebar width is a shared shell token', () => {
  const tokens = readCss(DesignTokensPath)
  const appShellStyles = readCss(AppShellStylesPath)
  const sidebarStyles = readCss(SidebarStylesPath)

  assert.match(tokens, /--shell-sidebar-expanded-width\s*:\s*288px\s*;/u)
  assert.match(tokens, /--shell-sidebar-collapsed-width\s*:\s*78px\s*;/u)
  assert.match(appShellStyles, /margin-left\s*:\s*var\(--shell-sidebar-expanded-width\)/u)
  assert.match(sidebarStyles, /width\s*:\s*var\(--shell-sidebar-expanded-width\)/u)
})

test('app sidebar colors stay close to the light Codex sidebar treatment', () => {
  const tokens = readCss(DesignTokensPath)

  assert.match(tokens, /--shell-sidebar-bg\s*:\s*rgba\(255,\s*255,\s*255,\s*0\.28\)\s*;/u)
  assert.match(tokens, /--shell-sidebar-border\s*:\s*rgba\(15,\s*15,\s*15,\s*0\.028\)\s*;/u)
  assert.match(tokens, /--shell-sidebar-hover-bg\s*:\s*rgba\(15,\s*15,\s*15,\s*0\.042\)\s*;/u)
  assert.match(tokens, /--shell-sidebar-active-bg\s*:\s*rgba\(15,\s*15,\s*15,\s*0\.042\)\s*;/u)
  assert.match(tokens, /--shell-sidebar-backdrop-filter\s*:\s*blur\(26px\)\s*saturate\(1\.12\)\s*;/u)
})

test('active sidebar session row uses shared active background token', () => {
  const sidebarStyles = readCss(SidebarStylesPath)
  const sessionItemActiveBlock = sliceCssBlock(sidebarStyles, '.sessionItemActive')

  assert.match(sessionItemActiveBlock, /background:\s*var\(--shell-sidebar-active-bg\)/u)
})

test('narrow app shell overlays the sidebar instead of reserving layout space', () => {
  const appShellStyles = readCss(AppShellStylesPath)
  const narrowShellRules = sliceCssBlock(appShellStyles, '@media (max-width: 900px)')

  assert.match(appShellStyles, /@media\s*\(max-width:\s*900px\)/u)
  assert.match(
    narrowShellRules,
    /\.velar-app-shell-main\.velar-app-shell-expanded[\s\S]*margin-left\s*:\s*0/u
  )
  assert.doesNotMatch(
    narrowShellRules,
    /\.velar-app-shell-main\s*\{[\s\S]*margin-left\s*:\s*0/u,
    'collapsed sidebar should still reserve its rail width on narrow screens'
  )
})
