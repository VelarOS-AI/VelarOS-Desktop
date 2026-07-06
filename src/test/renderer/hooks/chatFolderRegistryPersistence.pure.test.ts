/**
 * @test-meta
 * title: Folder registry persistence gate
 * summary: 渲染层 · 持久化：启动水合后第一次切换 active folder 必须写入 folder registry。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  planFolderRegistryPersistence,
  type FolderRegistryPersistenceTracker,
} from '../../../renderer/src/hooks/chat/runtime/hooks/useChatPersistence'
import type { ChatState } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFolder,
  createSession,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

function chatState(activeFolderId: string): ChatState {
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
  return {
    folders: [folderA, folderB],
    sessions: [
      createSession({ id: 'session-a', folderId: 'folder-a', createdAt: 1 }),
      createSession({ id: 'session-b', folderId: 'folder-b', createdAt: 2 }),
    ],
    activeFolderId,
  }
}

test('hydrates the folder registry baseline before the first post-startup active switch', () => {
  let tracker: FolderRegistryPersistenceTracker = {
    fingerprint: '',
    initialized: false,
  }

  const duringHydrate = planFolderRegistryPersistence(
    { chat: chatState('folder-a'), diskSessionHydrated: false },
    tracker
  )
  assert.equal(duringHydrate.shouldWrite, false)
  tracker = duringHydrate.tracker

  const hydrated = planFolderRegistryPersistence(
    { chat: chatState('folder-a'), diskSessionHydrated: true },
    tracker
  )
  assert.equal(hydrated.shouldWrite, false)
  assert.equal(hydrated.tracker.initialized, true)
  tracker = hydrated.tracker

  const switched = planFolderRegistryPersistence(
    { chat: chatState('folder-b'), diskSessionHydrated: true },
    tracker
  )
  assert.equal(switched.shouldWrite, true)
  assert.equal(switched.tracker.initialized, true)
})
