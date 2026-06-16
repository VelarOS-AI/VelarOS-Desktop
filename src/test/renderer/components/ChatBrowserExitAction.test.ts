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

test('browser exit action renders after injected toolbar actions', () => {
  const browserSurface = readRendererFile('features/chat/surfaces/ChatBrowserStageSurface.tsx')
  const browserHeader = readRendererFile('components/chat/browser/chrome/BrowserHeaderControls.tsx')
  const chromeActions = browserHeader.match(
    /<div className=\{styles\.chromeActions\}>(?<body>[\s\S]*?)<\/div>/u
  )?.groups?.body

  assert.ok(chromeActions)
  assert.match(browserSurface, /const browserHeaderTrailingActions = optionalWhenLazy/u)
  assert.match(browserSurface, /\{stageToolbarSlot\}[\s\S]*\{topBarControls\}/u)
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
