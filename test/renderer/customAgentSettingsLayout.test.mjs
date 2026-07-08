/**
 * @test-meta
 * title: Custom agent settings action layout
 * summary: Guards the Agents settings header actions and tabs-row actions.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const agentPanelPath = resolve(
  repoRoot,
  'src/renderer/src/components/settings/sections/CustomAgentSettingsPanel.tsx'
)
const agentPanelStylesPath = resolve(
  repoRoot,
  'src/renderer/src/styles/components/settings/CustomAgentSettingsPanel.module.css'
)
const emptyStylesPath = resolve(repoRoot, 'packages/ui/src/styles/components/primitives/empty.css')
const monolithStylesPath = resolve(repoRoot, 'packages/ui/src/styles/components/index.monolith.css')

function readAgentPanelSource() {
  return readFileSync(agentPanelPath, 'utf8')
}

function readAgentPanelStyles() {
  return readFileSync(agentPanelStylesPath, 'utf8')
}

function readEmptyStyles() {
  return readFileSync(emptyStylesPath, 'utf8')
}

function readMonolithStyles() {
  return readFileSync(monolithStylesPath, 'utf8')
}

function sliceBetween(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker)
  const end = source.indexOf(endMarker, start)

  assert.notEqual(start, -1, `Missing start marker: ${startMarker}`)
  assert.notEqual(end, -1, `Missing end marker: ${endMarker}`)
  assert.ok(end > start, `Invalid slice order for ${startMarker}`)

  return source.slice(start, end)
}

test('custom agent settings keeps only refresh next to title', () => {
  const source = readAgentPanelSource()
  const titleAddon = sliceBetween(source, 'titleAddon={', '\n    >\n      <Tabs')

  assert.match(titleAddon, /common\.refresh/u)
  assert.match(titleAddon, /ArrowClockwiseIcon/u)
  assert.doesNotMatch(titleAddon, /settings\.agentImportAction/u)
  assert.doesNotMatch(titleAddon, /settings\.agentCreateAction/u)
  assert.doesNotMatch(titleAddon, /UploadSimpleIcon/u)
  assert.doesNotMatch(titleAddon, /PlusIcon/u)
})

test('custom agent settings puts import and create icon actions on the tabs row', () => {
  const source = readAgentPanelSource()
  const tabsToolbar = sliceBetween(
    source,
    '<div className={styles.tabsToolbar}>',
    '<TabsContent value="installed"'
  )
  const importIndex = tabsToolbar.indexOf('settings.agentImportAction')
  const createIndex = tabsToolbar.indexOf('settings.agentCreateAction')

  assert.match(tabsToolbar, /<TabsList className=\{styles\.tabsList\}>/u)
  assert.ok(importIndex >= 0, 'Import action should render on the tabs row.')
  assert.ok(createIndex > importIndex, 'Create action should sit to the right of import.')
  assert.match(tabsToolbar, /onClick=\{model\.importFile\}/u)
  assert.match(tabsToolbar, /onClick=\{model\.openCreateEditor\}/u)
  assert.match(
    tabsToolbar,
    /<IconButton[\s\S]*label=\{t\('settings\.agentCreateAction'\)\}[\s\S]*onClick=\{model\.openCreateEditor\}[\s\S]*>\s*<PlusIcon size=\{17\} \/>[\s\S]*<\/IconButton>/u
  )
  assert.doesNotMatch(tabsToolbar, /<Button[\s\S]*onClick=\{model\.openCreateEditor\}/u)
})

test('custom agent editor textarea has no tinted background', () => {
  const styles = readAgentPanelStyles()

  assert.match(styles, /\.editorTextarea\s*\{[^}]*background:\s*transparent;/u)
  assert.match(styles, /\.editorTextarea:focus-visible\s*\{[^}]*background:\s*transparent;/u)
})

test('custom agent empty description uses a wider line length', () => {
  const styles = readAgentPanelStyles()

  assert.match(
    styles,
    /\.empty\s+:global\(\.velar-empty-description\)\s*\{[^}]*max-width:\s*min\(100%,\s*680px\);/su
  )
})

test('shared empty state title and description text use muted foreground', () => {
  const emptyStyles = readEmptyStyles()
  const monolithStyles = readMonolithStyles()

  assert.match(emptyStyles, /\.velar-empty-title\s*\{[^}]*color:\s*var\(--muted-foreground\);/su)
  assert.match(
    emptyStyles,
    /\.velar-empty-description\s*\{[^}]*color:\s*var\(--muted-foreground\);/su
  )
  assert.match(monolithStyles, /\.velar-empty-title\s*\{[^}]*color:\s*var\(--muted-foreground\);/su)
  assert.match(
    monolithStyles,
    /\.velar-empty-description\s*\{[^}]*color:\s*var\(--muted-foreground\);/su
  )
})
