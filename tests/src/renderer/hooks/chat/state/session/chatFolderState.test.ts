import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  moveSidebarFolderMember,
  reorderSidebarFolders,
  setSidebarFolderPinned,
} from '@/hooks/chat/state/session/chatFolderState'
import { serializeFolderRegistry } from '@/hooks/chat/state/session/chatSessionDiskIO'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  restoreFoldersFromRegistry,
  serializeSessionForDiskSnapshot,
} from '@/hooks/chat/state/session/chatSessionPersistence'
import { getSelectedChatSession } from '@/hooks/chat/state/session/chatSessionSelection.pure'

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

void test('moving a member persists a visible fallback while preserving an explicit archived selection', () => {
  for (const [selected, keepSibling, expected] of [
    ['visible', true, 'sibling'],
    ['archived', true, 'archived'],
    ['visible', false, ''],
  ] as const) {
    const state = fixture()
    const sibling = { ...state.sessions[1]!, id: 'sibling' }
    const source = {
      ...state.folders[0]!,
      memberSessionIds: ['archived', 'visible', ...(keepSibling ? ['sibling'] : [])],
      activeMemberSessionId: selected,
    }
    const target = createFolder({ id: 'destination' })
    const moved = moveSidebarFolderMember(
      {
        ...state,
        folders: [source, target],
        sessions: [...state.sessions, ...(keepSibling ? [sibling] : [])],
      },
      { memberSessionId: 'visible', targetFolderId: target.id }
    )
    const revisited = { ...moved, activeFolderId: source.id }
    const registry = serializeFolderRegistry(revisited)
    assert.equal(
      moved.folders.find((folder) => folder.id === source.id)?.activeMemberSessionId,
      expected
    )
    assert.equal(
      registry.folders.find((folder) => folder.id === source.id)?.activeMemberSessionId,
      expected
    )
    assert.equal(getSelectedChatSession(revisited)?.id ?? '', keepSibling ? sibling.id : '')
    assert.deepEqual(
      registry.folders.find((folder) => folder.id === source.id)?.archivedMembers,
      source.archivedMembers
    )
    assert.strictEqual(
      moved.sessions.find((session) => session.id === 'archived'),
      state.sessions[0]
    )
    assert.equal(moved.sessions.find((session) => session.id === 'visible')?.folderId, target.id)
    assert.equal(
      moved.folders.find((folder) => folder.id === target.id)?.activeMemberSessionId,
      'visible'
    )
  }
})
