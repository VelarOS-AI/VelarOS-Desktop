/// <reference types="bun-types/html-rewriter" />
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mock, spyOn } from 'bun:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import {
  resolveBrowserLinkWorkspaceAction,
  shouldOpenBrowserSideChatInitially,
} from '../../../../../src/renderer/src/features/browser/browserLinkWorkspaceRouting'
import { shouldPresentBrowserWorkspaceStage } from '../../../../../src/renderer/src/features/browser/browserWorkspacePresentation'
import { selectOrCreateFolderMemberSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatFolderState'
import { createFreshFolder } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { getSelectedChatSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionSelection.pure'

void describe('browser link workspace routing', () => {
  void test('renders the start search and address controls as one visual input layer', () => {
    const headerSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/browser/chrome/BrowserHeaderControls.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const stageSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/browser/workspace/BrowserWorkspaceStage.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.doesNotMatch(headerSource, /primitives\/forms\/Input/u)
    assert.doesNotMatch(stageSource, /primitives\/forms\/Input/u)
    assert.match(headerSource, /<input\s+ref=\{addressInputRef\}/u)
    assert.match(stageSource, /<input\s+ref=\{startPageInputRef\}/u)
  })

  void test('renders the popup attribute in the initial Electron webview markup', async () => {
    await mock.module(
      '../../../../../src/renderer/src/hooks/app/provider/AppConfigProvider',
      () => ({
        useAppConfig: () => ({ browser: { config: {} } }),
      })
    )
    await mock.module('../../../../../src/renderer/src/i18n/core/I18nContext', () => ({
      useI18n: () => ({ t: (key: string) => key }),
    }))
    await mock.module('../../../../../src/renderer/src/contexts/GlobalMessageContext', () => ({
      useGlobalMessage: () => ({ error: () => undefined }),
    }))
    const { BrowserWorkspaceStage } =
      await import('../../../../../src/renderer/src/features/browser/workspace/BrowserWorkspaceStage')
    const warnings = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const markup = renderToStaticMarkup(
        createElement(BrowserWorkspaceStage, {
          viewportRef: { current: null },
          webviewRef: { current: null },
          webviewPartition: 'persist:popup-regression',
          currentUrl: 'https://example.com',
        })
      )
      let webviewCount = 0
      await new HTMLRewriter()
        .on('webview', {
          element(element) {
            webviewCount += 1
            assert.equal(element.getAttribute('allowpopups'), '')
            assert.equal(element.getAttribute('partition'), 'persist:popup-regression')
            assert.equal(element.getAttribute('src'), 'about:blank')
          },
        })
        .transform(new Response(markup))
        .text()
      assert.equal(webviewCount, 1)
      assert.deepEqual(warnings.mock.calls, [])
    } finally {
      warnings.mockRestore()
    }

    // 服务端初始渲染不会执行 ref 或 effect，属性不能靠 guest 创建后的补写。
    const stageSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/browser/workspace/BrowserWorkspaceStage.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.doesNotMatch(stageSource, /setAttribute\(['"]allowpopups['"]/u)
  })

  void test('does not show an inert scroll navigator button on an empty linked chat', () => {
    const pageSource = readFileSync(
      new URL('../../../../../src/renderer/src/pages/ChatPage.tsx', import.meta.url),
      'utf8'
    )
    const panelSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/chat/surfaces/LinkedChatPanel.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(pageSource, /sideChatNavigatorAvailable=\{!conversation\.isLanding\}/u)
    assert.match(panelSource, /\{navigatorAvailable && \(/u)
  })

  void test('shares the Platform-owned navigator visibility behavior across the side header and pane', () => {
    const storeSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/chat/surfaces/chatScrollNavigatorStore.ts',
        import.meta.url
      ),
      'utf8'
    )
    const panelSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/chat/surfaces/LinkedChatPanel.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const paneSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/chat/surfaces/ChatSessionPaneSurface.tsx',
        import.meta.url
      ),
      'utf8'
    )

    // 侧边聊天的楼层导航默认收起，点头部的开关才出来。
    assert.match(storeSource, /createChatScrollNavigatorVisibilityStore\(true\)/u)
    assert.doesNotMatch(storeSource, /useSyncExternalStore|new Set/u)
    assert.match(
      panelSource,
      /useChatScrollNavigatorHidden\(sideChatScrollNavigatorVisibilityStore\)/u
    )
    assert.match(panelSource, /<ChatScrollNavigatorVisibilityToggle/u)
    assert.match(
      panelSource,
      /onHiddenChange=\{sideChatScrollNavigatorVisibilityStore\.setHidden\}/u
    )
    assert.doesNotMatch(panelSource, /ListMagnifyingGlassIcon/u)
    assert.match(
      paneSource,
      /useChatScrollNavigatorHidden\([\s\S]*sideChatScrollNavigatorVisibilityStore/u
    )
  })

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
    }
    const first = selectOrCreateFolderMemberSession(initialState, folder.id, {
      space: WorkspaceSpaceKind.Browser,
      browserSiteUrl: 'https://github.com/trending',
      forceNew: true,
    })
    const firstBrowserMember = getSelectedChatSession(first)
    const second = selectOrCreateFolderMemberSession(first, folder.id, {
      space: WorkspaceSpaceKind.Browser,
      browserSiteUrl: 'https://news.ycombinator.com/',
      forceNew: true,
    })
    const secondBrowserMember = getSelectedChatSession(second)

    assert.equal(firstBrowserMember?.folderId, folder.id)
    assert.equal(secondBrowserMember?.folderId, folder.id)
    assert.notEqual(firstBrowserMember?.id, secondBrowserMember?.id)
    assert.equal(secondBrowserMember?.browserSiteUrl, 'https://news.ycombinator.com/')
  })
})
