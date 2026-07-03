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
  reorderSidebarFolders,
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
