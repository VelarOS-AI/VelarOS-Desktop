/**
 * @test-meta
 * title: 聊天标题展示
 * summary: 渲染层 · 聊天：验证会话标题在侧边栏和聊天页工作区栏位中的动效与固定宽度展示契约。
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

function readCssRuleBody(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = source.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `Missing CSS rule for ${selector}`)
  return match.groups.body
}

test('sidebar session titles remount with a typewriter transition when the title changes', () => {
  const source = readRendererFile('components/shell/sidebar/SidebarSessionRow.tsx')
  const styles = readRendererFile('styles/components/shell/Sidebar.module.css')
  const titleTextRule = readCssRuleBody(styles, '.sessionTitleText')
  const titleTypingTextRule = readCssRuleBody(styles, '.sessionTitleTyping .sessionTitleText')

  assert.match(source, /buildSidebarSessionTitleAnimationFrames/u)
  assert.match(source, /titleRenderState/u)
  assert.match(source, /sessionTitleTyping/u)
  assert.match(source, /titleRenderState\.frame\.text/u)
  assert.match(styles, /\.sessionTitleTyping/u)
  assert.match(titleTextRule, /display:\s*inline-block/u)
  assert.match(titleTextRule, /border-right:\s*2px\s+solid\s+transparent/u)
  assert.match(styles, /border-right-color:\s*transparent/u)
  assert.doesNotMatch(styles, /@keyframes\s+session-title-clear/u)
  assert.doesNotMatch(styles, /@keyframes\s+session-title-type/u)
  assert.doesNotMatch(titleTypingTextRule, /width:\s*0;/u)
  assert.doesNotMatch(titleTextRule, /(^|\n)\s*width:\s*100%/u)
  assert.doesNotMatch(styles, /rgba\(56,\s*189,\s*248/u)
  assert.doesNotMatch(styles, /rgba\(250,\s*204,\s*21/u)
  assert.doesNotMatch(styles, /rgba\(34,\s*197,\s*94/u)
})

test('app top bar does not render a session title before the workspace control', () => {
  const source = readRendererFile('App.tsx')
  const styles = readRendererFile('styles/app/App.module.css')

  assert.match(source, /LazyChatTopBarControls/u)
  assert.doesNotMatch(source, /topBarSessionTitle/u)
  assert.doesNotMatch(source, /resolveTopBarSessionTitle/u)
  assert.doesNotMatch(source, /deriveSessionTitle/u)
  assert.doesNotMatch(styles, /topBarSessionTitle/u)
  assert.doesNotMatch(styles, /topbar-session-title/u)
})

test('app top bar no longer renders branch history in the top-left workspace slot', () => {
  const source = readRendererFile('App.tsx')
  const controls = readRendererFile('features/chat/surfaces/ChatTopBarControls.tsx')
  const control = readRendererFile('components/chat/ChatSessionBranchTopBarControl.tsx')
  const styles = readRendererFile('styles/components/chat/ChatBranchControl.module.css')
  const topBarAnchorRule = readCssRuleBody(styles, '.anchorTopBar')

  assert.match(source, /LazyChatTopBarControls/u)
  assert.match(controls, /region === 'dock'[\s\S]*ChatSpaceSwitcher/u)
  assert.doesNotMatch(controls, /topBarWorkspaceControls/u)
  assert.doesNotMatch(controls, /ChatSessionBranchTopBarControl/u)
  assert.doesNotMatch(control, /TopBarControlFrame/u)
  assert.doesNotMatch(control, /TopBarControlMain/u)
  assert.doesNotMatch(control, /TopBarControlActionGroup/u)
  assert.doesNotMatch(control, /resolveHistoryTurnUserTitle/u)
  assert.doesNotMatch(control, /getBranchDisplayName/u)
  assert.doesNotMatch(control, /checkpointHistory/u)
  assert.doesNotMatch(
    control,
    /styles\/components\/chat\/ChatSessionBranchTopBarControl\.module\.css/u
  )
  assert.match(control, /<ChatBranchControl variant="topbar" \/>/u)
  assert.match(topBarAnchorRule, /width:\s*var\(--ui-icon-button-sm\)/u)
  assert.match(topBarAnchorRule, /height:\s*var\(--ui-icon-button-sm\)/u)
  assert.match(topBarAnchorRule, /min-width:\s*var\(--ui-icon-button-sm\)/u)
  assert.match(topBarAnchorRule, /min-height:\s*var\(--ui-icon-button-sm\)/u)
  assert.doesNotMatch(topBarAnchorRule, /height:\s*100%/u)
})

test('app delegates chat top bar business controls to the chat surface boundary', () => {
  const source = readRendererFile('App.tsx')
  const controls = readRendererFile('features/chat/surfaces/ChatTopBarControls.tsx')
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const stageChrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')

  assert.match(source, /LazyChatTopBarControls/u)
  assert.doesNotMatch(source, /WorkspaceGitCommitControl/u)
  assert.doesNotMatch(source, /WorkspaceSessionControl/u)
  assert.doesNotMatch(source, /ChatSessionBranchTopBarControl/u)
  assert.doesNotMatch(source, /topBarWorkspaceControls/u)
  assert.match(controls, /ChatSpaceSwitcher/u)
  assert.doesNotMatch(controls, /WorkspaceGitCommitControl/u)
  assert.doesNotMatch(controls, /WorkspaceSessionControl/u)
  assert.doesNotMatch(controls, /ChatSessionBranchTopBarControl/u)
  assert.match(chatPage, /LazyChatWorkspaceStageChrome/u)
  assert.doesNotMatch(stageChrome, /WorkspaceGitCommitControl/u)
  assert.doesNotMatch(stageChrome, /openFullIde/u)
  assert.match(stageChrome, /workspaceRootPath/u)
})

test('temporary title animation preview button is not rendered in the app shell', () => {
  const app = readRendererFile('App.tsx')
  const styles = readRendererFile('styles/app/App.module.css')
  const sidebar = readRendererFile('components/shell/Sidebar.tsx')
  const list = readRendererFile('components/shell/sidebar/SidebarSessionList.tsx')
  const row = readRendererFile('components/shell/sidebar/SidebarSessionRow.tsx')
  const shared = readRendererFile('components/shell/sidebar/sidebarSessionList.shared.ts')

  assert.doesNotMatch(app, /previewSidebarTitleAnimationButton/u)
  assert.doesNotMatch(app, /TemporaryTitlePreviewLabels/u)
  assert.doesNotMatch(app, /TemporaryTitlePreviewDurationMs/u)
  assert.doesNotMatch(app, /setSidebarTitlePreviewStep/u)
  assert.doesNotMatch(app, /sessionTitlePreview/u)
  assert.doesNotMatch(app, /renameSession\(/u)
  assert.doesNotMatch(styles, /\.temporaryTitlePreviewButton/u)
  assert.doesNotMatch(shared, /SidebarSessionTitlePreview/u)
  assert.doesNotMatch(sidebar, /sessionTitlePreview/u)
  assert.doesNotMatch(list, /sessionTitlePreview/u)
  assert.doesNotMatch(row, /previewTitle/u)
  assert.doesNotMatch(row, /sessionTitlePreview\.title\.replace/u)
})

test('chat pane no longer owns workspace title chrome', () => {
  const surface = readRendererFile('features/chat/surfaces/ChatConversationSurface.tsx')
  const landing = readRendererFile('components/chat/panes/ChatLandingPane.tsx')
  const conversation = readRendererFile(
    'components/chat/conversation/layout/ChatConversationPane.tsx'
  )
  const styles = readRendererFile('styles/components/chat/ChatWindow.module.css')

  assert.doesNotMatch(surface, /ChatPaneTitleBar/u)
  assert.doesNotMatch(landing, /topBar/u)
  assert.doesNotMatch(conversation, /topBar/u)
  assert.doesNotMatch(styles, /chatPaneTopBar/u)
  assert.doesNotMatch(styles, /chatPaneHasTopBar/u)
})

test('empty state keeps the original workspace control without owning title text', () => {
  const source = readRendererFile('components/chat/panes/EmptyState.tsx')
  const styles = readRendererFile('styles/components/chat/panes/EmptyState.module.css')

  assert.match(source, /WorkspaceSessionControl/u)
  assert.doesNotMatch(source, /sessionTitle/u)
  assert.doesNotMatch(styles, /workspaceHeaderTitle/u)
})

test('empty landing state stays centered and uses the full steady sail animation', () => {
  const landing = readRendererFile('components/chat/panes/ChatLandingPane.tsx')
  const emptyState = readRendererFile('components/chat/panes/EmptyState.tsx')
  const sailStyles = readRendererFile('styles/components/brand/VelarSailMark.module.css')

  assert.match(landing, /resolvedSideLayout/u)
  assert.match(landing, /variant === 'side' && sideLayout === 'default'\s*\?\s*'centerDock'/u)
  assert.match(emptyState, /motion="steady"/u)
  assert.doesNotMatch(emptyState, /motion="intro"/u)
  assert.doesNotMatch(sailStyles, /\.steady \.body,[\s\S]*?animation:\s*none/u)
})

test('sail mark keeps its brand ink outside the primary color theme', () => {
  const sailStyles = readRendererFile('styles/components/brand/VelarSailMark.module.css')
  const rootRule = readCssRuleBody(sailStyles, '.root')

  assert.match(rootRule, /--velar-brand-ink:\s*#111111;/u)
  assert.match(rootRule, /--velar-ink:\s*var\(--velar-brand-ink\);/u)
  assert.doesNotMatch(rootRule, /--velar-ink(?:-soft|-muted)?:\s*[^;]*var\(--primary\)/u)
})

test('sail mark removes wave rendering globally', () => {
  const source = readRendererFile('components/brand/VelarSailMark.tsx')
  const styles = readRendererFile('styles/components/brand/VelarSailMark.module.css')
  const sidebar = readRendererFile('components/shell/sidebar/SidebarHeader.tsx')
  const examples = readRendererFile(
    'features/componentLibrary/examples/FoundationBrandExamples.tsx'
  )

  assert.doesNotMatch(source, /showWaves/u)
  assert.doesNotMatch(source, /shouldShowWaves/u)
  assert.doesNotMatch(source, /shouldMorphWaves/u)
  assert.doesNotMatch(source, /tinySea/u)
  assert.doesNotMatch(source, /tinyWave/u)
  assert.doesNotMatch(source, /wavePath/u)
  assert.doesNotMatch(source, /className=\{styles\.sea\}/u)
  assert.doesNotMatch(source, /className=\{styles\.waves\}/u)
  assert.doesNotMatch(styles, /tinyWave/u)
  assert.doesNotMatch(styles, /waveBack/u)
  assert.doesNotMatch(styles, /waveFront/u)
  assert.doesNotMatch(styles, /wavePath/u)
  assert.doesNotMatch(styles, /\.sea/u)
  assert.doesNotMatch(styles, /\.waves/u)
  assert.doesNotMatch(styles, /velar-sea/u)
  assert.doesNotMatch(styles, /velar-wave/u)
  assert.doesNotMatch(sidebar, /showWaves/u)
  assert.doesNotMatch(examples, /showWaves/u)
})

test('completed assistant footer exposes a create branch action next to copy and memory', () => {
  const footer = readRendererFile('components/chat/conversation/bubbles/AssistantMessageFooter.tsx')
  const bubbleActions = readRendererFile(
    'components/chat/conversation/actions/MessageBubbleActions.tsx'
  )

  assert.match(footer, /MessageCreateBranchButton/u)
  assert.match(footer, /onCreateBranch/u)
  assert.match(bubbleActions, /export function MessageCreateBranchButton/u)
  assert.match(bubbleActions, /GitBranchIcon/u)
})

test('assistant footer create branch action is not scoped to system space', () => {
  const viewModel = readRendererFile('hooks/chat/conversation/useChatConversationViewModel.ts')
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')

  assert.match(viewModel, /space:\s*currentSession\.space/u)
  assert.doesNotMatch(pane, /canMutateSessionBranches/u)
  assert.doesNotMatch(pane, /canMutateSessionBranches\(\{\s*space\s*\}\)/u)
})

test('message rewind dialog keeps file rollback choice scoped and concise', () => {
  const actions = readRendererFile('components/chat/conversation/actions/MessageBubbleActions.tsx')
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')
  const transcript = readRendererFile('components/chat/conversation/layout/ChatTranscript.tsx')
  const bubble = readRendererFile('components/chat/conversation/bubbles/MessageBubble.tsx')
  const userBubble = readRendererFile('components/chat/conversation/bubbles/UserMessageBubble.tsx')
  const runtime = readRendererFile(
    'hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionStopRewind.ts'
  )
  const zhMessages = readRendererFile('i18n/messages/zh-CN.ts')
  const enMessages = readRendererFile('i18n/messages/en-US.ts')

  assert.match(pane, /space === WorkspaceSpaceKind\.Project/u)
  assert.match(transcript, /canChooseRewindFiles/u)
  assert.match(bubble, /canChooseRewindFiles/u)
  assert.match(userBubble, /canChooseRewindFiles/u)
  assert.match(actions, /Checkbox/u)
  assert.match(actions, /rewindDialogRestoreFiles/u)
  assert.match(actions, /restoreFiles/u)
  assert.match(runtime, /options\?:\s*\{\s*restoreFiles\?: boolean\s*\}/u)
  assert.match(zhMessages, /rewindDialogDescription:\s*'会删除这轮之后的对话和记忆。'/u)
  assert.match(
    enMessages,
    /rewindDialogDescription:\s*'Deletes conversation and memories after this turn.'/u
  )
})

test('browser companion controls live in the browser stage toolbar', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const topBarControls = readRendererFile('features/chat/surfaces/ChatTopBarControls.tsx')
  const browserSurface = readRendererFile('features/chat/surfaces/ChatBrowserStageSurface.tsx')
  const browserStage = readRendererFile(
    'components/chat/browser/workspace/BrowserWorkspaceStage.tsx'
  )
  const browserHeader = readRendererFile('components/chat/browser/chrome/BrowserHeaderControls.tsx')
  const browserStageStyles = readRendererFile(
    'styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'
  )
  const chromeState = readRendererFile('hooks/chat/browser/useChatPageChromeState/index.ts')
  const topBarRule = readCssRuleBody(browserStageStyles, '.topBarChrome')
  const addressFormRule = readCssRuleBody(browserStageStyles, '.addressForm')

  assert.doesNotMatch(chatPage, /bottomSlot:\s*\(/u)
  assert.match(chatPage, /browserStageToolbarSlot/u)
  assert.doesNotMatch(topBarControls, /BROWSER_TOPBAR_CONTROLS_ID/u)
  assert.doesNotMatch(topBarControls, /topBarControlsHost/u)
  assert.doesNotMatch(chromeState, /browserTopBarControlsHost/u)
  assert.match(browserSurface, /stageToolbarSlot/u)
  assert.match(browserSurface, /LazyBrowserHeaderControls/u)
  assert.doesNotMatch(browserSurface, /ChatBrowserHeaderPortal/u)
  assert.doesNotMatch(browserSurface, /createPortal/u)
  assert.doesNotMatch(browserSurface, /browserTopBarControlsHost/u)
  assert.match(browserStage, /toolbarSlot/u)
  assert.match(browserHeader, /HouseIcon/u)
  assert.match(browserHeader, /label=\{t\('browser\.home'\)\}/u)
  assert.match(browserSurface, /onOpenBrowserHome/u)
  assert.match(chatPage, /onOpenBrowserHome=\{onOpenBrowserStartPage\}/u)
  assert.match(topBarRule, /display:\s*flex/u)
  assert.doesNotMatch(topBarRule, /grid-template-columns/u)
  assert.match(addressFormRule, /flex:\s*1\s+1\s+auto/u)
  assert.match(addressFormRule, /justify-self:\s*stretch/u)
})

test('browser stage owns a browser-style error page for failed loads', () => {
  const browserStage = readRendererFile(
    'components/chat/browser/workspace/BrowserWorkspaceStage.tsx'
  )
  const browserStageStyles = readRendererFile(
    'styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'
  )

  assert.match(browserStage, /browserErrorPage/u)
  assert.match(browserStage, /browserErrorFileIcon/u)
  assert.match(browserStage, /browserErrorCode/u)
  assert.match(browserStage, /browserErrorActions/u)
  assert.match(browserStageStyles, /\.browserErrorPage/u)
  assert.match(browserStageStyles, /\.browserErrorFileIcon/u)
  assert.match(browserStageStyles, /\.browserErrorSuggestions/u)
  assert.match(browserStageStyles, /\.browserErrorCode/u)
})

test('branch control keeps the persistent tree and moves timeline details into a right-side hierarchy panel', () => {
  const source = readRendererFile('components/chat/ChatBranchControl.tsx')
  const panelSource = readRendererFile('components/chat/ChatBranchControlPanel.tsx')
  const viewModel = readRendererFile('hooks/chat/state/useChatBranchControlViewModel.ts')
  const styles = readRendererFile('styles/components/chat/ChatBranchControl.module.css')

  assert.match(viewModel, /useState<Nullable<string>>\(null\)/u)
  assert.doesNotMatch(source, /useState\(currentSession\.activeBranchId\)/u)
  assert.doesNotMatch(viewModel, /useState\(currentSession\.activeBranchId\)/u)
  assert.match(
    viewModel,
    /const showTimeline = historyCapabilities\.showTimeline && isPresent\(detailBranchId\)/u
  )
  assert.match(source, /LazyChatBranchControlPanel/u)
  assert.match(source, /ClockCounterClockwiseIcon/u)
  assert.doesNotMatch(source, /TreeStructureIcon/u)
  assert.doesNotMatch(source, /const Icon = showBranchTree \?/u)
  assert.match(panelSource, /ClockCounterClockwiseIcon/u)
  assert.doesNotMatch(panelSource, /TreeStructureIcon/u)
  assert.doesNotMatch(panelSource, /AnchorIcon/u)
  assert.match(
    panelSource,
    /const historyTitle = viewModel\.historyTurnTitle \|\| fallbackHistoryTitle/u
  )
  assert.match(panelSource, /title=\{historyTitle\}/u)
  assert.match(viewModel, /resolveHistoryTurnUserTitle/u)
  assert.match(viewModel, /historyTurnTitle/u)
  assert.match(panelSource, /StructureTreeView/u)
  assert.match(
    viewModel,
    /setSelectedBranchId\(\(current\) => \(current === branchId \? null : branchId\)\)/u
  )
  assert.match(panelSource, /onSelectNode=\{viewModel\.handleSelectBranchNode\}/u)
  assert.match(panelSource, /showTimeline && selectedTimeline \? \(/u)
  assert.match(panelSource, /className=\{styles\.timelineFlyout\}/u)
  assert.doesNotMatch(panelSource, /BusinessCascadingMenu/u)
  assert.doesNotMatch(panelSource, /className=\{styles\.panelFooter\}/u)
  assert.doesNotMatch(panelSource, /forms\/Switch/u)
  assert.doesNotMatch(panelSource, /<Switch/u)
  assert.doesNotMatch(viewModel, /showRestoreFilesControl/u)
  assert.doesNotMatch(viewModel, /canToggleRestoreFiles/u)
  assert.doesNotMatch(viewModel, /setRestoreFiles/u)
  assert.doesNotMatch(panelSource, /timelineFlyout[\s\S]*panelFooter/u)
  assert.match(styles, /\.timelineFlyout/u)
  assert.match(styles, /overflow:\s*visible/u)
  assert.match(
    styles,
    /\.panelTitle\s*\{[\s\S]*overflow-hidden[\s\S]*text-ellipsis[\s\S]*whitespace-nowrap/u
  )
  assert.match(styles, /\.panelShell\s*\{[\s\S]*border-radius:\s*inherit/u)
  assert.match(styles, /\.timelineFlyout\s*\{[\s\S]*border-radius:\s*inherit/u)
  assert.doesNotMatch(styles, /\.panelExpanded\[data-slot='popover-content'\]/u)
  assert.doesNotMatch(styles, /\.panelBodyWithTimeline/u)
})
