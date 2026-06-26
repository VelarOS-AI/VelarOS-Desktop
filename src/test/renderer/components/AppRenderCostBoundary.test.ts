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
const ChatContextSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatContext.tsx'
)
const ChatProviderSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChat/index.tsx'
)
const SidebarSourcePath = resolve(TestDir, '../../../renderer/src/components/shell/Sidebar.tsx')
const SidebarSharedSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/shell/sidebar/sidebarSessionList.shared.ts'
)
const SidebarRowSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/shell/sidebar/SidebarSessionRow.tsx'
)

test('main app chat surfaces avoid clone-reversing messages during render', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')
  const controlsSource = readFileSync(ChatTopBarControlsSourcePath, 'utf8')
  const stageChromeSource = readFileSync(ChatWorkspaceStageChromeSourcePath, 'utf8')

  assert.equal(/\[\s*\.\.\.messages\s*\]\.reverse\(\)\.find/u.test(appSource), false)
  assert.equal(/\[\s*\.\.\.messages\s*\]\.reverse\(\)\.find/u.test(controlsSource), false)
  assert.equal(/\[\s*\.\.\.messages\s*\]\.reverse\(\)\.find/u.test(stageChromeSource), false)
  assert.doesNotMatch(stageChromeSource, /WorkspaceGitCommitControl/u)
  assert.doesNotMatch(stageChromeSource, /getLatestUserMessageId/u)
})

test('App shell delegates chat debug controls to the workspace stage boundary', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')
  const controlsSource = readFileSync(ChatTopBarControlsSourcePath, 'utf8')
  const stageChromeSource = readFileSync(ChatWorkspaceStageChromeSourcePath, 'utf8')

  assert.doesNotMatch(appSource, /BugIcon/u)
  assert.doesNotMatch(appSource, /debug\.openPanel/u)
  assert.doesNotMatch(appSource, /<IconButton/u)
  assert.match(appSource, /ChatWorkspaceStageTopBarControlsId/u)
  assert.match(appSource, /id=\{ChatWorkspaceStageTopBarControlsId\}/u)
  assert.match(appSource, /debugOpen:\s*chatDebugPanelOpen/u)
  assert.match(appSource, /onDebugOpenChange:\s*setChatDebugPanelOpen/u)
  assert.match(appSource, /region="actions"/u)
  assert.doesNotMatch(appSource, /region="context"/u)
  assert.doesNotMatch(controlsSource, /DotsThree/u)
  assert.doesNotMatch(controlsSource, /BusinessCascadingMenu/u)
  assert.doesNotMatch(controlsSource, /ChatContextUsageIndicator/u)
  assert.match(controlsSource, /region === 'actions'/u)
  assert.doesNotMatch(controlsSource, /navigate\('\/settings\?tab=permissions'\)/u)
  assert.doesNotMatch(controlsSource, /WorkspaceGitCommitControl/u)
  assert.doesNotMatch(controlsSource, /WorkspaceSessionControl/u)
  assert.doesNotMatch(controlsSource, /BrowserWorkspaceStage|ElementSelection|Recipe/u)
  assert.match(stageChromeSource, /useRendererPreferences/u)
  assert.match(stageChromeSource, /debugFeaturesEnabled/u)
  assert.match(stageChromeSource, /WrenchIcon/u)
  assert.match(stageChromeSource, /onDebugOpenChange/u)
})

test('App shell does not mount the legacy top-left workspace context switcher', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')
  const controlsSource = readFileSync(ChatTopBarControlsSourcePath, 'utf8')

  assert.doesNotMatch(appSource, /contextControl:/u)
  assert.doesNotMatch(appSource, /contextControlLayout/u)
  assert.doesNotMatch(appSource, /region="context"/u)
  assert.doesNotMatch(controlsSource, /renderWorkspaceContextSwitcher/u)
  assert.doesNotMatch(controlsSource, /LazyChatSessionBranchTopBarControl/u)
})

test('browser workspace keeps the debug panel toggle under stage control', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')

  assert.doesNotMatch(
    appSource,
    /isChatBrowserLayoutActive\s*&&\s*chatDebugPanelOpen[\s\S]*?setChatDebugPanelOpen\(false\)/u
  )
})

