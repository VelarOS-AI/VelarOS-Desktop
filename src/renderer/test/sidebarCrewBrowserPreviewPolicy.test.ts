import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  resolveSidebarCrewBrowserPreviewTarget,
  type SidebarCrewAgentRunGroup,
} from '../src/utils/app/sidebarSessionPane.utils'

function createBrowserGroup(parentCrewSessionId: string): SidebarCrewAgentRunGroup {
  return {
    parentCrewSessionId,
    instanceId: 'browser-lane',
    spaceKind: WorkspaceSpaceKind.Browser,
    workspaceRoot: null,
    runs: [
      {
        runId: 'run-1',
        parentCrewSessionId,
        instanceId: 'browser-lane',
        laneSourceSessionId: `${parentCrewSessionId}:lane`,
        runKind: 'background',
        spaceKind: WorkspaceSpaceKind.Browser,
        workspaceRoot: null,
        title: 'Browser lane',
        runStatus: 'running',
        lastEnvelopeStatus: 'running',
        createdAt: 1,
        updatedAt: 1,
        transcriptRef: 'transcript',
        debugRef: 'debug',
        artifactRefs: [],
      },
    ],
  }
}

void describe('sidebar browser preview policy', () => {
  void test('never exposes picture-in-picture for scheduled-task sessions', () => {
    assert.equal(
      resolveSidebarCrewBrowserPreviewTarget(createBrowserGroup('scheduled-task:task-1')),
      null
    )
  })

  void test('keeps ordinary browser crew lanes eligible', () => {
    assert.ok(resolveSidebarCrewBrowserPreviewTarget(createBrowserGroup('chat-session-1')))
  })
})
