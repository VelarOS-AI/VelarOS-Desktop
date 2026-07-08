import { describe, expect, test } from 'bun:test'

import type { ChatFolderRegistrySnapshot } from '@velaros/core/types'

import { buildHydratedChatStateFromDisk } from '../../renderer/src/hooks/chat/runtime/hooks/useChat/useChatDiskHydrate'
import { createFreshFolder } from '../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { createInitialState } from '../../renderer/src/hooks/chat/state/session/chatSessionPersistence'

describe('chat disk hydrate surface scope', () => {
  test('does not restore a workbench-scoped folder as the global active chat folder', () => {
    const now = 1_000
    const globalChat = createFreshFolder({ id: 'global-chat-folder', createdAt: now })
    const workbenchChat = createFreshFolder({
      id: 'workbench-chat-folder',
      createdAt: now + 1,
      projectRef: '/Users/mac/WebstormProjects/VelarOS-Desktop',
      surfaceScope: {
        surface: 'workbench',
        projectRoot: '/Users/mac/WebstormProjects/VelarOS-Desktop',
      },
    })
    const registry: ChatFolderRegistrySnapshot = {
      version: 1,
      activeFolderId: workbenchChat.folder.id,
      folders: [workbenchChat.folder, globalChat.folder],
      updatedAt: now + 2,
    }

    const hydrated = buildHydratedChatStateFromDisk({
      prev: createInitialState(),
      sessions: [workbenchChat.session, globalChat.session],
      activeMemberId: workbenchChat.session.id,
      registry,
    })

    expect(hydrated.activeFolderId).toBe(globalChat.folder.id)
  })
})
