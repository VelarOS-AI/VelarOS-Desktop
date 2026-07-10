import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  resolveSidebarCrewBrowserPreviewTarget,
  type SidebarCrewAgentRunGroup,
  type SidebarCrewAgentRunRecord,
} from '../../../src/renderer/src/utils/app/sidebarSessionPane.utils'

function run(overrides: Partial<SidebarCrewAgentRunRecord> = {}): SidebarCrewAgentRunRecord {
  return {
    runId: 'run-1',
    parentCrewSessionId: 'chat-1',
    instanceId: 'browser-1',
    laneSourceSessionId: 'chat-1:workspace-lane:browser-1',
    runKind: 'background',
    spaceKind: WorkspaceSpaceKind.Browser,
    workspaceRoot: '/tmp/browser-workspace',
    title: 'Observe checkout flow',
    runStatus: 'running',
    lastEnvelopeStatus: 'running',
    createdAt: 1,
    updatedAt: 1,
    transcriptRef: 'chat-session:lane',
    debugRef: 'chat-debug:lane',
    artifactRefs: [],
    ...overrides,
  }
}

function group(overrides: Partial<SidebarCrewAgentRunGroup> = {}): SidebarCrewAgentRunGroup {
  return {
    parentCrewSessionId: 'chat-1',
    instanceId: 'browser-1',
    spaceKind: WorkspaceSpaceKind.Browser,
    workspaceRoot: '/tmp/browser-workspace',
    runs: [run()],
    ...overrides,
  }
}

describe('sidebar crew browser preview target', () => {
  test('builds the preview target from the latest browser lane run', () => {
    const target = resolveSidebarCrewBrowserPreviewTarget(
      group({
        runs: [
          run(),
          run({
            runId: 'run-2',
            laneSourceSessionId: 'chat-1:workspace-lane:browser-1:next',
            title: 'Continue checkout flow',
            createdAt: 2,
          }),
        ],
      })
    )

    expect(target).toEqual({
      parentCrewSessionId: 'chat-1',
      instanceId: 'browser-1',
      title: 'Continue checkout flow',
      running: true,
    })
  })

  test('does not expose picture-in-picture for non-browser lanes', () => {
    expect(
      resolveSidebarCrewBrowserPreviewTarget(
        group({
          instanceId: 'project-2',
          spaceKind: WorkspaceSpaceKind.Project,
          runs: [
            run({
              instanceId: 'project-2',
              spaceKind: WorkspaceSpaceKind.Project,
            }),
          ],
        })
      )
    ).toBeNull()
  })

  test('does not expose a browser lane without a runtime session id', () => {
    expect(
      resolveSidebarCrewBrowserPreviewTarget(group({ runs: [run({ laneSourceSessionId: '   ' })] }))
    ).toBeNull()
  })
})
