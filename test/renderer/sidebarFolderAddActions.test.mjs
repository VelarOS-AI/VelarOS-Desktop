/**
 * @test-meta
 * title: Sidebar folder add actions are guarded
 * summary: Guards the folder add popover from losing its open hover affordance or double-click protection.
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
const sidebarActionsContractPath = resolve(
  repoRoot,
  'src/renderer/src/components/shell/sidebar/sidebarSessionList.shared.ts'
)
const sidebarStylesPath = resolve(
  repoRoot,
  'src/renderer/src/styles/components/shell/Sidebar.module.css'
)

test('sidebar folder add popover keeps a local pending lock', () => {
  const source = readFileSync(sidebarSessionListSourcePath, 'utf8')
  const contract = readFileSync(sidebarActionsContractPath, 'utf8')

  assert.match(
    source,
    /pendingFolderAddKeyRef\s*=\s*useRef<Nullable<string>>\(null\)/u,
    'Folder add actions should use a synchronous ref guard for rapid repeated clicks.'
  )
  assert.match(
    source,
    /if\s*\(\s*pendingFolderAddKeyRef\.current\s*\)\s*return/u,
    'Folder add actions should return early while another add operation is in flight.'
  )
  assert.match(
    source,
    /Promise\.resolve\(addResult\)[\s\S]+finally\(\(\) => clearPendingFolderAdd\(pendingKey\)\)/u,
    'Folder add actions should hold the lock until async workspace creation settles.'
  )
  assert.match(
    contract,
    /onAddWorkspaceToFolder:\s*\(folderId: string, space: WorkspaceSpaceKind\) => void \| Promise<void>/u,
    'The sidebar action contract should expose the async creation lifecycle to the UI guard.'
  )
})

test('sidebar folder add button keeps background while its popover is open', () => {
  const source = readFileSync(sidebarSessionListSourcePath, 'utf8')
  const styles = readFileSync(sidebarStylesPath, 'utf8')

  assert.match(
    source,
    /data-open=\{optionalWhen\(addMenu\?\.folderId === group\.folderId, 'true'\)\}/u,
    'The folder add control should mark the open folder so CSS can keep the hover background.'
  )
  assert.match(
    styles,
    /\.folderAddControl:is\(:hover, :focus-within, \[data-open='true'\]\) \.folderAddButton/u,
    'The folder add button should keep its background while hovered, focused, or open.'
  )
})

test('sidebar folder title row advertises clickability on hover', () => {
  const source = readFileSync(sidebarSessionListSourcePath, 'utf8')
  const styles = readFileSync(sidebarStylesPath, 'utf8')

  assert.match(
    source,
    /className=\{styles\.sessionFolderMain\}[\s\S]*?hoverBackground=\{false\}/u,
    'The folder icon/title button should disable the foundation ghost hover so sidebar CSS owns the background.'
  )
  assert.match(
    styles,
    /button\.sessionFolderMain\s*\{[\s\S]*?cursor:\s*pointer;/u,
    'The folder icon/title button should use the hand cursor because it toggles the folder.'
  )
  assert.match(
    styles,
    /\.sessionFolderLeadIconSlot\s*\{[\s\S]*?cursor:\s*pointer;/u,
    'The left icon slot should share the clickable affordance with the folder title.'
  )
  assert.match(
    styles,
    /\.sessionFolderHeader button\.sessionFolderMain:is\(:hover, :focus-visible\)\s*\{[\s\S]*?background:\s*var\(--shell-sidebar-hover-bg\);/u,
    'The folder icon/title button should keep its own integrated hover/focus background.'
  )
})

test('sidebar session row icon and title advertise clickability on hover', () => {
  const source = readFileSync(sidebarSessionListSourcePath, 'utf8')
  const rowSource = readFileSync(
    resolve(repoRoot, 'src/renderer/src/components/shell/sidebar/SidebarSessionRow.tsx'),
    'utf8'
  )
  const styles = readFileSync(sidebarStylesPath, 'utf8')

  assert.match(
    rowSource,
    /className=\{styles\.sessionMain\}[\s\S]*?hoverBackground=\{false\}/u,
    'The session icon/title button should disable the foundation ghost hover so sidebar CSS owns the background.'
  )
  assert.match(
    styles,
    /button\.sessionMain\s*\{[\s\S]*?cursor:\s*pointer;/u,
    'The session icon/title button should use the hand cursor because it selects the workspace.'
  )
  assert.match(
    styles,
    /\.sessionItem button\.sessionMain:is\(:hover, :focus-visible\)\s*\{[\s\S]*?background:\s*var\(--shell-sidebar-hover-bg\);/u,
    'The session icon/title button should keep its own integrated hover/focus background.'
  )
  assert.match(
    source,
    /className=\{styles\.sessionFolderMain\}/u,
    'Folder and session clickable title rows should stay in the same sidebar style contract.'
  )
})
