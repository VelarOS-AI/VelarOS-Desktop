import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../src/shared/capabilities/DesktopCapabilityScopes'
import { getSpaceDescriptor } from '../../../../../src/shared/capabilities/DesktopCapabilityScopeDescriptors'
import { getWorkspaceSpaceDescriptor } from '../../../../../src/renderer/src/components/business/workspace/workspaceSpaceDescriptors'
import {
  getAgentEnginePluginId,
  listAvailableAgentEnginePluginContributions,
} from '../../../../../src/agent-engines/shared/pluginContributions'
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
    assert.equal(getSpaceDescriptor(WorkspaceSpaceKind.Engine).availability, 'gated')
  })

  void test('maps SDK plugins to engines without treating the web bridge as a runtime', () => {
    assert.equal(getAgentEnginePluginId('claude-code'), 'claude-agent')
    assert.equal(getAgentEnginePluginId('codex'), 'codex-agent')
    assert.deepEqual(listAvailableAgentEnginePluginContributions(new Set(['chatgpt'])), [])
  })

  void test('keeps an existing engine workspace visible without exposing a generic add action', () => {
    const baseInput = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
      enterableSpaces: [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project],
      currentSession: {
        id: 'engine-session',
        kind: 'chat' as const,
        space: WorkspaceSpaceKind.Engine,
        projectRef: '/project',
        workspaceContexts: [
          {
            id: 'engine-session',
            space: WorkspaceSpaceKind.Engine,
            title: 'ChatGPT',
            rootPath: '/project',
            browserSiteUrl: null,
          },
        ],
      },
    }
    assert.deepEqual(
      resolveChatSpaceSwitcherItems(baseInput).map((item) => item.space),
      [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project, WorkspaceSpaceKind.Engine]
    )

    const engineActions = resolveChatSpaceSwitcherMenuActions(baseInput).filter(
      (action) => action.space === WorkspaceSpaceKind.Engine
    )
    assert.deepEqual(
      engineActions.map((action) => action.kind),
      ['project-root']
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
