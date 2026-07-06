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
import type { ChatFolderRegistrySnapshot } from '@velaros/core/types'

import { toSidebarFolderGroups } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import {
  createFolder,
  createEmptyFolderInChatState,
  createSession,
  restoreFoldersFromRegistry,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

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
    group.members.map((member) => member.memberSessionId),
    ['m-system', 'm-project']
  )
  // 成员行的分组维度 id = folderId（同 folder 共享）
  assert.ok(group.members.every((member) => member.id === 'folder-a'))
  // 活跃成员 itemId 指向 activeMemberSessionId
  assert.equal(
    group.activeMemberItemId,
    group.members.find((member) => member.memberSessionId === 'm-project')?.itemId
  )
})

test('toSidebarFolderGroups orders pinned workspace members before other members inside the same folder', () => {
  const folder = {
    ...createFolder({ id: 'folder-a', kind: 'chat' }),
    memberSessionIds: ['m-system', 'm-project', 'm-browser'],
    activeMemberSessionId: 'm-browser',
  }
  const systemMember = createSession({
    id: 'm-system',
    folderId: 'folder-a',
    space: WorkspaceSpaceKind.System,
  })
  const projectMember = createSession({
    id: 'm-project',
    folderId: 'folder-a',
    space: WorkspaceSpaceKind.Project,
  })
  const browserMember = {
    ...createSession({
      id: 'm-browser',
      folderId: 'folder-a',
      space: WorkspaceSpaceKind.Browser,
    }),
    isMemberPinned: true,
  }

  const groups = toSidebarFolderGroups([systemMember, projectMember, browserMember], [folder])

  assert.deepEqual(
    groups[0]?.members.map((member) => member.memberSessionId),
    ['m-browser', 'm-system', 'm-project']
  )
  assert.equal(
    groups[0]?.activeMemberItemId,
    groups[0]?.members.find((member) => member.memberSessionId === 'm-browser')?.itemId
  )
})

