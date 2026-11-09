import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  reorderSidebarFolders,
  setSidebarFolderPinned,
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
    space: 'project',
    projectRef: '/repo',
    title: 'Archived',
  })
  const visible = createSession({
    id: 'visible',
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
    folderId: 'folder',
    space: 'system',
  })
  const folder = {
    ...createFolder({ id: 'folder' }),
    memberSessionIds: [archived.id, visible.id],
    archivedMembers: [{ memberSessionId: archived.id, archivedAt: 1 }],
    activeMemberSessionId: visible.id,
  }
  return { sessions: [archived, visible], folders: [folder], activeFolderId: folder.id }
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
