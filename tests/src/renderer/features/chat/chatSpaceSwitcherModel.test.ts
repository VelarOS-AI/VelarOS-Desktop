import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from '../../../../../src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'
import { createFreshFolder } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { selectOrCreateFolderMemberSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { getSelectedChatSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionSelection.pure'
import { spaceRegistry } from '../../../../../src/shared/capabilities/DesktopCapabilityScopeDescriptors'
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
  void test('同根的 Feature 工作区不会复用其他空间的未绑定项目成员', () => {
    const id = 'feature:review'
    const release = spaceRegistry.register({
      ...spaceRegistry.get('project'),
      id,
      defaultForBinding: false,
    })
    try {
      const { folder, session } = createFreshFolder({ space: 'project' })
      const initial = { folders: [folder], sessions: [session], activeFolderId: folder.id }
      const state = selectOrCreateFolderMemberSession(initial, folder.id, {
        space: id,
        projectRef: '/project',
      })
      assert.equal(getSelectedChatSession(state)!.space, id)
      assert.notEqual(getSelectedChatSession(state)!.id, session.id)
      assert.equal(state.sessions.find((item) => item.id === session.id)!.rootPath, null)
    } finally {
      release()
    }
  })
  void test('Feature 注册的工作区拥有独立快捷入口，切换时保留成员身份', () => {
    const id = 'feature:research'
    const release = spaceRegistry.register({
      ...spaceRegistry.get(WorkspaceSpaceKind.System),
      id,
      defaultForBinding: false,
      text: { labelKey: '研究', hintKey: '收集和核实资料', startTitleKey: '研究任务' },
      environment: { modules: [], instructions: '围绕研究任务工作。' },
    })
    try {
      const input = {
        t: (key: string) => key,
        workspace: BaseWorkspace,
        currentSession: {
          id: 'research-session',
          kind: 'chat' as const,
          space: id,
          projectRef: null,
          workspaceContexts: [
            {
              id: 'research-session',
              space: id,
              title: '本次研究',
              rootPath: null,
              browserSiteUrl: null,
            },
          ],
        },
      }
      const item = resolveChatSpaceSwitcherItems(input).find((entry) => entry.space === id)!
      assert.equal(item.label, '研究')
      assert.equal(item.active, true)
      assert.equal(item.targetContextId, 'research-session')
      assert.equal(
        resolveChatSpaceSwitcherItems(input).find((entry) => entry.space === 'system')!.active,
        false
      )
      assert.deepEqual(
        resolveChatSpaceSwitcherMenuActions(input)
          .filter((entry) => entry.space === id)
          .map((entry) => entry.kind),
        ['system', 'add-system']
      )
    } finally {
      release()
    }
    assert.equal(
      resolveChatSpaceSwitcherItems({ t: (key: string) => key, workspace: BaseWorkspace }).some(
        (item) => item.space === id
      ),
      false
    )
  })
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