test('toSidebarFolderGroups orders folders by createdAt descending and keeps empty folders', () => {
  const folderOld = {
    ...createFolder({ id: 'folder-old', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['old-system'],
    activeMemberSessionId: 'old-system',
  }
  const folderNew = {
    ...createFolder({ id: 'folder-new', kind: 'chat', createdAt: 2 }),
    memberSessionIds: ['new-system'],
    activeMemberSessionId: 'new-system',
  }
  const emptyFolder = {
    ...createFolder({ id: 'folder-empty', kind: 'chat', createdAt: 3 }),
    memberSessionIds: [],
    activeMemberSessionId: '',
  }
  const oldMember = createSession({ id: 'old-system', folderId: 'folder-old' })
  const newMember = createSession({ id: 'new-system', folderId: 'folder-new' })

  // sessions 顺序不参与 folder 排序；folder.createdAt 新的在上。
  const groups = toSidebarFolderGroups(
    [oldMember, newMember],
    [folderOld, folderNew, emptyFolder]
  )

  assert.deepEqual(
    groups.map((group) => group.folderId),
    ['folder-empty', 'folder-new', 'folder-old']
  )
  const emptyGroup = groups.find((group) => group.folderId === 'folder-empty')
  assert.ok(emptyGroup)
  assert.equal(emptyGroup.members.length, 0)
  assert.equal(emptyGroup.activeMemberItemId, 'folder-empty:member:')
})

test('createEmptyFolderInChatState activates a folder without creating a workspace member', () => {
  const historyFolder = {
    ...createFolder({ id: 'folder-history', kind: 'chat' }),
    memberSessionIds: ['session-history'],
    activeMemberSessionId: 'session-history',
  }
  const historySession = createSession({ id: 'session-history', folderId: 'folder-history' })

  const result = createEmptyFolderInChatState(
    {
      folders: [historyFolder],
      sessions: [historySession],
      activeFolderId: 'folder-history',
    },
    'chat'
  )

  assert.equal(result.state.activeFolderId, result.folder.id)
  assert.deepEqual(result.folder.memberSessionIds, [])
  assert.equal(result.folder.activeMemberSessionId, '')
  assert.deepEqual(
    result.state.sessions.map((session) => session.id),
    ['session-history']
  )
  assert.equal(result.state.folders[0]?.id, result.folder.id)
})

test('toSidebarFolderGroups gives manual order priority over createdAt', () => {
  const folderOld = {
    ...createFolder({ id: 'folder-old', kind: 'chat', createdAt: 1 }),
    sidebarOrder: 1,
    memberSessionIds: ['old-system'],
    activeMemberSessionId: 'old-system',
  }
  const folderNew = {
    ...createFolder({ id: 'folder-new', kind: 'chat', createdAt: 2 }),
    sidebarOrder: 2,
    memberSessionIds: ['new-system'],
    activeMemberSessionId: 'new-system',
  }
  const oldMember = createSession({ id: 'old-system', folderId: 'folder-old' })
  const newMember = createSession({ id: 'new-system', folderId: 'folder-new' })

  const groups = toSidebarFolderGroups(
    [newMember, oldMember],
    [folderNew, folderOld]
  )

  assert.deepEqual(
    groups.map((group) => group.folderId),
    ['folder-old', 'folder-new']
  )
})

test('toSidebarFolderGroups places pinned folders before manual and createdAt ordering', () => {
  const folderPinned = {
    ...createFolder({ id: 'folder-pinned', kind: 'chat', createdAt: 1 }),
    isPinned: true,
    sidebarOrder: 3,
    memberSessionIds: ['pinned-system'],
    activeMemberSessionId: 'pinned-system',
  }
  const folderManual = {
    ...createFolder({ id: 'folder-manual', kind: 'chat', createdAt: 3 }),
    sidebarOrder: 1,
    memberSessionIds: ['manual-system'],
    activeMemberSessionId: 'manual-system',
  }
  const folderNewest = {
    ...createFolder({ id: 'folder-newest', kind: 'chat', createdAt: 4 }),
    memberSessionIds: ['newest-system'],
    activeMemberSessionId: 'newest-system',
  }
  const pinnedMember = createSession({ id: 'pinned-system', folderId: 'folder-pinned' })
  const manualMember = createSession({ id: 'manual-system', folderId: 'folder-manual' })
  const newestMember = createSession({ id: 'newest-system', folderId: 'folder-newest' })

  const groups = toSidebarFolderGroups(
    [newestMember, manualMember, pinnedMember],
    [folderNewest, folderManual, folderPinned]
  )

  assert.deepEqual(
    groups.map((group) => group.folderId),
    ['folder-pinned', 'folder-manual', 'folder-newest']
  )
})

test('toSidebarFolderGroups ignores member ids that belong to another folder', () => {
  const outerFolder = {
    ...createFolder({ id: 'folder-outer', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['outer-system', 'child-system'],
    activeMemberSessionId: 'outer-system',
  }
  const childFolder = {
    ...createFolder({ id: 'folder-child', kind: 'chat', createdAt: 2 }),
    memberSessionIds: ['child-system'],
    activeMemberSessionId: 'child-system',
  }
  const outerMember = createSession({ id: 'outer-system', folderId: 'folder-outer' })
  const childMember = createSession({ id: 'child-system', folderId: 'folder-child' })

  const groups = toSidebarFolderGroups([outerMember, childMember], [outerFolder, childFolder])
  const outerGroup = groups.find((group) => group.folderId === 'folder-outer')

  assert.deepEqual(
    outerGroup?.members.map((member) => member.memberSessionId),
    ['outer-system']
  )
})

test('restoreFoldersFromRegistry removes cross-folder member references', () => {
  const registry: ChatFolderRegistrySnapshot = {
    version: 1,
    activeFolderId: 'folder-outer',
    updatedAt: 10,
    folders: [
      {
        ...createFolder({ id: 'folder-outer', kind: 'chat', createdAt: 1 }),
        memberSessionIds: ['outer-system', 'folder-child'],
        activeMemberSessionId: 'folder-child',
      },
      {
        ...createFolder({ id: 'folder-child', kind: 'chat', createdAt: 2 }),
        memberSessionIds: ['folder-child'],
        activeMemberSessionId: 'folder-child',
      },
    ],
  }
  const outerMember = createSession({ id: 'outer-system', folderId: 'folder-outer' })
  const childSelfMember = createSession({ id: 'folder-child', folderId: 'folder-child' })

  const folders = restoreFoldersFromRegistry(registry, [outerMember, childSelfMember])
  const outerFolder = folders.find((folder) => folder.id === 'folder-outer')
  const childFolder = folders.find((folder) => folder.id === 'folder-child')

  assert.deepEqual(outerFolder?.memberSessionIds, ['outer-system'])
  assert.equal(outerFolder?.activeMemberSessionId, 'outer-system')
  assert.deepEqual(childFolder?.memberSessionIds, ['folder-child'])
})

test('restoreFoldersFromRegistry preserves empty folders from the registry', () => {
  const registry: ChatFolderRegistrySnapshot = {
    version: 1,
    activeFolderId: 'folder-empty',
    updatedAt: 10,
    folders: [
      createFolder({ id: 'folder-empty', kind: 'chat', createdAt: 3 }),
      {
        ...createFolder({ id: 'folder-history', kind: 'chat', createdAt: 2 }),
        memberSessionIds: ['session-history'],
        activeMemberSessionId: 'session-history',
      },
    ],
  }
  const historyMember = createSession({ id: 'session-history', folderId: 'folder-history' })

  const folders = restoreFoldersFromRegistry(registry, [historyMember])
  const emptyFolder = folders.find((folder) => folder.id === 'folder-empty')
  const historyFolder = folders.find((folder) => folder.id === 'folder-history')

  assert.ok(emptyFolder)
  assert.deepEqual(emptyFolder.memberSessionIds, [])
  assert.equal(emptyFolder.activeMemberSessionId, '')
  assert.deepEqual(historyFolder?.memberSessionIds, ['session-history'])
})
