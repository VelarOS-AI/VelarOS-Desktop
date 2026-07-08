/**
 * @test-meta
 * title: Sidebar command/control arrow shortcuts stay unreserved
 * summary: Guards the sidebar session list from forcing global Cmd/Ctrl + Up/Down navigation.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const sidebarSessionListSourcePath = resolve(
  repoRoot,
  'src/renderer/src/components/shell/sidebar/SidebarSessionList.tsx'
)
const sidebarHeaderSourcePath = resolve(
  repoRoot,
  'src/renderer/src/components/shell/sidebar/SidebarHeader.tsx'
)
const sidebarNavigationSourcePath = resolve(
  repoRoot,
  'src/renderer/src/components/shell/sidebar/SidebarNavigation.tsx'
)
const sidebarSessionHeaderSourcePath = resolve(
  repoRoot,
  'src/renderer/src/components/shell/sidebar/SidebarSessionHeader.tsx'
)

test('sidebar session list does not reserve command or control arrow navigation', () => {
  const source = readFileSync(sidebarSessionListSourcePath, 'utf8')

  assert.equal(
    source.includes("window.addEventListener('keydown', handleWindowKeyDown"),
    false,
    'Sidebar should not capture global keyboard navigation shortcuts.'
  )
  assert.doesNotMatch(
    source,
    /event\.key !== 'ArrowDown'[\s\S]+event\.ctrlKey \|\| event\.metaKey/u,
    'Sidebar should not force Cmd/Ctrl + ArrowUp/ArrowDown navigation.'
  )
})

test('sidebar keyboard navigation can reach controls above the session list', () => {
  const headerSource = readFileSync(sidebarHeaderSourcePath, 'utf8')
  const navigationSource = readFileSync(sidebarNavigationSourcePath, 'utf8')
  const sessionHeaderSource = readFileSync(sidebarSessionHeaderSourcePath, 'utf8')

  assert.match(headerSource, /SidebarSessionKeyboardItemAttribute/u)
  assert.match(headerSource, /getSidebarSessionKeyboardItemId\(\s*'header'/u)
  assert.match(navigationSource, /SidebarSessionKeyboardItemAttribute/u)
  assert.match(navigationSource, /getSidebarSessionKeyboardItemId\(\s*'nav'/u)
  assert.match(sessionHeaderSource, /SidebarSessionKeyboardItemAttribute/u)
  assert.match(sessionHeaderSource, /getSidebarSessionKeyboardItemId\(\s*'session-action'/u)
})
