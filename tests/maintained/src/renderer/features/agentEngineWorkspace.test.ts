import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../src/shared/capabilities/DesktopCapabilityScopes'
import { AgentEnginesModId } from '../../../../../src/mods/agent-engines/identity'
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
  void test('uses the Agent Engines Mod as its only entry gate', () => {
    assert.deepEqual(getSpaceDescriptor(WorkspaceSpaceKind.Engine).runtimeGate, {
      kind: 'agent-mod',
      modId: AgentEnginesModId,
      settingsPath: 'Mods → 开发引擎',
      settingsCommand: 'node scripts/tools/velar-hooks.mjs navigate --page mods',
    })
  })

  void test('keeps the fifth segment absent by default and adds it with one creation action', () => {
    const baseInput = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
      enterableSpaces: [
        WorkspaceSpaceKind.System,
        WorkspaceSpaceKind.Project,
        WorkspaceSpaceKind.Browser,
      ],
    }
    assert.deepEqual(
      resolveChatSpaceSwitcherItems(baseInput).map((item) => item.space),
      [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project, WorkspaceSpaceKind.Browser]
    )

    const enabledInput = {
      ...baseInput,
      enterableSpaces: [...baseInput.enterableSpaces, WorkspaceSpaceKind.Engine],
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
