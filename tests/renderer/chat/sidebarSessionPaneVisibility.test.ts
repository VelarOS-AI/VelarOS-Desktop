import { describe, expect, test } from 'bun:test'

import {
  isSidebarSessionFolderGroupVisibleInGlobalPane,
  resolveSidebarSessionPane,
  type SidebarSessionFolderGroupVisibilityCandidate,
} from '../../../src/renderer/src/utils/app/sidebarSessionPane.utils'

function group(
  overrides: Partial<SidebarSessionFolderGroupVisibilityCandidate>
): SidebarSessionFolderGroupVisibilityCandidate {
  return {
    kind: 'chat',
    surfaceScope: null,
    folderTitle: '',
    members: [],
    ...overrides,
  }
}

describe('sidebar session pane visibility', () => {
  test('keeps chat sessions visible on pages without their own session kind', () => {
    const chatSession = { kind: 'chat' as const, id: 'chat-session' }

    expect(
      resolveSidebarSessionPane({
        activePageDefinition: {},
        pageGateContext: { debugFeaturesEnabled: false },
        sessions: [chatSession],
      })
    ).toEqual({
      visible: true,
      mode: 'chat',
      sessions: [chatSession],
    })
  })

  test('keeps using the current page session kind when one is declared', () => {
    const chatSession = { kind: 'chat' as const, id: 'chat-session' }

    expect(
      resolveSidebarSessionPane({
        activePageDefinition: { sessionKind: 'chat' },
        pageGateContext: { debugFeaturesEnabled: false },
        sessions: [chatSession],
      })
    ).toEqual({
      visible: true,
      mode: 'chat',
      sessions: [chatSession],
    })
  })

  test('hides scoped workbench folders from the global chat sidebar', () => {
    expect(
      isSidebarSessionFolderGroupVisibleInGlobalPane(
        group({
          surfaceScope: {
            surface: 'workbench',
            projectRoot: '/Users/mac/WebstormProjects/OpenWorld',
          },
        })
      )
    ).toBe(false)
  })

  test('hides invalid unscoped single-project folders', () => {
    expect(
      isSidebarSessionFolderGroupVisibleInGlobalPane(
        group({
          folderTitle: 'OpenWorld',
          members: [
            {
              workspaceRoot: '/Users/mac/WebstormProjects/OpenWorld',
              workspaceTitle: 'OpenWorld',
            },
          ],
        })
      )
    ).toBe(false)
  })

  test('keeps normal global chat folders visible', () => {
    expect(
      isSidebarSessionFolderGroupVisibleInGlobalPane(
        group({
          folderTitle: '',
          members: [
            {
              workspaceRoot: '/Users/mac/WebstormProjects/OpenWorld',
              workspaceTitle: 'OpenWorld',
            },
          ],
        })
      )
    ).toBe(true)
  })

  test('keeps multi-workspace global chat folders visible', () => {
    expect(
      isSidebarSessionFolderGroupVisibleInGlobalPane(
        group({
          folderTitle: '看下我当前电脑上都有哪些什么',
          members: [
            {
              workspaceRoot: null,
              workspaceTitle: '日常任务',
            },
            {
              workspaceRoot: '/Users/mac/WebstormProjects/OpenWorld',
              workspaceTitle: 'OpenWorld',
            },
          ],
        })
      )
    ).toBe(true)
  })
})
