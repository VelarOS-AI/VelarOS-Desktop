/**
 * @test-meta
 * title: 应用壳渲染成本边界
 * summary: 渲染层 · App shell 不在每次 render 中复制反转完整消息列表。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const AppSourcePath = resolve(TestDir, '../../../renderer/src/App.tsx')
const ChatTopBarControlsSourcePath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/surfaces/ChatTopBarControls.tsx'
)
const ChatWorkspaceStageChromeSourcePath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/surfaces/ChatWorkspaceStageChrome.tsx'
)

test('main app resolves the latest user message without clone-reversing messages', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')
  const controlsSource = readFileSync(ChatTopBarControlsSourcePath, 'utf8')
  const stageChromeSource = readFileSync(ChatWorkspaceStageChromeSourcePath, 'utf8')

  assert.equal(/\[\s*\.\.\.messages\s*\]\.reverse\(\)\.find/u.test(appSource), false)
  assert.equal(/\[\s*\.\.\.messages\s*\]\.reverse\(\)\.find/u.test(controlsSource), false)
  assert.equal(/\[\s*\.\.\.messages\s*\]\.reverse\(\)\.find/u.test(stageChromeSource), false)
  assert.match(stageChromeSource, /function\s+getLatestUserMessageId/u)
  assert.match(stageChromeSource, /for\s*\(\s*let\s+index\s*=\s*messages\.length\s*-\s*1/u)
})

test('App shell delegates chat topbar overflow and avoids direct chat debug controls', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')
  const controlsSource = readFileSync(ChatTopBarControlsSourcePath, 'utf8')
  const allowedChatTopBarControlMarkers = [
    /ChatSpaceSwitcher/u,
    /LazyChatSessionBranchTopBarControl/u,
    /ChatContextUsageIndicator/u,
    /BusinessCascadingMenu/u,
    /DotsThreeIcon/u,
  ]

  assert.doesNotMatch(appSource, /BugIcon/u)
  assert.doesNotMatch(appSource, /debug\.openPanel/u)
  assert.doesNotMatch(appSource, /<IconButton/u)
  assert.match(appSource, /debugOpen=\{chatDebugPanelOpen\}/u)
  assert.match(appSource, /onDebugOpenChange=\{setChatDebugPanelOpen\}/u)
  assert.match(controlsSource, /DotsThree/u)
  assert.match(controlsSource, /onDebugOpenChange/u)
  assert.match(controlsSource, /ChatContextUsageIndicator[\s\S]*variant="icon"/u)
  assert.match(controlsSource, /BusinessCascadingMenu/u)
  assert.match(controlsSource, /navigate\('\/settings\?tab=permissions'\)/u)
  assert.match(controlsSource, /debug\.openPanel/u)
  assert.equal(
    allowedChatTopBarControlMarkers.filter((pattern) => pattern.test(controlsSource)).length,
    5
  )
  assert.doesNotMatch(controlsSource, /WorkspaceGitCommitControl/u)
  assert.doesNotMatch(controlsSource, /WorkspaceSessionControl/u)
  assert.doesNotMatch(controlsSource, /BrowserWorkspaceStage|ElementSelection|Recipe/u)
})
