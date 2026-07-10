import { describe, expect, test } from 'bun:test'

import {
  activateHookTargetFolder,
  resolveHookCreationFolder,
} from '../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/hookChatTargeting.pure'
import type {
  ChatFolder,
  ChatState,
} from '../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'

function folder(id: string, projectRoot: string | null, updatedAt: number): ChatFolder {
  return {
    id,
    kind: 'chat',
    title: '',
    titleManuallyEdited: false,
    isPinned: false,
    sidebarOrder: null,
    surfaceScope: projectRoot
      ? {
          surface: 'workbench',
          projectRoot,
        }
      : null,
    createdAt: updatedAt,
    updatedAt,
    memberSessionIds: [],
    activeMemberSessionId: '',
  }
}

function state(folders: ChatFolder[]): ChatState {
  return {
    folders,
    sessions: [],
    activeFolderId: 'global-folder',
    surfaceActiveFolderIds: {},
  } as ChatState
}

describe('hook Workbench chat targeting', () => {
  test('reuses the latest scoped folder for the requested project', () => {
    const target = '/workspace/target'
    const older = folder('older', target, 10)
    const newer = folder('newer', target, 20)

    expect(
      resolveHookCreationFolder(state([folder('other', '/workspace/other', 30), older, newer]), {
        workbenchProjectRoot: target,
      })
    ).toBe(newer)
  })

  test('does not append a Workbench session to an explicitly requested unscoped folder', () => {
    const unscoped = folder('global-folder', null, 30)

    expect(
      resolveHookCreationFolder(state([unscoped]), {
        folderId: unscoped.id,
        workbenchProjectRoot: '/workspace/target',
      })
    ).toBeUndefined()
  })

  test('activates a Workbench folder without changing the global chat selection', () => {
    const workbenchFolder = folder('workbench-folder', '/workspace/target', 20)
    const next = activateHookTargetFolder(state([workbenchFolder]), workbenchFolder)

    expect(next.activeFolderId).toBe('global-folder')
    expect(next.surfaceActiveFolderIds).toEqual({
      'workbench:/workspace/target': 'workbench-folder',
    })
  })
})
