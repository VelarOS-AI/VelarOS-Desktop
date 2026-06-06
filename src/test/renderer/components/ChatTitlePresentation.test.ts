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

  assert.match(source, /topBarWorkspaceControls[\s\S]*WorkspaceSessionControl/u)
  assert.doesNotMatch(source, /topBarSessionTitle/u)
  assert.doesNotMatch(source, /resolveTopBarSessionTitle/u)
  assert.doesNotMatch(source, /deriveSessionTitle/u)
  assert.doesNotMatch(styles, /topBarSessionTitle/u)
  assert.doesNotMatch(styles, /topbar-session-title/u)
})

test('app top bar shows the active branch name before the workspace control', () => {
  const source = readRendererFile('App.tsx')
  const control = readRendererFile('components/chat/ChatSessionBranchTopBarControl.tsx')
  const styles = readRendererFile(
    'styles/components/chat/ChatSessionBranchTopBarControl.module.css'
  )

  assert.match(source, /ChatSessionBranchTopBarControl[\s\S]*WorkspaceSessionControl/u)
  assert.match(control, /TopBarControlFrame/u)
  assert.match(control, /currentSession\.branches\.find/u)
  assert.match(control, /currentSession\.activeBranchId/u)
  assert.match(control, /<ChatBranchControl variant="topbar" \/>/u)
  assert.match(styles, /\.name/u)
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

test('completed assistant footer exposes a create branch action next to copy and memory', () => {
  const footer = readRendererFile(
    'components/chat/conversation/bubbles/AssistantMessageFooter.tsx'
  )
  const bubbleActions = readRendererFile(
    'components/chat/conversation/actions/MessageBubbleActions.tsx'
  )

  assert.match(footer, /MessageCreateBranchButton/u)
  assert.match(footer, /onCreateBranch/u)
  assert.match(bubbleActions, /export function MessageCreateBranchButton/u)
  assert.match(bubbleActions, /GitBranchIcon/u)
})

test('branch control keeps the tree and moves timeline details into a right-side hierarchy panel', () => {
  const source = readRendererFile('components/chat/ChatBranchControl.tsx')
  const viewModel = readRendererFile('hooks/chat/state/useChatBranchControlViewModel.ts')
  const styles = readRendererFile('styles/components/chat/ChatBranchControl.module.css')

  assert.match(viewModel, /useState<Nullable<string>>\(null\)/u)
  assert.doesNotMatch(source, /useState\(currentSession\.activeBranchId\)/u)
  assert.doesNotMatch(viewModel, /useState\(currentSession\.activeBranchId\)/u)
  assert.match(viewModel, /const showTimeline = isPresent\(detailBranchId\)/u)
  assert.match(source, /StructureTreeView/u)
  assert.match(viewModel, /setSelectedBranchId\(\(current\) => current === branchId \? null : branchId\)/u)
  assert.match(source, /onSelectNode=\{viewModel\.handleSelectBranchNode\}/u)
  assert.match(source, /showTimeline && selectedTimeline \? \(/u)
  assert.match(source, /className=\{styles\.timelineFlyout\}/u)
  assert.doesNotMatch(source, /BusinessCascadingMenu/u)
  const footerIndex = source.indexOf('className={styles.panelFooter}')
  const flyoutIndex = source.indexOf('className={styles.timelineFlyout}')
  assert.ok(footerIndex > 0, 'restore files footer should still be rendered')
  assert.ok(flyoutIndex > footerIndex, 'restore files footer should live in the left panel before the timeline flyout')
  assert.doesNotMatch(source, /timelineFlyout[\s\S]*panelFooter/u)
  assert.match(styles, /\.timelineFlyout/u)
  assert.match(styles, /overflow:\s*visible/u)
  assert.match(styles, /\.panelShell\s*\{[\s\S]*border-radius:\s*inherit/u)
  assert.match(styles, /\.timelineFlyout\s*\{[\s\S]*border-radius:\s*inherit/u)
  assert.doesNotMatch(styles, /\.panelExpanded\[data-slot='popover-content'\]/u)
  assert.doesNotMatch(styles, /\.panelBodyWithTimeline/u)
})
