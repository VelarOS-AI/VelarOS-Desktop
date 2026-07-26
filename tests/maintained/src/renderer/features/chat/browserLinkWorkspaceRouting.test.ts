import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import {
  createFreshFolder,
  getActiveSession,
  selectOrCreateFolderMemberSession,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionState'
import {
  resolveBrowserLinkWorkspaceAction,
  shouldOpenBrowserSideChatInitially,
} from '../../../../../../apps/desktop/src/renderer/src/features/chat/models/browserLinkWorkspaceRouting'
import { shouldPresentBrowserWorkspaceStage } from '../../../../../../apps/desktop/src/renderer/src/features/chat/models/browserWorkspacePresentation'

void describe('browser link workspace routing', () => {
  void test('restores the browser stage from the persisted member space alone', () => {
    assert.equal(shouldPresentBrowserWorkspaceStage(WorkspaceSpaceKind.Browser), true)
    assert.equal(shouldPresentBrowserWorkspaceStage(WorkspaceSpaceKind.System), false)
    assert.equal(shouldPresentBrowserWorkspaceStage(WorkspaceSpaceKind.Project), false)
  })

  void test('creates a browser workspace from system and project workspaces', () => {
    for (const currentSpace of [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project]) {
      assert.deepEqual(
        resolveBrowserLinkWorkspaceAction({
          currentSpace,
          targetUrl: 'https://github.com/trending',
        }),
        { kind: 'create-workspace', url: 'https://github.com/trending' }
      )
    }
  })

  void test('navigates the current browser workspace and ignores the same page', () => {
    assert.deepEqual(
      resolveBrowserLinkWorkspaceAction({
        currentSpace: WorkspaceSpaceKind.Browser,
        currentUrl: 'https://github.com/trending',
        targetUrl: 'https://github.com/openai',
      }),
      { kind: 'navigate-current', url: 'https://github.com/openai' }
    )
    assert.deepEqual(
      resolveBrowserLinkWorkspaceAction({
        currentSpace: WorkspaceSpaceKind.Browser,
        currentUrl: 'https://github.com/trending',
        targetUrl: 'https://github.com/trending',
      }),
      { kind: 'ignore' }
    )
  })

  void test('starts link-created browser workspaces with the side chat hidden', () => {
    assert.equal(
      shouldOpenBrowserSideChatInitially({
        browserSiteUrl: 'https://github.com/trending',
        isLanding: true,
      }),
      false
    )
    assert.equal(
      shouldOpenBrowserSideChatInitially({
        browserSiteUrl: 'https://github.com/trending',
        isLanding: false,
      }),
      true
    )
    assert.equal(shouldOpenBrowserSideChatInitially({ isLanding: true }), true)
  })

  void test('adds every non-browser link as a new member of the current folder', () => {
    const { folder, session } = createFreshFolder({ id: 'current-folder' })
    const initialState = {
      folders: [folder],
      sessions: [session],
      activeFolderId: folder.id,
      surfaceActiveFolderIds: {},
    }
    const first = selectOrCreateFolderMemberSession(initialState, folder.id, {
      space: WorkspaceSpaceKind.Browser,
      browserSiteUrl: 'https://github.com/trending',
      forceNew: true,
    })
    const firstBrowserMember = getActiveSession(first)
    const second = selectOrCreateFolderMemberSession(first, folder.id, {
      space: WorkspaceSpaceKind.Browser,
      browserSiteUrl: 'https://news.ycombinator.com/',
      forceNew: true,
    })
    const secondBrowserMember = getActiveSession(second)

    assert.equal(firstBrowserMember?.folderId, folder.id)
    assert.equal(secondBrowserMember?.folderId, folder.id)
    assert.notEqual(firstBrowserMember?.id, secondBrowserMember?.id)
    assert.equal(secondBrowserMember?.browserSiteUrl, 'https://news.ycombinator.com/')
  })
})
