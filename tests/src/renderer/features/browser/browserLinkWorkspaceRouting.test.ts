/// <reference types="bun-types/html-rewriter" />
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mock, spyOn } from 'bun:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { resolveBrowserLinkWorkspaceAction } from '../../../../../src/renderer/src/features/browser/browserLinkWorkspaceRouting'
import { shouldPresentBrowserWorkspaceStage } from '../../../../../src/renderer/src/features/browser/browserWorkspacePresentation'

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

  void test('restores the browser stage from the persisted resource view', () => {
    const person = { personId: 'person', space: WorkspaceSpaceKind.System } as const
    assert.equal(shouldPresentBrowserWorkspaceStage({ ...person, resourceView: 'browser' }), true)
    assert.equal(shouldPresentBrowserWorkspaceStage({ ...person, resourceView: 'files' }), false)
    assert.equal(
      shouldPresentBrowserWorkspaceStage({
        personId: null,
        space: WorkspaceSpaceKind.Browser,
        resourceView: 'files',
      }),
      true
    )
    assert.equal(
      shouldPresentBrowserWorkspaceStage({
        personId: null,
        space: WorkspaceSpaceKind.Project,
        resourceView: 'browser',
      }),
      false
    )
  })

  void test('opens the browser view from files without creating a workspace', () => {
    assert.deepEqual(
      resolveBrowserLinkWorkspaceAction({
        currentView: 'files',
        targetUrl: 'https://github.com/trending',
      }),
      { kind: 'open-browser', url: 'https://github.com/trending' }
    )
  })

  void test('navigates the current browser view and ignores the same page', () => {
    assert.deepEqual(
      resolveBrowserLinkWorkspaceAction({
        currentView: 'browser',
        currentUrl: 'https://github.com/trending',
        targetUrl: 'https://github.com/openai',
      }),
      { kind: 'navigate-current', url: 'https://github.com/openai' }
    )
    assert.deepEqual(
      resolveBrowserLinkWorkspaceAction({
        currentView: 'browser',
        currentUrl: 'https://github.com/trending',
        targetUrl: 'https://github.com/trending',
      }),
      { kind: 'ignore' }
    )
  })
})
