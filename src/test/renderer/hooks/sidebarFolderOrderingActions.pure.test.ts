/**
 * @test-meta
 * title: Sidebar folder ordering actions
 * summary: 渲染层 · 侧边栏：拖拽顺序与置顶状态同步到 folder 及其成员会话，便于磁盘恢复。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatState } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFolder,
  createSession,
  deriveFoldersFromSessions,
  moveSidebarFolderMember,
  reorderSidebarFolders,
  setSidebarFolderMemberPinned,
  setSidebarFolderPinned,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

test('reorderSidebarFolders writes sidebar order to folders and their member sessions', () => {
  const folderA = {
    ...createFolder({ id: 'folder-a', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-a'],
    activeMemberSessionId: 'session-a',
  }
  const folderB = {
    ...createFolder({ id: 'folder-b', kind: 'chat', createdAt: 2 }),
    memberSessionIds: ['session-b'],
    activeMemberSessionId: 'session-b',
  }
  const state: ChatState = {
    folders: [folderA, folderB],
    sessions: [
      createSession({ id: 'session-a', folderId: 'folder-a' }),
      createSession({ id: 'session-b', folderId: 'folder-b' }),
    ],
    activeFolderId: 'folder-a',
  }

  const next = reorderSidebarFolders(state, ['folder-b', 'folder-a'])

  assert.equal(next.folders.find((folder) => folder.id === 'folder-b')?.sidebarOrder, 0)
  assert.equal(next.folders.find((folder) => folder.id === 'folder-a')?.sidebarOrder, 1)
  assert.equal(next.sessions.find((session) => session.id === 'session-b')?.sidebarOrder, 0)
  assert.equal(next.sessions.find((session) => session.id === 'session-a')?.sidebarOrder, 1)
})

test('setSidebarFolderPinned writes pinned state to folders and their member sessions', () => {
  const folder = {
    ...createFolder({ id: 'folder-a', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-a'],
    activeMemberSessionId: 'session-a',
  }
  const state: ChatState = {
    folders: [folder],
    sessions: [createSession({ id: 'session-a', folderId: 'folder-a' })],
    activeFolderId: 'folder-a',
  }

  const next = setSidebarFolderPinned(state, 'folder-a', true)

  assert.equal(next.folders[0]?.isPinned, true)
  assert.equal(next.sessions[0]?.isPinned, true)
})

test('setSidebarFolderMemberPinned only pins a member inside its folder', () => {
  const folder = {
    ...createFolder({ id: 'folder-a', kind: 'chat', createdAt: 1 }),
    isPinned: true,
    memberSessionIds: ['session-a', 'session-b'],
    activeMemberSessionId: 'session-a',
  }
  const state: ChatState = {
    folders: [folder],
    sessions: [
      createSession({ id: 'session-a', folderId: 'folder-a' }),
      createSession({ id: 'session-b', folderId: 'folder-a' }),
    ],
    activeFolderId: 'folder-a',
  }

  const next = setSidebarFolderMemberPinned(state, 'session-b', true)

  assert.equal(next.folders[0]?.isPinned, true)
  assert.equal(next.sessions.find((session) => session.id === 'session-a')?.isMemberPinned, false)
  assert.equal(next.sessions.find((session) => session.id === 'session-b')?.isMemberPinned, true)
  assert.equal(next.sessions.find((session) => session.id === 'session-b')?.isPinned, false)
})

test('moveSidebarFolderMember reorders members within the current folder', () => {
  const folder = {
    ...createFolder({ id: 'folder-a', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-a', 'session-b', 'session-c'],
    activeMemberSessionId: 'session-a',
  }
  const state: ChatState = {
    folders: [folder],
    sessions: [
      createSession({ id: 'session-a', folderId: 'folder-a' }),
      createSession({ id: 'session-b', folderId: 'folder-a' }),
      createSession({ id: 'session-c', folderId: 'folder-a' }),
    ],
    activeFolderId: 'folder-a',
  }

  const next = moveSidebarFolderMember(state, {
    memberSessionId: 'session-c',
    targetFolderId: 'folder-a',
    targetMemberSessionId: 'session-a',
    placement: 'before',
  })

  assert.deepEqual(next.folders[0]?.memberSessionIds, ['session-c', 'session-a', 'session-b'])
  assert.equal(next.sessions.find((session) => session.id === 'session-c')?.folderId, 'folder-a')
  assert.equal(next.folders[0]?.activeMemberSessionId, 'session-a')
})

test('moveSidebarFolderMember moves a member across folders and selects it in the target folder', () => {
  const sourceFolder = {
    ...createFolder({ id: 'folder-source', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-a', 'session-b'],
    activeMemberSessionId: 'session-b',
  }
  const targetFolder = {
    ...createFolder({ id: 'folder-target', kind: 'chat', createdAt: 2 }),
    memberSessionIds: ['session-c'],
    activeMemberSessionId: 'session-c',
  }
  const state: ChatState = {
    folders: [sourceFolder, targetFolder],
    sessions: [
      createSession({ id: 'session-a', folderId: 'folder-source' }),
      createSession({ id: 'session-b', folderId: 'folder-source' }),
      createSession({ id: 'session-c', folderId: 'folder-target' }),
    ],
    activeFolderId: 'folder-source',
  }

  const next = moveSidebarFolderMember(state, {
    memberSessionId: 'session-b',
    targetFolderId: 'folder-target',
    targetMemberSessionId: 'session-c',
    placement: 'after',
  })

  assert.deepEqual(
    next.folders.find((folder) => folder.id === 'folder-source')?.memberSessionIds,
    ['session-a']
  )
  assert.deepEqual(
    next.folders.find((folder) => folder.id === 'folder-target')?.memberSessionIds,
    ['session-c', 'session-b']
  )
  assert.equal(
    next.folders.find((folder) => folder.id === 'folder-source')?.activeMemberSessionId,
    'session-a'
  )
  assert.equal(
    next.folders.find((folder) => folder.id === 'folder-target')?.activeMemberSessionId,
    'session-b'
  )
  assert.equal(next.sessions.find((session) => session.id === 'session-b')?.folderId, 'folder-target')
  assert.equal(next.activeFolderId, 'folder-target')
})

test('moveSidebarFolderMember can drop a member into an empty folder', () => {
  const sourceFolder = {
    ...createFolder({ id: 'folder-source', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-a'],
    activeMemberSessionId: 'session-a',
  }
  const targetFolder = createFolder({ id: 'folder-target', kind: 'chat', createdAt: 2 })
  const state: ChatState = {
    folders: [sourceFolder, targetFolder],
    sessions: [createSession({ id: 'session-a', folderId: 'folder-source' })],
    activeFolderId: 'folder-source',
  }

  const next = moveSidebarFolderMember(state, {
    memberSessionId: 'session-a',
    targetFolderId: 'folder-target',
  })

  assert.deepEqual(
    next.folders.find((folder) => folder.id === 'folder-source')?.memberSessionIds,
    []
  )
  assert.deepEqual(
    next.folders.find((folder) => folder.id === 'folder-target')?.memberSessionIds,
    ['session-a']
  )
  assert.equal(
    next.folders.find((folder) => folder.id === 'folder-target')?.activeMemberSessionId,
    'session-a'
  )
  assert.equal(next.activeFolderId, 'folder-target')
})

test('moveSidebarFolderMember ignores moves across folder kinds', () => {
  const chatFolder = {
    ...createFolder({ id: 'folder-chat', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-chat'],
    activeMemberSessionId: 'session-chat',
  }
  const devFolder = createFolder({ id: 'folder-dev', kind: 'dev', createdAt: 2 })
  const state: ChatState = {
    folders: [chatFolder, devFolder],
    sessions: [createSession({ id: 'session-chat', folderId: 'folder-chat', kind: 'chat' })],
    activeFolderId: 'folder-chat',
  }

  const next = moveSidebarFolderMember(state, {
    memberSessionId: 'session-chat',
    targetFolderId: 'folder-dev',
  })

  assert.equal(next, state)
})

test('setSidebarFolderPinned allows multiple folders to stay pinned together', () => {
  const folderA = {
    ...createFolder({ id: 'folder-a', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-a'],
    activeMemberSessionId: 'session-a',
  }
  const folderB = {
    ...createFolder({ id: 'folder-b', kind: 'chat', createdAt: 2 }),
    isPinned: true,
    memberSessionIds: ['session-b'],
    activeMemberSessionId: 'session-b',
  }
  const state: ChatState = {
    folders: [folderA, folderB],
    sessions: [
      createSession({ id: 'session-a', folderId: 'folder-a' }),
      { ...createSession({ id: 'session-b', folderId: 'folder-b' }), isPinned: true },
    ],
    activeFolderId: 'folder-a',
  }

  const next = setSidebarFolderPinned(state, 'folder-a', true)

  assert.deepEqual(
    next.folders.filter((folder) => folder.isPinned).map((folder) => folder.id),
    ['folder-a', 'folder-b']
  )
  assert.deepEqual(
    next.sessions.filter((session) => session.isPinned).map((session) => session.id),
    ['session-a', 'session-b']
  )
})

test('deriveFoldersFromSessions merges ordering metadata for existing folder members', () => {
  const existingFolder = {
    ...createFolder({ id: 'folder-a', kind: 'chat', createdAt: 1 }),
    memberSessionIds: ['session-a'],
    activeMemberSessionId: 'session-a',
  }
  const restoredSession = {
    ...createSession({ id: 'session-a', folderId: 'folder-a' }),
    isPinned: true,
    sidebarOrder: 4,
  }

  const folders = deriveFoldersFromSessions([existingFolder], [restoredSession])

  assert.equal(folders[0]?.isPinned, true)
  assert.equal(folders[0]?.sidebarOrder, 4)
})
