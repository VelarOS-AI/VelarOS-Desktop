import { describe, expect, test } from 'bun:test'

import {
  getMostRecentlyUpdatedWorkbenchProjectChatGroup,
  isWorkbenchProjectChatGroup,
  type WorkbenchProjectChatGroupCandidate,
} from '../../../src/renderer/src/features/workbench/models/chat/workbenchChatSessionGroups'

function group(
  overrides: Partial<WorkbenchProjectChatGroupCandidate>
): WorkbenchProjectChatGroupCandidate {
  return {
    kind: 'chat',
    surfaceScope: null,
    members: [],
    updatedAt: 0,
    ...overrides,
  }
}

describe('workbench chat session groups', () => {
  test('treats scoped workbench project folders as project candidates', () => {
    const projectRoot = '/Users/mac/WebstormProjects/OpenWorld'

    expect(
      isWorkbenchProjectChatGroup(
        group({
          surfaceScope: {
            surface: 'workbench',
            projectRoot,
          },
          members: [
            {
              workspaceRoot: projectRoot,
            },
          ],
        }),
        projectRoot
      )
    ).toBe(true)
  })

  test('rejects unscoped project-root folders instead of restoring bad workbench data', () => {
    const projectRoot = '/Users/mac/WebstormProjects/OpenWorld'

    expect(
      isWorkbenchProjectChatGroup(
        group({
          members: [
            {
              workspaceRoot: projectRoot,
            },
          ],
        }),
        projectRoot
      )
    ).toBe(false)
  })

  test('still rejects unscoped sessions for other project roots', () => {
    expect(
      isWorkbenchProjectChatGroup(
        group({
          members: [
            {
              workspaceRoot: '/Users/mac/WebstormProjects/AirJelly',
            },
          ],
        }),
        '/Users/mac/WebstormProjects/OpenWorld'
      )
    ).toBe(false)
  })

  test('selects the most recently updated project candidate', () => {
    const older = group({
      updatedAt: 10,
      members: [
        {
          updatedAt: 15,
          workspaceRoot: '/Users/mac/WebstormProjects/OpenWorld',
        },
      ],
    })
    const newer = group({
      updatedAt: 20,
      members: [
        {
          updatedAt: 90,
          workspaceRoot: '/Users/mac/WebstormProjects/OpenWorld',
        },
      ],
    })

    expect(getMostRecentlyUpdatedWorkbenchProjectChatGroup([older, newer])).toBe(newer)
  })
})
