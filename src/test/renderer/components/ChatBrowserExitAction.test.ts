/**
 * @test-meta
 * title: 浏览器工作区退出按钮
 * summary: 渲染层 · 浏览器工作区：验证退出按钮位于整条工具栏最右，并默认退回占位页。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('browser header keeps browser actions before exit and sends global controls to the top bar', () => {
  const browserSurface = readRendererFile('features/chat/surfaces/ChatBrowserStageSurface.tsx')
  const browserHeader = readRendererFile('components/chat/browser/chrome/BrowserHeaderControls.tsx')
  const chromeActions = browserHeader.match(
    /<div className=\{styles\.chromeActions\}>(?<body>[\s\S]*?)<\/div>/u
  )?.groups?.body

  assert.ok(chromeActions)
  assert.match(browserSurface, /const browserHeaderTrailingActions = optionalWhenLazy/u)
  assert.match(browserSurface, /import \{ createPortal \} from 'react-dom'/u)
  assert.match(browserSurface, /ChatWorkspaceStageTopBarControlsId/u)
  assert.match(browserSurface, /setTopBarControlsHost\(document\.getElementById\(ChatWorkspaceStageTopBarControlsId\)\)/u)
  assert.match(browserSurface, /createPortal\(topBarControls, topBarControlsHost\)/u)
  assert.match(browserSurface, /const browserHeaderTrailingActions = optionalWhenLazy\(isBrowserLayoutActive, \(\) => \(\s*<>\{stageToolbarSlot\}<\/>\s*\)\)/u)
  assert.doesNotMatch(browserSurface, /\{stageToolbarSlot\}[\s\S]*\{topBarControls\}/u)
  assert.match(browserSurface, /trailingActions=\{browserHeaderTrailingActions\}/u)
  assert.doesNotMatch(browserSurface, /\{browserHeaderControls\}\s*\{stageToolbarSlot\}/u)
  assert.match(browserHeader, /trailingActions\?: ReactNode/u)
  assert.ok(
    chromeActions.indexOf('{trailingActions}') < chromeActions.indexOf("label={t('browser.exit')}"),
    'exit action should render after injected browser toolbar actions'
  )
})

test('browser exit action returns to placeholder instead of creating a system workspace', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const pageSurface = readRendererFile('features/chat/hooks/useChatPageSurface/index.ts')
  const browserSurface = readRendererFile('features/chat/surfaces/ChatBrowserStageSurface.tsx')
  const browserHeader = readRendererFile('components/chat/browser/chrome/BrowserHeaderControls.tsx')
  const exitLabelIndex = browserHeader.indexOf("label={t('browser.exit')}")
  const exitButton = exitLabelIndex >= 0
    ? browserHeader.slice(
        Math.max(0, browserHeader.lastIndexOf('<IconButton', exitLabelIndex)),
        browserHeader.indexOf('</IconButton>', exitLabelIndex)
      )
    : ''

  assert.ok(exitButton)
  assert.match(pageSurface, /clearActiveSessionSelection:\s*chatContext\.chatRuntime\.clearActiveSessionSelection/u)
  assert.match(chatPage, /const handleExitBrowserWorkspace = useMemoizedFn\(async \(\): Promise<void> => \{/u)
  assert.match(chatPage, /onCloseBrowserStartPage\?\.\(\)/u)
  assert.match(
    chatPage,
    /if \(browserWorkspace\.browserContext\) \{\s*await browserWorkspace\.openBrowserHome\(\)\s*\}/u
  )
  assert.match(chatPage, /workspace\.clearActiveSessionSelection\(\)/u)
  assert.doesNotMatch(chatPage, /selectOrCreateSystemWorkspaceContext/u)
  assert.doesNotMatch(chatPage, /setSystemWorkspaceActive/u)
  assert.match(chatPage, /onExitBrowserWorkspace=\{handleExitBrowserWorkspace\}/u)
  assert.match(browserSurface, /onExitBrowserWorkspace\?: \(\) => Promise<void> \| void/u)
  assert.match(browserHeader, /const canExitBrowserWorkspace = !!onExitBrowserWorkspace \|\| !!browserContext/u)
  assert.match(exitButton, /disabled=\{isExiting \|\| !canExitBrowserWorkspace\}/u)
  assert.doesNotMatch(exitButton, /disabled=\{!browserContext \|\| isExiting\}/u)
})

test('closing the browser workspace also exits browser layout mode and reopens the sidebar', () => {
  const app = readRendererFile('App.tsx')

  assert.match(
    app,
    /const closeBrowserStartPage = useCallback\(\(\): void => \{\s*setBrowserStartPageActive\(false\)\s*setBrowserLayoutActive\(false\)\s*browserLayoutWasActiveRef\.current = false\s*setSidebarCollapsed\(false\)\s*\}, \[setSidebarCollapsed\]\)/u
  )
})

test('opening the browser start page first selects the browser workspace context', () => {
  const app = readRendererFile('App.tsx')

  assert.match(app, /selectOrCreateActiveSessionBrowserWorkspaceContext/u)
  assert.match(
    app,
    /const openBrowserStartPage = useCallback\(\(\): void => \{\s*if \(!chatShellActions\.selectOrCreateActiveSessionBrowserWorkspaceContext\(\)\) return\s*setBrowserStartPageActive\(true\)\s*\}, \[chatShellActions(?:\.selectOrCreateActiveSessionBrowserWorkspaceContext)?\]\)/u
  )
})


test('browser layout keeps workspace dock switching visible while a run is active', () => {
  const controls = readRendererFile('features/chat/surfaces/ChatTopBarControls.tsx')

  assert.match(controls, /region === 'dock'/u)
  assert.match(controls, /<ChatSpaceSwitcher[\s\S]*variant="dock"/u)
  assert.doesNotMatch(controls, /renderWorkspaceContextSwitcher/u)
  assert.doesNotMatch(controls, /LazyChatSessionBranchTopBarControl/u)
})

test('workspace dock switching is not locked by the active chat run state', () => {
  const controls = readRendererFile('features/chat/surfaces/ChatTopBarControls.tsx')

  assert.match(controls, /<ChatSpaceSwitcher[\s\S]*readOnly=\{false\}/u)
  assert.doesNotMatch(controls, /<ChatSpaceSwitcher[\s\S]*readOnly=\{isWorkspaceSwitchLocked\}/u)
})

test('conversation body remount key is scoped to the active workspace context', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')

  assert.match(
    chatPage,
    /const scopedConversationRefreshKey = \[\s*conversationRefreshKey,\s*conversation\.conversationState\.activeMemberSessionId,\s*\]\.join\(':workspace:'\)/u
  )
  assert.match(chatPage, /conversationRefreshKey=\{scopedConversationRefreshKey\}/u)
})

test('transcript window state resets per session (member=session)', () => {
  const transcriptWindow = readRendererFile(
    'hooks/chat/conversation/useChatTranscriptWindow.ts'
  )

  // v5：会话即工作区，transcript 窗口 scope key 就是 sessionId。
  assert.doesNotMatch(transcriptWindow, /workspaceContextId/u)
  assert.match(transcriptWindow, /const transcriptWindowScopeKey = sessionId/u)
  assert.match(transcriptWindow, /\}, \[transcriptWindowScopeKey\]\)/u)
})


test('browser surface URL opens are routed through browser workspace context selection', () => {
  const pageSurface = readRendererFile('features/chat/hooks/useChatPageSurface/index.ts')
  const workspaceBrowserSlice = readRendererFile(
    'features/chat/hooks/useChatPageSurface/useChatPageWorkspaceBrowserSlice.ts'
  )

  assert.match(
    pageSurface,
    /selectOrCreateBrowserWorkspaceContext:\s*chatContext\.chatRuntime\.selectOrCreateActiveSessionBrowserWorkspaceContext/u
  )
  assert.match(workspaceBrowserSlice, /selectOrCreateBrowserWorkspaceContext\?:/u)
  assert.match(
    workspaceBrowserSlice,
    /const enterBrowserWorkspaceSite = useCallback\([\s\S]*selectOrCreateBrowserWorkspaceContext\?\.\(url\)[\s\S]*await enterBrowserSite\(url\)/u
  )
  assert.match(workspaceBrowserSlice, /enterBrowserSite:\s*enterBrowserWorkspaceSite/u)
})
