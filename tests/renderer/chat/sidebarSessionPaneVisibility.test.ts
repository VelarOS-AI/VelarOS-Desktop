import { describe, expect, test } from 'bun:test'

import {
  isSidebarSessionFolderGroupVisibleInGlobalPane,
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
