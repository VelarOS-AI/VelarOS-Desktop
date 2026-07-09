import { describe, expect, test } from 'bun:test'

import {
  type FolderRegistryPersistenceTracker,
  planFolderRegistryPersistence,
} from '../../../src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence'
import type { ChatState } from '../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'

function chatState(overrides: Partial<ChatState>): ChatState {
  return {
    activeFolderId: '',
    folders: [],
    sessions: [],
    ...overrides,
  }
}

describe('folder registry persistence planning', () => {
  test('writes a registry change that happened before disk hydration completed', () => {
    let tracker: FolderRegistryPersistenceTracker = {
      fingerprint: '',
      changedBeforeHydration: false,
      initialized: false,
      observed: false,
    }

    const initial = planFolderRegistryPersistence(
      {
        chat: chatState({}),
        diskSessionHydrated: false,
      },
      tracker
    )
    expect(initial.shouldWrite).toBe(false)
    tracker = initial.tracker

    const changedBeforeHydration = planFolderRegistryPersistence(
      {
        chat: chatState({
          activeFolderId: 'folder-workbench',
          folders: [
            {
              id: 'folder-workbench',
              kind: 'chat',
              title: '',
              titleManuallyEdited: false,
              isPinned: false,
              sidebarOrder: null,
              surfaceScope: {
                surface: 'workbench',
                projectRoot: '/Users/mac/WebstormProjects/OpenWorld',
              },
              createdAt: 1,
              updatedAt: 1,
              memberSessionIds: ['member-workbench'],
              activeMemberSessionId: 'member-workbench',
            },
          ],
          sessions: [],
        }),
        diskSessionHydrated: false,
      },
      tracker
    )
    expect(changedBeforeHydration.shouldWrite).toBe(false)
    tracker = changedBeforeHydration.tracker

    const afterHydration = planFolderRegistryPersistence(
      {
        chat: chatState({
          activeFolderId: 'folder-workbench',
          folders: [
            {
              id: 'folder-workbench',
              kind: 'chat',
              title: '',
              titleManuallyEdited: false,
              isPinned: false,
              sidebarOrder: null,
              surfaceScope: {
                surface: 'workbench',
                projectRoot: '/Users/mac/WebstormProjects/OpenWorld',
              },
              createdAt: 1,
              updatedAt: 1,
              memberSessionIds: ['member-workbench'],
              activeMemberSessionId: 'member-workbench',
            },
          ],
          sessions: [],
        }),
        diskSessionHydrated: true,
      },
      tracker
    )

    expect(afterHydration.shouldWrite).toBe(true)
  })

  test('does not write the first hydrated registry baseline', () => {
    const plan = planFolderRegistryPersistence(
      {
        chat: chatState({
          activeFolderId: 'folder-restored',
          folders: [
            {
              id: 'folder-restored',
              kind: 'chat',
              title: 'OpenWorld',
              titleManuallyEdited: false,
              isPinned: false,
              sidebarOrder: null,
              surfaceScope: null,
              createdAt: 1,
              updatedAt: 1,
              memberSessionIds: ['member-restored'],
              activeMemberSessionId: 'member-restored',
            },
          ],
          sessions: [],
        }),
        diskSessionHydrated: true,
      },
      {
        fingerprint: '',
        changedBeforeHydration: false,
        initialized: false,
        observed: false,
      }
    )

    expect(plan.shouldWrite).toBe(false)
    expect(plan.tracker.initialized).toBe(true)
  })
})