test('App shell renders the workspace switcher as a persistent top-center dock', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')
  const controlsSource = readFileSync(ChatTopBarControlsSourcePath, 'utf8')
  const appStyles = readFileSync(
    resolve(TestDir, '../../../renderer/src/styles/app/App.module.css'),
    'utf8'
  )

  assert.match(appSource, /chatSpaceDock/u)
  assert.match(appSource, /appHeaderLayer/u)
  assert.match(appSource, /<div className=\{styles\.appHeaderLayer\}>[\s\S]*<TopBar/u)
  assert.match(appSource, /<TopBar[\s\S]*\/>[\s\S]*\{chatSpaceDock\}[\s\S]*<\/div>/u)
  assert.match(appSource, /region="dock"/u)
  assert.doesNotMatch(appSource, /<div className=\{styles\.pageTransitionRoot\}>\s*\{chatSpaceDock\}/u)
  assert.match(controlsSource, /region:\s*'actions'\s*\|\s*'dock'/u)
  assert.match(controlsSource, /variant="dock"/u)
  assert.match(appStyles, /\.appHeaderLayer/u)
  assert.match(appStyles, /position:\s*relative/u)
  assert.match(appStyles, /\.chatSpaceDock/u)
  assert.match(appStyles, /\.chatSpaceDock:hover/u)
  assert.match(appStyles, /\.chatSpaceDock:has\(:focus-visible\)/u)
  assert.doesNotMatch(appStyles, /\.chatSpaceDock:focus-within/u)
  assert.match(appStyles, /height:\s*32px/u)
  assert.match(appStyles, /pointer-events:\s*auto/u)
  assert.match(appStyles, /-webkit-app-region:\s*no-drag/u)
  assert.match(appStyles, /\.chatSpaceDock\s*>\s*\*\s*\{[\s\S]*opacity:\s*0/u)
  assert.match(appStyles, /translate3d\(0,\s*calc\(-100%\s*-\s*6px\),\s*0\)/u)
})

test('App shell hides the top-center workspace switcher until the chat session starts', () => {
  const appSource = readFileSync(AppSourcePath, 'utf8')
  const controlsSource = readFileSync(ChatTopBarControlsSourcePath, 'utf8')

  assert.match(
    appSource,
    /function hasSessionOrWorkspaceContextMessages\(\s*session: Pick<[\s\S]*workspaceContexts[\s\S]*\): boolean/u
  )
  assert.match(appSource, /if \(!session\.messages\.isEmpty \|\| \(session\.messagePaging\?\.totalCount \?\? 0\) > 0\) return true/u)
  assert.match(appSource, /const hasStartedChatSession = hasSessionOrWorkspaceContextMessages\(currentSession\)/u)
  assert.match(
    appSource,
    /const chatSpaceDock = optionalWhen\(\s*isBrowserLayoutCapablePage && hasStartedChatSession && !!chatTopBarSession,/u
  )
  assert.match(appSource, /showWorkspaceSwitcher=\{hasStartedChatSession\}/u)
  assert.match(controlsSource, /showWorkspaceSwitcher:\s*boolean/u)
  assert.match(controlsSource, /if \(region === 'dock' && !showWorkspaceSwitcher\) return null/u)
})

test('Sidebar uses the low-frequency chat session list slice during streaming', () => {
  const chatContextSource = readFileSync(ChatContextSourcePath, 'utf8')
  const chatProviderSource = readFileSync(ChatProviderSourcePath, 'utf8')
  const sidebarSource = readFileSync(SidebarSourcePath, 'utf8')
  const sidebarSharedSource = readFileSync(SidebarSharedSourcePath, 'utf8')
  const sidebarRowSource = readFileSync(SidebarRowSourcePath, 'utf8')

  assert.match(chatContextSource, /ChatSessionListContext/u)
  assert.match(chatContextSource, /ChatCurrentSessionContext/u)
  assert.match(chatContextSource, /ChatActionsContext/u)
  assert.match(chatProviderSource, /<ChatActionsContext\.Provider/u)
  assert.match(chatProviderSource, /<ChatSessionListContext\.Provider/u)
  assert.match(chatProviderSource, /<ChatCurrentSessionContext\.Provider/u)
  assert.match(sidebarSource, /useChatSessionList/u)
  assert.doesNotMatch(sidebarSource, /useChat\(\)/u)
  assert.doesNotMatch(sidebarSharedSource, /import type \{ ChatSession \}/u)
  assert.doesNotMatch(sidebarRowSource, /session\.messages/u)
})
