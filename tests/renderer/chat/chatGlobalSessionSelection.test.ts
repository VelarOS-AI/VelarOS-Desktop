import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { ChatState } from '../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFolder,
  createFolderMemberSession,
  createSession,
  getActiveFolderIdForSurface,
  getMostRecentSessionByKind,
  selectFolderMemberSession,
} from '../../../src/renderer/src/hooks/chat/state/session/chatSessionState'

function chatState(overrides: Partial<ChatState>): ChatState {
  return {
    activeFolderId: '',
    folders: [],
    sessions: [],
    ...overrides,
  }
}

describe('global chat session selection', () => {
  test('does not select workbench-scoped chat folders as normal chat sessions', () => {
    const workbenchFolder = createFolder({
      id: 'folder-workbench',
      kind: 'chat',
      surfaceScope: {
        surface: 'workbench',
        projectRoot: '/Users/mac/WebstormProjects/OpenWorld',
      },
    })
    const globalFolder = createFolder({ id: 'folder-global', kind: 'chat' })
    const workbenchSession = createSession({
      id: 'member-workbench',
      folderId: workbenchFolder.id,
      kind: 'chat',
      space: WorkspaceSpaceKind.Project,
      projectRef: '/Users/mac/WebstormProjects/OpenWorld',
      createdAt: 20,
    })
    const globalSession = createSession({
      id: 'member-global',
      folderId: globalFolder.id,
      kind: 'chat',
      createdAt: 10,
    })

    const selected = getMostRecentSessionByKind(
      chatState({
        activeFolderId: workbenchFolder.id,
        folders: [
          {
            ...workbenchFolder,
            memberSessionIds: [workbenchSession.id],
            activeMemberSessionId: workbenchSession.id,
          },
          {
            ...globalFolder,
            memberSessionIds: [globalSession.id],
            activeMemberSessionId: globalSession.id,
          },
        ],
        sessions: [workbenchSession, globalSession],
      }),
      'chat'
    )

    expect(selected?.id).toBe(globalSession.id)
  })

  test('selecting a workbench member updates only the workbench active folder', () => {
    const workbenchSurfaceScope = {
      surface: 'workbench' as const,
      projectRoot: '/Users/mac/WebstormProjects/OpenWorld',
    }
    const workbenchFolder = createFolder({
      id: 'folder-workbench',
      kind: 'chat',
      surfaceScope: workbenchSurfaceScope,
    })
    const globalFolder = createFolder({ id: 'folder-global', kind: 'chat' })
    const workbenchSession = createSession({
      id: 'member-workbench',
      folderId: workbenchFolder.id,
      kind: 'chat',
      space: WorkspaceSpaceKind.Project,
      projectRef: workbenchSurfaceScope.projectRoot,
    })
    const globalSession = createSession({
      id: 'member-global',
      folderId: globalFolder.id,
      kind: 'chat',
    })

    const selected = selectFolderMemberSession(
      chatState({
        activeFolderId: globalFolder.id,
        folders: [
          {
            ...workbenchFolder,
            memberSessionIds: [workbenchSession.id],
            activeMemberSessionId: workbenchSession.id,
          },
          {
            ...globalFolder,
            memberSessionIds: [globalSession.id],
            activeMemberSessionId: globalSession.id,
          },
        ],
        sessions: [workbenchSession, globalSession],
      }),
      workbenchSession.id
    )

    expect(selected.activeFolderId).toBe(globalFolder.id)
    expect(getActiveFolderIdForSurface(selected, workbenchSurfaceScope)).toBe(workbenchFolder.id)
  })

  test('creating a workbench folder member keeps the global active folder unchanged', () => {
    const workbenchSurfaceScope = {
      surface: 'workbench' as const,
      projectRoot: '/Users/mac/WebstormProjects/OpenWorld',
    }
    const workbenchFolder = createFolder({
      id: 'folder-workbench',
      kind: 'chat',
      surfaceScope: workbenchSurfaceScope,
    })
    const globalFolder = createFolder({ id: 'folder-global', kind: 'chat' })

    const next = createFolderMemberSession(
      chatState({
        activeFolderId: globalFolder.id,
        folders: [workbenchFolder, globalFolder],
        sessions: [],
      }),
      workbenchFolder.id,
      {
        space: WorkspaceSpaceKind.Project,
        projectRef: workbenchSurfaceScope.projectRoot,
        title: 'OpenWorld',
      }
    )

    expect(next.activeFolderId).toBe(globalFolder.id)
    expect(getActiveFolderIdForSurface(next, workbenchSurfaceScope)).toBe(workbenchFolder.id)
  })
})
