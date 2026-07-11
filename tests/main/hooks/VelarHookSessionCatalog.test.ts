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

  test('注册表指针落后于最新成员时按 updatedAt 取最新（hook 寻址不进陈旧会话）', () => {
    const projectRoot = '/workspace/project'
    const entries = [
      diskSession('member-old', 'wb-folder', projectRoot, 1_000, 2),
      diskSession('member-new', 'wb-folder', projectRoot, 9_000, 2),
    ]
    // registry 落盘滞后：指针还停在旧成员，updatedAt 也比最新成员旧。
    const registry: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: 'wb-folder',
      updatedAt: 2_000,
      folders: [
        {
          ...registryFolder('wb-folder', ['member-old', 'member-new'], projectRoot, 2_000),
          activeMemberSessionId: 'member-old',
        },
      ],
    }

    const result = buildVelarHookSessionCatalog(entries, registry, {
      surface: 'workbench',
      projectRoot,
    })

    expect(result.folders[0]?.activeMemberSessionId).toBe('member-new')
  })

  test('注册表指针更新鲜时（如 UI 刚手动切换成员）尊重指针', () => {
    const projectRoot = '/workspace/project'
    const entries = [
      diskSession('member-a', 'wb-folder', projectRoot, 5_000, 2),
      diskSession('member-b', 'wb-folder', projectRoot, 1_000, 2),
    ]
    const registry: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: 'wb-folder',
      updatedAt: 9_000,
      folders: [
        {
          ...registryFolder('wb-folder', ['member-a', 'member-b'], projectRoot, 9_000),
          activeMemberSessionId: 'member-b',
        },
      ],
    }

    const result = buildVelarHookSessionCatalog(entries, registry, {
      surface: 'workbench',
      projectRoot,
    })

    expect(result.folders[0]?.activeMemberSessionId).toBe('member-b')
  })

  test('注册表更新鲜且指向尚未落盘的新成员时仍尊重指针', () => {
    const projectRoot = '/workspace/project'
    const entries = [diskSession('member-old', 'wb-folder', projectRoot, 1_000, 2)]
    const registry: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: 'wb-folder',
      updatedAt: 9_000,
      folders: [
        {
          ...registryFolder('wb-folder', ['member-old', 'member-fresh'], projectRoot, 9_000),
          activeMemberSessionId: 'member-fresh',
        },
      ],
    }

    const result = buildVelarHookSessionCatalog(entries, registry, {
      surface: 'workbench',
      projectRoot,
    })

    expect(result.folders[0]?.activeMemberSessionId).toBe('member-fresh')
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
