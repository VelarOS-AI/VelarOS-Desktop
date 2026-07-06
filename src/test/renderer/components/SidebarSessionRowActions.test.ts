/**
 * @test-meta
 * title: 侧边栏会话行直接操作按钮
 * summary: 渲染层 · 侧边栏：验证会话行不再通过三点菜单承载编辑/删除，而是复用目录行的悬浮显现按钮模式。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { isSidebarSessionRenameAllowed } from '../../../renderer/src/components/shell/sidebar/sidebarSessionList.shared'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

function readCssRuleBody(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = source.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `Missing CSS rule for ${selector}`)
  return match.groups.body
}

test('sidebar session row renders direct hover actions instead of a three-dot menu', () => {
  const source = readRendererFile('components/shell/sidebar/SidebarSessionRow.tsx')

  assert.doesNotMatch(source, /DotsThreeIcon/u)
  assert.doesNotMatch(source, /sidebar\.more/u)
  assert.doesNotMatch(source, /SidebarSessionMenuRootAttribute/u)
  assert.doesNotMatch(source, /openMenuItemId/u)
  assert.doesNotMatch(source, /onToggleMenu/u)
  assert.doesNotMatch(source, /sessionMenuRoot/u)
  assert.doesNotMatch(source, /sessionMenuItem/u)
  assert.match(source, /const canRenameSession = isSidebarSessionRenameAllowed\(session\)/u)
  assert.match(
    source,
    /\{canRenameSession \? \([\s\S]{0,260}<IconButton[\s\S]{0,260}label=\{t\('sidebar\.rename'\)\}[\s\S]{0,260}className=\{styles\.sessionAction\}[\s\S]{0,520}actions\.onBeginRename/u
  )
  assert.match(
    source,
    /<IconButton[\s\S]{0,260}label=\{t\('sidebar\.delete'\)\}[\s\S]{0,300}className=\{cx\('sessionAction', 'sessionActionDanger'\)\}[\s\S]{0,520}worktree\.beginDeleteFlow/u
  )
})

test('sidebar session rename is only allowed for system workspaces', () => {
  assert.equal(isSidebarSessionRenameAllowed({ workspaceSpace: WorkspaceSpaceKind.System }), true)
  assert.equal(isSidebarSessionRenameAllowed({ workspaceSpace: WorkspaceSpaceKind.Project }), false)
  assert.equal(isSidebarSessionRenameAllowed({ workspaceSpace: WorkspaceSpaceKind.Browser }), false)
})

test('sidebar session row action strip uses the same collapsed hover reveal pattern as folders', () => {
  const styles = readRendererFile('styles/components/shell/Sidebar.module.css')
  const sessionActionsRule = readCssRuleBody(styles, '.sessionActions')

  assert.match(sessionActionsRule, /width:\s*0;/u)
  assert.match(sessionActionsRule, /overflow:\s*hidden;/u)
  assert.match(sessionActionsRule, /opacity:\s*0;/u)
  assert.match(sessionActionsRule, /width\s+0\.14s\s+ease/u)
  assert.match(
    styles,
    /\.sessionItem:hover \.sessionActions,[\s\S]{0,180}width:\s*calc\(var\(--shell-sidebar-action-size\) \* 2 \+ 2px\);/u
  )
  assert.match(
    styles,
    /\.sessionItem:hover \.sessionActions\[data-can-rename='true'\],[\s\S]{0,240}width:\s*calc\(var\(--shell-sidebar-action-size\) \* 3 \+ 4px\)/u
  )
  assert.match(styles, /\.sessionActionDanger/u)
  assert.doesNotMatch(styles, /\.sessionMenuRoot/u)
  assert.doesNotMatch(styles, /\.sessionMenuItem/u)
})

test('sidebar member rows expose a pin action for ordering inside the folder', () => {
  const shared = readRendererFile('components/shell/sidebar/sidebarSessionList.shared.ts')
  const row = readRendererFile('components/shell/sidebar/SidebarSessionRow.tsx')

  assert.match(shared, /onSetSessionPinned: \(memberSessionId: string, pinned: boolean\) => void/u)
  assert.match(row, /PushPinSimpleIcon/u)
  assert.match(row, /PushPinSimpleSlashIcon/u)
  assert.match(
    row,
    /label=\{session\.isMemberPinned \? t\('sidebar\.unpinWorkspace'\) : t\('sidebar\.pinWorkspace'\)\}/u
  )
  assert.match(
    row,
    /actions\.onSetSessionPinned\(session\.memberSessionId, !session\.isMemberPinned\)/u
  )
})

test('sidebar member rows wire drag moves through the folder member move action', () => {
  const sidebar = readRendererFile('components/shell/Sidebar.tsx')
  const shared = readRendererFile('components/shell/sidebar/sidebarSessionList.shared.ts')
  const list = readRendererFile('components/shell/sidebar/SidebarSessionList.tsx')
  const row = readRendererFile('components/shell/sidebar/SidebarSessionRow.tsx')
  const styles = readRendererFile('styles/components/shell/Sidebar.module.css')

  assert.match(shared, /onMoveSession: \(request: SidebarFolderMemberMoveRequest\) => void/u)
  assert.match(sidebar, /onMoveSession: chatSessionList\.moveSidebarFolderMember/u)
  assert.match(row, /draggable=\{!isEditing && !isDeletingThisSession\}/u)
  assert.match(row, /onDragStart=\{\(event\) => control\.memberDrag\.onBeginSessionDrag\(event, session\)\}/u)
  assert.match(row, /onDragOver=\{\(event\) => control\.memberDrag\.onUpdateSessionDragTarget\(event, session\)\}/u)
  assert.match(row, /onDrop=\{\(event\) => control\.memberDrag\.onFinishSessionDrop\(event, session\)\}/u)
  assert.match(list, /SidebarMemberDragDataType/u)
  assert.match(list, /memberDragState/u)
  assert.match(list, /actions\.onMoveSession\(\{\s*memberSessionId: draggingMemberSessionId,/u)
  assert.match(list, /targetFolderId,/u)
  assert.match(list, /targetMemberSessionId/u)
  assert.match(styles, /\.sessionItem\[data-drop-placement='before'\]::before/u)
  assert.match(styles, /\.sessionFolderGroup\[data-member-drop-placement='inside'\]/u)
})

test('sidebar folder and session delete actions share the same red danger style', () => {
  const list = readRendererFile('components/shell/sidebar/SidebarSessionList.tsx')
  const row = readRendererFile('components/shell/sidebar/SidebarSessionRow.tsx')

  assert.match(
    row,
    /label=\{t\('sidebar\.delete'\)\}[\s\S]{0,360}className=\{cx\('sessionAction', 'sessionActionDanger'\)\}/u
  )
  assert.match(
    list,
    /label=\{t\('sidebar\.deleteFolder'\)\}[\s\S]{0,900}styles\.sessionActionDanger/u
  )
})
