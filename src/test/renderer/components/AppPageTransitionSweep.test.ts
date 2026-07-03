/**
 * @test-meta
 * title: 应用页面切换扫光
 * summary: 渲染层 · 应用外壳：验证页面路由切换时存在一次性扫光过场层。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RootDir = resolve(TestDir, '../../../..')
const AppSourcePath = resolve(RootDir, 'src/renderer/src/App.tsx')
const AppStylesPath = resolve(RootDir, 'src/renderer/src/styles/app/App.module.css')
const ChatChromeStatePath = resolve(
  RootDir,
  'src/renderer/src/hooks/chat/browser/useChatPageChromeState/index.ts'
)
const ChatBrowserStageSurfacePath = resolve(
  RootDir,
  'src/renderer/src/features/chat/surfaces/ChatBrowserStageSurface.tsx'
)
const ChatWindowStylesPath = resolve(
  RootDir,
  'src/renderer/src/styles/components/chat/ChatWindow.module.css'
)

function readFile(path: string): string {
  return readFileSync(path, 'utf8')
}

test('main app renders a keyed sweep layer when the route pathname changes', () => {
  const source = readFile(AppSourcePath)

  assert.match(source, /pageTransitionKey/u)
  assert.match(source, /previousPageTransitionSignalRef/u)
  assert.match(source, /pageTransitionSignal/u)
  assert.match(source, /currentSessionId/u)
  assert.match(source, /setPageTransitionKey\(\(key\) => key \+ 1\)/u)
  assert.match(source, /key=\{pageTransitionKey\}/u)
  assert.match(source, /data-testid="page-transition-sweep"/u)
})

test('chat session changes reuse the app sweep instead of a second chat-window sweep', () => {
  const appSource = readFile(AppSourcePath)
  const chromeStateSource = readFile(ChatChromeStatePath)
  const browserStageSource = readFile(ChatBrowserStageSurfacePath)
  const chatWindowStyles = readFile(ChatWindowStylesPath)

  assert.match(appSource, /isBrowserLayoutCapablePage\s*\?\s*`\$\{location\.pathname\}:\$\{chatShellSession\.currentSessionId\}`/u)
  assert.doesNotMatch(chromeStateSource, /useSessionTransitionReady|showSessionTransition/u)
  assert.doesNotMatch(browserStageSource, /sessionTransitionOverlayClassName/u)
  assert.doesNotMatch(chatWindowStyles, /sessionTransitionOverlay|session-overlay-shine/u)
})

test('page transition sweep styles animate once and respect reduced motion', () => {
  const styles = readFile(AppStylesPath)
  const sweepBeforeStyles = styles.match(/\.pageTransitionSweep::before\s*\{[\s\S]*?\n\}/u)?.[0] ?? ''

  assert.match(styles, /\.pageTransitionRoot/u)
  assert.match(styles, /\.pageTransitionSweep/u)
  assert.match(styles, /pointer-events:\s*none/u)
  assert.match(styles, /z-index:\s*35/u)
  assert.match(styles, /animation:\s*page-transition-sweep/u)
  assert.match(sweepBeforeStyles, /rgba\(255,\s*255,\s*255,\s*0\.82\)/u)
  assert.match(sweepBeforeStyles, /box-shadow:\s*0\s+0\s+28px\s+rgba\(255,\s*255,\s*255,\s*0\.9\)/u)
  assert.match(sweepBeforeStyles, /rgba\(var\(--status-blue-rgb\),\s*0\.18\)/u)
  assert.doesNotMatch(sweepBeforeStyles, /var\(--background\)/u)
  assert.doesNotMatch(sweepBeforeStyles, /mix-blend-mode:\s*screen/u)
  assert.match(styles, /@keyframes\s+page-transition-sweep/u)
  assert.match(styles, /prefers-reduced-motion:\s*reduce/u)
})
