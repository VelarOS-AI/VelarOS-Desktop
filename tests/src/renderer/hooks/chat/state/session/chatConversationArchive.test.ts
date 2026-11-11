import assert from 'node:assert/strict'
import { test } from 'node:test'

import { toVisibleChatSessionListItems } from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  archiveFolderInChatState,
  archiveFolderMemberInChatState,
  restoreSingleMemberFromArchivedFolderInChatState,
  unarchiveFolderInChatState,
} from '@/hooks/chat/state/session/chatFolderState'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'

function fixture(): ChatState {
  const first = createSession({ id: 'first', folderId: 'folder', title: 'First' })
  const second = createSession({ id: 'second', folderId: 'folder', title: 'Second' })
  return {
    sessions: [first, second],
    folders: [
      {
        ...createFolder({ id: 'folder', title: 'User folder' }),
        memberSessionIds: [first.id, second.id],
      },
    ],
    activeSessionId: first.id,
  }
}

void test('individual archive is owned by the session and never selects a sibling', () => {
  const before = fixture()
  const after = archiveFolderMemberInChatState(before, 'first', 100)
  assert.strictEqual(after.folders, before.folders)
  assert.equal(after.sessions[0].archivedAt, 100)
  assert.equal(after.activeSessionId, null)
  assert.deepEqual(
    toVisibleChatSessionListItems(after.sessions, after.folders).map((session) => session.id),
    ['second']
  )
})

void test('restoring a whole folder preserves individual conversation archives', () => {
  const state = archiveFolderMemberInChatState(fixture(), 'first', 100)
  const restored = unarchiveFolderInChatState(
    archiveFolderInChatState(state, 'folder', 200),
    'folder'
  )
  assert.equal(restored.sessions[0].archivedAt, 100)
  assert.deepEqual(
    toVisibleChatSessionListItems(restored.sessions, restored.folders).map((session) => session.id),
    ['second']
  )
})

void test('restoring one member from an archived folder moves only it to the root', () => {
  const archived = archiveFolderInChatState(fixture(), 'folder', 200)
  const restored = restoreSingleMemberFromArchivedFolderInChatState(archived, 'first')
  assert.equal(restored.sessions[0].folderId, null)
  assert.equal(restored.sessions[0].archivedAt, null)
  assert.strictEqual(restored.sessions[1], archived.sessions[1])
  assert.equal(restored.folders[0].archivedAt, 200)
  assert.equal(restored.folders[0].title, 'User folder')
  assert.deepEqual(restored.folders[0].memberSessionIds, ['second'])
  assert.deepEqual(
    toVisibleChatSessionListItems(restored.sessions, restored.folders).map((session) => session.id),
    ['first']
  )
})
