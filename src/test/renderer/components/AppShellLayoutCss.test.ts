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
  'packages/ui-foundation/src/styles/design-tokens.css'
)
const AppShellStylesPath = resolve(RootDir, 'packages/ui-velar/src/styles/velar-components.css')
const SidebarStylesPath = resolve(
  RootDir,
  'src/renderer/src/styles/components/shell/Sidebar.module.css'
)

function readCss(path: string): string {
  return readFileSync(path, 'utf8')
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

test('narrow app shell overlays the sidebar instead of reserving layout space', () => {
  const appShellStyles = readCss(AppShellStylesPath)
  const mediaStart = appShellStyles.indexOf('@media (max-width: 900px)')
  const mediaEnd = appShellStyles.indexOf(
    '.velar-app-shell:not(.velar-app-shell-root-embedded) .velar-app-shell-main',
    mediaStart + 1
  )
  const narrowShellRules = appShellStyles.slice(mediaStart, mediaEnd)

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
