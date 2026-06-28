/**
 * @test-meta
 * title: Sidebar folder grouping
 * summary: 渲染层 · 侧边栏：folder 一行可折叠，工作区成员嵌套其下，按 memberSessionIds 排序。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  createFolder,
  createSession,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'
import { toSidebarFolderGroups } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'

test('toSidebarFolderGroups nests each workspace member under its folder', () => {
  const folder = createFolder({ id: 'folder-a', kind: 'chat' })
  const systemMember = createSession({
    id: 'm-system',
    folderId: 'folder-a',
    space: WorkspaceSpaceKind.System,
  })
  const projectMember = createSession({
    id: 'm-project',
    folderId: 'folder-a',
    space: WorkspaceSpaceKind.Project,
    projectRef: '/repo',
  })
  const seededFolder = {
    ...folder,
    memberSessionIds: ['m-system', 'm-project'],
    activeMemberSessionId: 'm-project',
  }

  const groups = toSidebarFolderGroups([systemMember, projectMember], [seededFolder])

  assert.equal(groups.length, 1)
  const group = groups[0]
  assert.equal(group.folderId, 'folder-a')
  // 一个 folder 行，成员按 memberSessionIds 顺序嵌套
  assert.deepEqual(
    group.members.map((member) => member.workspaceContextId),
    ['m-system', 'm-project']
  )
  // 成员行的分组维度 id = folderId（同 folder 共享）
  assert.ok(group.members.every((member) => member.id === 'folder-a'))
  // 活跃成员 itemId 指向 activeMemberSessionId
  assert.equal(
    group.activeMemberItemId,
    group.members.find((member) => member.workspaceContextId === 'm-project')?.itemId
  )
})

test('toSidebarFolderGroups orders folders by recency of their members and skips empty folders', () => {
  const folderOld = {
    ...createFolder({ id: 'folder-old', kind: 'chat' }),
    memberSessionIds: ['old-system'],
    activeMemberSessionId: 'old-system',
  }
  const folderNew = {
    ...createFolder({ id: 'folder-new', kind: 'chat' }),
    memberSessionIds: ['new-system'],
    activeMemberSessionId: 'new-system',
  }
  const emptyFolder = {
    ...createFolder({ id: 'folder-empty', kind: 'chat' }),
    memberSessionIds: [],
    activeMemberSessionId: '',
  }
  const oldMember = createSession({ id: 'old-system', folderId: 'folder-old' })
  const newMember = createSession({ id: 'new-system', folderId: 'folder-new' })

  // sessions 已按近用排序（新在前）→ folder 顺序跟随首次出现
  const groups = toSidebarFolderGroups(
    [newMember, oldMember],
    [folderOld, folderNew, emptyFolder]
  )

  assert.deepEqual(
    groups.map((group) => group.folderId),
    ['folder-new', 'folder-old']
  )
})
