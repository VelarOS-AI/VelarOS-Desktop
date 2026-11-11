import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  archiveFolderMemberInChatState,
  deleteFolderMemberFromChatState,
  moveSidebarFolderMember,
  reorderSidebarFolders,
  setSidebarFolderPinned,
  unarchiveFolderMemberInChatState,
} from '@/hooks/chat/state/session/chatFolderState'
import { serializeFolderRegistry } from '@/hooks/chat/state/session/chatSessionDiskIO'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreFoldersFromRegistry,
  serializeSessionForDiskSnapshot,
} from '@/hooks/chat/state/session/chatSessionPersistence'

import { restoreChatSessionSnapshot } from '../../../../fixtures/chatSessionSnapshot'

function fixture(): ChatState {
  const archived = createSession({
    id: 'archived',
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
    folderId: 'folder',
    title: 'Archived',
  })
  const visible = createSession({
    id: 'visible',
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
    folderId: 'folder',
  })
  archived.archivedAt = 1
  const folder = {
    ...createFolder({ id: 'folder' }),
    memberSessionIds: [archived.id, visible.id],
  }
  return { sessions: [archived, visible], folders: [folder], activeSessionId: visible.id }
}

void test('folder pinning and ordering have one owner through a disk round trip', () => {
  const state = fixture()
  const pinned = setSidebarFolderPinned(state, 'folder', true)
  const ordered = reorderSidebarFolders(pinned, ['folder'])
  assert.strictEqual(ordered.sessions, state.sessions)
  for (const session of ordered.sessions) {
    assert.equal(Object.hasOwn(session, 'isPinned'), false)
    assert.equal(Object.hasOwn(session, 'sidebarOrder'), false)
  }
  const restored = ordered.sessions.map((session) =>
    restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  )
  const folders = restoreFoldersFromRegistry(serializeFolderRegistry(ordered), restored)
  assert.equal(folders[0]!.isPinned, true)
  assert.equal(folders[0]!.sidebarOrder, 0)
})

void test('standalone conversations move through folders without changing selection or creating an organization', () => {
  const session = createSession({ id: 'standalone' })
  const folder = createFolder({ id: 'folder', title: '用户文件夹' })
  const state: ChatState = { sessions: [session], folders: [folder], activeSessionId: session.id }
  const grouped = moveSidebarFolderMember(state, {
    memberSessionId: session.id,
    targetFolderId: folder.id,
  })
  assert.equal(grouped.activeSessionId, session.id)
  assert.deepEqual(grouped.folders[0].memberSessionIds, [session.id])
  const root = moveSidebarFolderMember(grouped, {
    memberSessionId: session.id,
    targetFolderId: null,
  })
  assert.equal(root.activeSessionId, session.id)
  assert.equal(root.sessions[0].folderId, null)
  assert.deepEqual(root.folders[0].memberSessionIds, [])
  assert.equal(root.folders[0].title, '用户文件夹')
  const archived = archiveFolderMemberInChatState(root, session.id, 10)
  assert.equal(archived.activeSessionId, null)
  assert.equal(archived.sessions[0].archivedAt, 10)
  const restored = unarchiveFolderMemberInChatState(archived, session.id)
  assert.equal(restored.sessions[0].archivedAt, null)
  const deleted = deleteFolderMemberFromChatState(restored, session.id)
  assert.deepEqual(deleted.sessions, [])
  assert.equal(deleted.folders[0].title, '用户文件夹')
})
