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
const SidebarSessionListPath = resolve(
  RootDir,
  'src/renderer/src/components/shell/sidebar/SidebarSessionList.tsx'
)
const SidebarSessionWorkspaceIconPath = resolve(
  RootDir,
  'src/renderer/src/components/shell/sidebar/SidebarSessionWorkspaceIcon.tsx'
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

test('sidebar folder controls collapse until the folder row is hovered or focused', () => {
  const source = readFileSync(SidebarSessionListPath, 'utf8')
  const sidebarStyles = readCss(SidebarStylesPath)
  const controlsBlock = sliceCssBlock(sidebarStyles, '.sessionFolderControls')
  const hoverBlock = sliceCssBlock(sidebarStyles, '.sessionFolderHeader:hover .sessionFolderControls')
  const addControlBlock = sliceCssBlock(sidebarStyles, '.folderAddControl')
  const addControlHoverBlock = sliceCssBlock(
    sidebarStyles,
    '.sessionFolderHeader:hover .folderAddControl'
  )

  assert.match(source, /className=\{styles\.sessionFolderControls\}/u)
  assert.match(controlsBlock, /width:\s*0\s*;/u)
  assert.match(controlsBlock, /overflow:\s*hidden\s*;/u)
  assert.match(controlsBlock, /opacity:\s*0\s*;/u)
  assert.match(controlsBlock, /pointer-events:\s*none\s*;/u)
  assert.match(hoverBlock, /width:\s*calc\(var\(--shell-sidebar-action-size\)\s*\*\s*2\s*\+\s*2px\)/u)
  assert.match(hoverBlock, /opacity:\s*1\s*;/u)
  assert.match(hoverBlock, /pointer-events:\s*auto\s*;/u)
  assert.doesNotMatch(
    sidebarStyles,
    /(^|\n)\.sessionFolderControls:focus-within/u,
    'mouse-click focus should not leave folder actions permanently expanded'
  )
  assert.match(addControlBlock, /width:\s*0\s*;/u)
  assert.match(addControlBlock, /overflow:\s*hidden\s*;/u)
  assert.match(addControlHoverBlock, /width:\s*var\(--shell-sidebar-action-size\)/u)
})

test('pinned sidebar folder rows tint only the folder glyph', () => {
  const source = readFileSync(SidebarSessionListPath, 'utf8')
  const workspaceIconSource = readFileSync(SidebarSessionWorkspaceIconPath, 'utf8')
  const sidebarStyles = readCss(SidebarStylesPath)
  const folderGlyphBlock = sliceCssBlock(
    sidebarStyles,
    '.sessionFolderMain .sessionFolderGlyphIcon.sessionFolderGlyphIcon'
  )
  const workspaceIconBlock = sliceCssBlock(sidebarStyles, '.sessionWorkspaceIcon')
  const pinnedGlyphBlock = sliceCssBlock(
    sidebarStyles,
    ".sessionFolderHeader[data-pinned='true'] .sessionFolderGlyphIcon"
  )

  assert.match(source, /data-pinned=\{optionalWhen\(group\.isPinned,\s*'true'\)\}/u)
  assert.match(folderGlyphBlock, /width:\s*16px/u)
  assert.match(folderGlyphBlock, /height:\s*16px/u)
  assert.match(workspaceIconBlock, /width:\s*11px/u)
  assert.match(workspaceIconBlock, /height:\s*14px/u)
  // 图标收敛到 WorkspaceSpaceIcon 单一来源，sidebar 侧只传 size。
  assert.match(workspaceIconSource, /<WorkspaceSpaceIcon space=\{space\} size=\{11\} weight="bold" \/>/u)
  assert.match(pinnedGlyphBlock, /color:\s*var\(--status-amber\)/u)
  assert.doesNotMatch(
    sidebarStyles,
    /\.sessionFolderHeader\[data-pinned='true'\]\s*\{[^}]*background:/u
  )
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
