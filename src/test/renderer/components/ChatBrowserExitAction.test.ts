/**
 * @test-meta
 * title: 浏览器工作区退出按钮
 * summary: 渲染层 · 浏览器工作区：验证退出按钮位于整条工具栏最右，并默认可退回系统工作区。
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

test('browser exit action defaults to system workspace instead of requiring a page context', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const pageSurface = readRendererFile('features/chat/hooks/useChatPageSurface/index.ts')
  const workspaceBrowserSlice = readRendererFile(
    'features/chat/hooks/useChatPageSurface/useChatPageWorkspaceBrowserSlice.ts'
  )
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
  assert.match(workspaceBrowserSlice, /setSystemWorkspaceActive:/u)
  assert.match(pageSurface, /setSystemWorkspaceActive: workspaceBrowser\.setSystemWorkspaceActive/u)
  assert.match(chatPage, /const handleExitBrowserWorkspace = useMemoizedFn\(async \(\): Promise<void> => \{/u)
  assert.match(chatPage, /onCloseBrowserStartPage\?\.\(\)/u)
  assert.match(chatPage, /await workspace\.setSystemWorkspaceActive\(\)/u)
  assert.match(chatPage, /onExitBrowserWorkspace=\{handleExitBrowserWorkspace\}/u)
  assert.match(browserSurface, /onExitBrowserWorkspace\?: \(\) => Promise<void> \| void/u)
  assert.match(browserHeader, /const canExitBrowserWorkspace = !!onExitBrowserWorkspace \|\| !!browserContext/u)
  assert.match(exitButton, /disabled=\{isExiting \|\| !canExitBrowserWorkspace\}/u)
  assert.doesNotMatch(exitButton, /disabled=\{!browserContext \|\| isExiting\}/u)
})

test('closing the browser workspace also exits browser layout mode', () => {
  const app = readRendererFile('App.tsx')

  assert.match(
    app,
    /const closeBrowserStartPage = useCallback\(\(\): void => \{\s*setBrowserStartPageActive\(false\)\s*setBrowserLayoutActive\(false\)\s*browserLayoutWasActiveRef\.current = false\s*\}, \[\]\)/u
  )
})

test('opening the browser start page first selects the browser workspace context', () => {
  const app = readRendererFile('App.tsx')

  assert.match(app, /selectOrCreateActiveSessionBrowserWorkspaceContext/u)
  assert.match(
    app,
    /const openBrowserStartPage = useCallback\(\(\): void => \{\s*if \(!selectOrCreateActiveSessionBrowserWorkspaceContext\(\)\) return\s*setBrowserStartPageActive\(true\)\s*\}, \[selectOrCreateActiveSessionBrowserWorkspaceContext\]\)/u
  )
})

test('workspace dock remains available when any workspace context has content', () => {
  const app = readRendererFile('App.tsx')

  assert.match(app, /const hasStartedChatSession = hasSessionOrWorkspaceContextMessages\(currentSession\)/u)
  assert.match(
    app,
    /function hasSessionOrWorkspaceContextMessages\(\s*session: Pick<[\s\S]*workspaceContexts[\s\S]*\): boolean/u
  )
  assert.doesNotMatch(
    app,
    /const hasStartedChatSession =\s*!currentSession\.messages\.isEmpty \|\| \(currentSession\.messagePaging\?\.totalCount \?\? 0\) > 0/u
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
    /const scopedConversationRefreshKey = \[\s*conversationRefreshKey,\s*conversation\.conversationState\.activeWorkspaceContextId,\s*\]\.join\(':workspace:'\)/u
  )
  assert.match(chatPage, /conversationRefreshKey=\{scopedConversationRefreshKey\}/u)
})

test('transcript window state resets per workspace context', () => {
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')
  const transcriptWindow = readRendererFile(
    'hooks/chat/conversation/useChatTranscriptWindow.ts'
  )

  assert.match(pane, /workspaceContextId:\s*conversation\.activeWorkspaceContextId/u)
  assert.match(transcriptWindow, /workspaceContextId:\s*string/u)
  assert.match(
    transcriptWindow,
    /const transcriptWindowScopeKey = `\$\{sessionId\}:workspace:\$\{workspaceContextId\}`/u
  )
  assert.match(transcriptWindow, /\}, \[transcriptWindowScopeKey\]\)/u)
})

test('workspace browser renderer state is scoped to the active workspace context', () => {
  const pageSurface = readRendererFile('features/chat/hooks/useChatPageSurface/index.ts')
  const workspaceBrowserSlice = readRendererFile(
    'features/chat/hooks/useChatPageSurface/useChatPageWorkspaceBrowserSlice.ts'
  )
  const browserSurface = readRendererFile('hooks/chat/browser/useChatBrowserWorkspaceSurface/index.ts')
  const browserSurfaceTypes = readRendererFile(
    'hooks/chat/browser/useChatBrowserWorkspaceSurface/types.ts'
  )
  const pageStage = readRendererFile('hooks/chat/browser/useBrowserPageStage.ts')
  const pageAttachment = readRendererFile('hooks/chat/browser/useBrowserPageStageAttachment.ts')
  const pageActions = readRendererFile('hooks/chat/browser/useBrowserPageStageActions.ts')

  assert.match(pageSurface, /workspaceContextId:\s*chatContext\.chatRuntime\.currentSession\.activeWorkspaceContextId/u)
  assert.match(workspaceBrowserSlice, /workspaceContextId\?:\s*LooseOptional<string>/u)
  assert.match(workspaceBrowserSlice, /workspaceContextId,/u)
  assert.match(workspaceBrowserSlice, /workspaceContextId,/u)
  assert.match(browserSurfaceTypes, /workspaceContextId\?:\s*LooseOptional<string>/u)
  assert.match(browserSurface, /resolveChatBrowserWorkspaceSurfaceScopeId/u)
  assert.match(
    browserSurface,
    /const browserSurfaceScopeId = resolveChatBrowserWorkspaceSurfaceScopeId\(\s*sessionId,\s*workspaceContextId\s*\)/u
  )
  assert.match(browserSurface, /createChatSessionWebviewPartition\(browserSurfaceScopeId\)/u)
  assert.match(pageStage, /scopeId:\s*string/u)
  assert.match(pageStage, /scopeId,/u)
  assert.match(pageAttachment, /scopeId:\s*string/u)
  assert.match(pageAttachment, /scopeIdRef/u)
  assert.match(pageActions, /scopeId:\s*string/u)
  assert.match(pageActions, /scopeIdRef/u)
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

test('chat page clears local stage selections when the workspace context changes', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')

  assert.match(
    chatPage,
    /useEffect\(\(\) => \{\s*setRequestedWorkspacePath\(null\)\s*setRequestedWorkspaceRootPath\(null\)\s*setRequestedSystemWorkspacePath\(null\)\s*setSelectedWorkerThreadId\(null\)\s*setSelectedRecalledMemory\(null\)\s*\}, \[session\.activeWorkspaceContextId\]\)/u
  )
})
