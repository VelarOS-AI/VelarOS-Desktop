import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '../../../../../../src/shared/capabilities/DesktopCapabilityScopes'
import {
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from '../../../../../../src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'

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
  void test('hides the segments and add actions of spaces that cannot be entered', () => {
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

  void test('keeps an existing workspace visible after its space closes, without an add action', () => {
    const input = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
      enterableSpaces: [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project],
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
      resolveChatSpaceSwitcherItems(input).map((item) => item.space),
      [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project, WorkspaceSpaceKind.Browser]
    )
    assert.deepEqual(
      resolveChatSpaceSwitcherMenuActions(input)
        .filter((action) => action.space === WorkspaceSpaceKind.Browser)
        .map((action) => action.kind),
      ['browser-site']
    )
  })
})
