/**
 * @test-meta
 * title: 浏览器工作区右侧面板布局
 * summary: 渲染层 · 浏览器工作区：验证调试面板独占右侧栏，并让浏览器主界面按项目工作区语义被挤窄。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { computeChatBrowserWindowLayout } from '../../../../renderer/src/features/chat/surfaces/computeChatBrowserWindowLayout'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('debug pane takes the browser workspace right rail instead of linked chat', () => {
  const layout = computeChatBrowserWindowLayout({
    isBrowserLayoutActive: true,
    browserChatPopoutOpen: false,
    showSessionTransition: false,
    hasDebugPane: true,
  })

  assert.equal(layout.showBrowserSidePane, false)
})

test('browser debug pane squeezes the stage instead of triggering viewport fit scaling', () => {
  const source = readRendererFile('features/chat/surfaces/ChatBrowserStageSurface.tsx')

  assert.match(source, /const shouldFitBrowserViewportWidth =/u)
  assert.match(source, /!debugPane[\s\S]*showBrowserSidePane/u)
  assert.match(source, /fitViewportWidth=\{shouldFitBrowserViewportWidth\}/u)
  assert.doesNotMatch(source, /fitViewportWidth=\{hasInlineRightPane \|\| artifactsPanelOpen\}/u)
})
