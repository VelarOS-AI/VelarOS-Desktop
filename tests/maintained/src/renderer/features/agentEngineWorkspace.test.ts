import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../src/shared/capabilities/DesktopCapabilityScopes'
import { getSpaceDescriptor } from '../../../../../src/shared/capabilities/DesktopCapabilityScopeDescriptors'
import { getWorkspaceSpaceDescriptor } from '../../../../../src/renderer/src/components/business/workspace/workspaceSpaceDescriptors'
import {
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from '../../../../../src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'

const BaseWorkspace = {
  activeBrowserSiteContext: null,
  activeRootEntry: null,
  browserSiteUrls: [],
  isBrowserStartPageActive: false,
  isMutating: false,
  isSystemWorkspaceActive: true,
  projectRoots: [],
}

void describe('external agent engine workspace gate', () => {
  void test('keeps the host workspace independent from plugin lifecycle', () => {
    assert.equal(getSpaceDescriptor(WorkspaceSpaceKind.Engine).runtimeGate, null)
  })

  void test('adds the engine workspace with one creation action', () => {
    const baseInput = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
      enterableSpaces: [
        WorkspaceSpaceKind.System,
        WorkspaceSpaceKind.Project,
        WorkspaceSpaceKind.Browser,
        WorkspaceSpaceKind.Engine,
      ],
    }
    assert.deepEqual(
      resolveChatSpaceSwitcherItems(baseInput).map((item) => item.space),
      [
        WorkspaceSpaceKind.System,
        WorkspaceSpaceKind.Project,
        WorkspaceSpaceKind.Browser,
        WorkspaceSpaceKind.Engine,
      ]
    )

    const engineActions = resolveChatSpaceSwitcherMenuActions(baseInput).filter(
      (action) => action.space === WorkspaceSpaceKind.Engine
    )
    assert.deepEqual(
      engineActions.map((action) => action.kind),
      ['add-engine']
    )
    assert.equal(getWorkspaceSpaceDescriptor(WorkspaceSpaceKind.Engine).supportsGoalMode, false)
  })

  void test('removes base workspace segments and add actions when their Mods are inactive', () => {
    const input = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
      enterableSpaces: [WorkspaceSpaceKind.Project],
    }
    assert.deepEqual(
      resolveChatSpaceSwitcherItems(input).map((item) => item.space),
      [WorkspaceSpaceKind.Project]
    )
    assert.deepEqual(
      resolveChatSpaceSwitcherMenuActions(input).map((action) => action.kind),
      ['add-project']
    )
  })
})
