import { describe, expect, test } from 'bun:test'

import type { ChatState } from '../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFreshFolder,
  createSession,
  resolveFolderMemberSessionIdForKind,
  selectFolderMemberSession,
  selectOrCreateFolderMemoryMember,
} from '../../../src/renderer/src/hooks/chat/state/session/chatSessionState'

function createTwoMemberChatState(): ChatState {
  const { folder, session: firstSession } = createFreshFolder({ id: 'folder-1' })
  const secondSession = createSession({
    id: 'chat-2',
    folderId: folder.id,
    kind: 'chat',
  })

  return {
    folders: [
      {
        ...folder,
        memberSessionIds: [firstSession.id, secondSession.id],
        activeMemberSessionId: firstSession.id,
        lastChatMemberSessionId: firstSession.id,
      },
    ],
    sessions: [firstSession, secondSession],
    activeFolderId: folder.id,
  }
}

describe('returning from a folder memory member', () => {
  test('restores the exact conversation selected before memory was opened', () => {
    const selectedSecond = selectFolderMemberSession(createTwoMemberChatState(), 'chat-2')
    const viewingMemory = selectOrCreateFolderMemoryMember(selectedSecond, 'folder-1', '记忆')

    expect(viewingMemory.folders[0]?.lastChatMemberSessionId).toBe('chat-2')
    expect(
      resolveFolderMemberSessionIdForKind(viewingMemory, 'folder-1', 'chat')
    ).toBe('chat-2')
  })

  test('falls back to an ordinary conversation for legacy folders without a saved pointer', () => {
    const state = createTwoMemberChatState()
    const viewingMemory = selectOrCreateFolderMemoryMember(state, 'folder-1', '记忆')
    const legacyState: ChatState = {
      ...viewingMemory,
      folders: viewingMemory.folders.map((folder) => ({
        ...folder,
        lastChatMemberSessionId: undefined,
      })),
    }

    expect(
      resolveFolderMemberSessionIdForKind(legacyState, 'folder-1', 'chat')
    ).toBe(state.folders[0]?.memberSessionIds[0])
  })
})
