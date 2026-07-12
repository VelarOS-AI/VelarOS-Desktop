import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ChatFolderRegistrySnapshot } from '@velaros/core/types'

import { buildHydratedChatStateFromDisk } from '../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/useChatDiskHydrate'
import type { ChatState } from '../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  archiveFolderInChatState,
  createFolder,
  createSession,
  selectFolderMemberSession,
  unarchiveFolderInChatState,
} from '../../../src/renderer/src/hooks/chat/state/session/chatSessionState'

function createArchivedFixture(): ChatState {
  const folder = createFolder({ id: 'folder-1', createdAt: 100 })
  const session = createSession({
    id: 'member-1',
    folderId: folder.id,
    kind: 'chat',
    space: WorkspaceSpaceKind.System,
    createdAt: 100,
  })
  return {
    activeFolderId: folder.id,
    surfaceActiveFolderIds: {},
    folders: [
      {
        ...folder,
        memberSessionIds: [session.id],
        activeMemberSessionId: session.id,
      },
    ],
    sessions: [session],
  }
}

describe('chat session archive state', () => {
  test('archives a folder without deleting its member sessions', () => {
    const state = createArchivedFixture()
    const next = archiveFolderInChatState(state, 'folder-1', 500)

    expect(next.activeFolderId).toBe('')
    expect(next.folders[0]?.archivedAt).toBe(500)
    expect(next.sessions).toEqual(state.sessions)
    expect(next.folders[0]?.memberSessionIds).toEqual(['member-1'])
  })

  test('clears a scoped surface selection when its folder is archived', () => {
    const state = createArchivedFixture()
    state.surfaceActiveFolderIds = { 'workbench:/repo': 'folder-1' }

    const next = archiveFolderInChatState(state, 'folder-1', 500)

    expect(next.surfaceActiveFolderIds).toEqual({})
  })

  test('unarchives without selecting the restored folder', () => {
    const archived = archiveFolderInChatState(createArchivedFixture(), 'folder-1', 500)
    const restored = unarchiveFolderInChatState(archived, 'folder-1')

    expect(restored.folders[0]?.archivedAt).toBeNull()
    expect(restored.activeFolderId).toBe('')
    expect(restored.sessions).toEqual(archived.sessions)
  })

  test('does not allow an archived member session to become active', () => {
    const archived = archiveFolderInChatState(createArchivedFixture(), 'folder-1', 500)
    const selected = selectFolderMemberSession(archived, 'member-1')

    expect(selected).toBe(archived)
    expect(selected.activeFolderId).toBe('')
  })

  test('startup hydrate does not reactivate an archived folder', () => {
    const state = createArchivedFixture()
    const registry: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: 'folder-1',
      folders: [
        {
          ...state.folders[0]!,
          archivedAt: 500,
        },
      ],
      updatedAt: 500,
    }

    const hydrated = buildHydratedChatStateFromDisk({
      prev: { ...state, activeFolderId: '' },
      sessions: state.sessions,
      activeMemberId: 'member-1',
      registry,
    })

    expect(hydrated.folders[0]?.archivedAt).toBe(500)
    expect(hydrated.activeFolderId).toBe('')
  })
})
