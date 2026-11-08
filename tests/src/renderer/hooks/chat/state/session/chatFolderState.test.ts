import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  reorderSidebarFolders,
  selectOrCreateFolderMemberSession,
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

function fixture(
  space: 'system' | 'project' | 'browser',
  projectRef: Nullable<string> = '/repo'
): ChatState {
  const archived = createSession({
    id: 'archived',
    folderId: 'folder',
    space,
    projectRef: space === 'project' ? projectRef : null,
    browserSiteUrl: space === 'browser' ? 'https://old.example.com' : null,
    title: 'Archived',
  })
  const visible = createSession({
    id: 'visible',
    folderId: 'folder',
    space: space === 'system' ? 'project' : 'system',
    projectRef: space === 'system' ? '/other' : null,
  })
  const folder = {
    ...createFolder({ id: 'folder' }),
    memberSessionIds: [archived.id, visible.id],
    archivedMembers: [{ memberSessionId: archived.id, archivedAt: 1 }],
    activeMemberSessionId: visible.id,
  }
  return { sessions: [archived, visible], folders: [folder], activeFolderId: folder.id }
}

void test('default workspace selection creates a visible member instead of reviving an archived match', () => {
  for (const space of ['system', 'project', 'browser'] as const) {
    const state = fixture(space)
    const next = selectOrCreateFolderMemberSession(state, 'folder', {
      space,
      projectRef: '/repo',
      browserSiteUrl: 'https://new.example.com',
      title: 'New',
    })
    assert.equal(next.sessions.length, 3)
    assert.equal(getSelectedChatSession(next)?.id, next.sessions[2]!.id)
    assert.strictEqual(next.sessions[0], state.sessions[0])
    assert.deepEqual(next.folders[0]!.archivedMembers, state.folders[0]!.archivedMembers)
  }
})

void test('an archived unbound project is never mutated while selecting a directory', () => {
  for (const activeArchived of [false, true]) {
    const state = fixture('project', null)
    if (activeArchived) state.folders[0]!.activeMemberSessionId = 'archived'
    const next = selectOrCreateFolderMemberSession(state, 'folder', {
      space: 'project',
      projectRef: '/new',
      title: 'New project',
    })
    assert.strictEqual(next.sessions[0], state.sessions[0])
    assert.equal(next.sessions[0]!.rootPath, null)
    assert.equal(next.sessions[0]!.title, 'Archived')
    assert.equal(getSelectedChatSession(next)?.rootPath, '/new')
  }
})

void test('a visible match after an archived match is reused, and archived folders stay closed', () => {
  const state = fixture('project')
  const visible = createSession({
    id: 'matching',
    folderId: 'folder',
    space: 'project',
    projectRef: '/repo',
  })
  state.sessions.push(visible)
  state.folders[0]!.memberSessionIds.push(visible.id)
  const next = selectOrCreateFolderMemberSession(state, 'folder', {
    space: 'project',
    projectRef: '/repo',
  })
  assert.equal(next.sessions.length, 3)
  assert.equal(getSelectedChatSession(next)?.id, visible.id)
  const closed = { ...state, folders: [{ ...state.folders[0]!, archivedAt: 1 }] }
  assert.strictEqual(
    selectOrCreateFolderMemberSession(closed, 'folder', { space: 'system', forceNew: true }),
    closed
  )
})

void test('folder pinning and ordering have one owner through a disk round trip', () => {
  const state = fixture('project')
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
