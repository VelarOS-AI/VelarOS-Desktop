import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import type {
  ChatFolderRegistryEntry,
  ChatFolderRegistrySnapshot,
  ChatSessionStateDiskEntry,
} from '@velaros/core/types'

import { buildVelarHookSessionCatalog } from '../../../src/main/hooks/VelarHookSessionCatalog'

function registryFolder(
  id: string,
  memberSessionIds: string[],
  projectRoot: Nullable<string>,
  updatedAt: number
): ChatFolderRegistryEntry {
  return {
    id,
    kind: 'chat',
    title: projectRoot ? 'Workbench project' : 'Chat session',
    titleManuallyEdited: false,
    isPinned: false,
    sidebarOrder: null,
    surfaceScope: projectRoot ? { surface: 'workbench', projectRoot } : null,
    createdAt: updatedAt,
    updatedAt,
    memberSessionIds,
    activeMemberSessionId: memberSessionIds[0] ?? '',
  }
}

function diskSession(
  sessionId: string,
  folderId: string,
  rootPath: Nullable<string>,
  updatedAt: number,
  messageCount: number
): ChatSessionStateDiskEntry {
  return {
    sessionId,
    data: JSON.stringify({
      folderId,
      space: rootPath ? 'project' : 'system',
      rootPath,
      title: sessionId,
      updatedAt,
      messages: [],
      messagePaging: { totalCount: messageCount },
    }),
  }
}

describe('Velar hook session catalog', () => {
  test('filters Workbench folders by project root and exposes their real member ids', () => {
    const projectRoot = '/workspace/project'
    const entries = [
      diskSession('workbench-member', 'workbench-folder', projectRoot, 20, 12),
      diskSession('chat-member', 'chat-folder', null, 30, 4),
    ]
    const registry: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: 'chat-folder',
      updatedAt: 30,
      folders: [
        registryFolder(
          'workbench-folder',
          ['workbench-member', 'workbench-blank'],
          projectRoot,
          20
        ),
        registryFolder('chat-folder', ['chat-member'], null, 30),
      ],
    }

    const result = buildVelarHookSessionCatalog(entries, registry, {
      surface: 'workbench',
      projectRoot,
    })

    expect(result.folderCount).toBe(1)
    expect(result.folders[0]).toMatchObject({
      folderId: 'workbench-folder',
      surface: 'workbench',
      projectRoot,
      activeMemberSessionId: 'workbench-member',
    })
    expect(result.folders[0]?.members.map((member) => member.sessionId)).toEqual([
      'workbench-member',
      'workbench-blank',
    ])
    expect(result.folders[0]?.members[0]?.messageCount).toBe(12)
  })

  test('keeps unscoped folders in the chat surface', () => {
    const entries = [diskSession('chat-member', 'chat-folder', null, 30, 4)]
    const registry: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: 'chat-folder',
      updatedAt: 30,
      folders: [registryFolder('chat-folder', ['chat-member'], null, 30)],
    }

    const result = buildVelarHookSessionCatalog(entries, registry, { surface: 'chat' })

    expect(result.folders).toHaveLength(1)
    expect(result.folders[0]?.surface).toBe('chat')
    expect(result.folders[0]?.projectRoot).toBeNull()
  })
})
