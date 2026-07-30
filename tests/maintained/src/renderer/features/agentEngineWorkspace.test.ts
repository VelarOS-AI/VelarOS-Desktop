import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../apps/desktop/src/shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceDescriptor } from '../../../../../apps/desktop/src/renderer/src/components/business/workspace/workspaceSpaceDescriptors'
import {
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from '../../../../../apps/desktop/src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'

const BaseWorkspace = {
  activeBrowserSiteContext: null,
  activeRootEntry: null,
  browserSiteUrls: [],
  isBrowserStartPageActive: false,
  isMutating: false,
  isSystemWorkspaceActive: true,
  workspaceRoots: [],
}

void describe('external agent engine workspace gate', () => {
  void test('keeps the fifth segment absent by default and adds it with one creation action', () => {
    const baseInput = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
    }
    assert.deepEqual(
      resolveChatSpaceSwitcherItems(baseInput).map((item) => item.space),
      [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project, WorkspaceSpaceKind.Browser]
    )

    const enabledInput = {
      ...baseInput,
      enabledGatedSpaces: [WorkspaceSpaceKind.Engine],
    }
    assert.deepEqual(
      resolveChatSpaceSwitcherItems(enabledInput).map((item) => item.space),
      [
        WorkspaceSpaceKind.System,
        WorkspaceSpaceKind.Project,
        WorkspaceSpaceKind.Browser,
        WorkspaceSpaceKind.Engine,
      ]
    )
    const engineActions = resolveChatSpaceSwitcherMenuActions(enabledInput).filter(
      (action) => action.space === WorkspaceSpaceKind.Engine
    )
    assert.deepEqual(engineActions.map((action) => action.kind), ['add-engine'])
    assert.equal(
      getWorkspaceSpaceDescriptor(WorkspaceSpaceKind.Engine).supportsGoalMode,
      false
    )
  })
})
