import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from '../../../../../src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'
import { WorkspaceSpaceKind } from '../../../../../src/shared/capabilities/DesktopCapabilityScopes'

const BaseWorkspace = {
  activeBrowserSiteContext: null,
  activeRootEntry: null,
  browserSiteUrls: [],
  isBrowserStartPageActive: false,
  isMutating: false,
  isSystemWorkspaceActive: true,
  projectRoots: [],
}

void describe('chat space switcher model', () => {
  void test('offers every space with one add action each', () => {
    const input = { t: (key: string) => key, workspace: BaseWorkspace }
    assert.deepEqual(
      resolveChatSpaceSwitcherItems(input).map((item) => item.space),
      [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project, WorkspaceSpaceKind.Browser]
    )
    assert.deepEqual(
      resolveChatSpaceSwitcherMenuActions(input).map((action) => action.kind),
      ['add-system', 'add-browser', 'add-project']
    )
  })

  void test('lists an existing browser workspace before the add action of its space', () => {
    const input = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
      currentSession: {
        id: 'browser-session',
        kind: 'chat' as const,
        space: WorkspaceSpaceKind.Browser,
        projectRef: null,
        workspaceContexts: [
          {
            id: 'browser-session',
            space: WorkspaceSpaceKind.Browser,
            title: 'Example',
            rootPath: null,
            browserSiteUrl: 'https://example.com',
          },
        ],
      },
    }
    assert.deepEqual(
      resolveChatSpaceSwitcherMenuActions(input)
        .filter((action) => action.space === WorkspaceSpaceKind.Browser)
        .map((action) => [action.kind, action.label]),
      [
        ['browser-site', 'Example'],
        ['add-browser', 'workspace.add'],
      ]
    )
  })
})
