import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  chatStore,
  resetChatStoreForTesting,
  resolveCurrentChatSessionForSurface,
  setChatState,
} from '../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import type { ChatFolderSurfaceScope } from '../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFolder,
  createSession,
} from '../../../src/renderer/src/hooks/chat/state/session/chatSessionState'

describe('scoped chat session fallback', () => {
  test('resolves a workbench-scoped empty session while a global chat is active', () => {
    resetChatStoreForTesting()

    const projectRoot = '/Users/mac/WebstormProjects/OpenWorld'
    const surfaceScope: ChatFolderSurfaceScope = {
      surface: 'workbench',
      projectRoot,
    }
    const globalFolder = createFolder({ id: 'folder-global', kind: 'chat' })
    const globalSession = createSession({
      id: 'member-global',
      folderId: globalFolder.id,
      kind: 'chat',
      space: WorkspaceSpaceKind.System,
    })

    setChatState({
      activeFolderId: globalFolder.id,
      surfaceActiveFolderIds: {},
      folders: [
        {
          ...globalFolder,
          memberSessionIds: [globalSession.id],
          activeMemberSessionId: globalSession.id,
        },
      ],
      sessions: [globalSession],
    })

    expect(chatStore.getState().placeholder).toBeNull()

    const resolved = resolveCurrentChatSessionForSurface(chatStore.getState(), surfaceScope)

    expect(resolved.id).not.toBe(globalSession.id)
    expect(resolved.folderId).not.toBe(globalFolder.id)
    expect(resolved.rootPath).toBe(projectRoot)
    expect(resolved.messages).toEqual([])
  })
})
