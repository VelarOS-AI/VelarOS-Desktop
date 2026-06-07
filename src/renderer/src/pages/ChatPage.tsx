/**
 * 聊天路由入口：组合聊天页表面钩子和三块展示表面。
 *
 * 阅读流向：先看聊天页表面钩子，再看分组字段：
 * 浏览器、组合器、会话区、会话、执行和调试。
 */
import { lazy, type ReactElement, Suspense, useState } from 'react'

import { useMemoizedFn } from '@hooks/generic'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatBrowserWindowSurface } from '@/features/chat/surfaces/ChatBrowserWindowSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'

const LazyBrowserElementPickerButton = lazy(async () =>
  import('@components/chat/browser/chrome/BrowserElementPickerButton').then((module) => ({
    default: module.BrowserElementPickerButton,
  }))
)
const LazyBrowserSaveRecipeStepButton = lazy(async () =>
  import('@components/chat/browser/chrome/BrowserSaveRecipeStepButton').then((module) => ({
    default: module.BrowserSaveRecipeStepButton,
  }))
)
const LazyChatDebugPaneSurface = lazy(async () =>
  import('@/features/chat/surfaces/ChatDebugPaneSurface').then((module) => ({
    default: module.ChatDebugPaneSurface,
  }))
)

const StartupTimingMarks = new Set<string>()

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV || StartupTimingMarks.has(label)) return

  StartupTimingMarks.add(label)
  performance.mark(`velaros:${label}`)
}

interface ChatPageProps {
  conversationRefreshKey: number
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

function ChatPage({
  conversationRefreshKey,
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  debugOpen = false,
  onDebugOpenChange,
}: ChatPageProps): ReactElement {
  markStartupTiming('chat-page:render')
  const { browser, composer, conversation, session, execution, debug } = useChatPageSurface({
    onOpenSettingsLocation,
    onBrowserLayoutActiveChange,
    debugOpen,
    onDebugOpenChange,
  })
  const { workspace: browserWorkspace, chrome: chromeState } = browser
  const { isBrowserLayoutActive } = browserWorkspace
  if (!conversation.isLanding) {
    markStartupTiming('chat-page:has-restored-content')
  }
  const lastBrowserElementSelection = toNullable(
    composer.control.input.features?.browserElementSelections?.last
  )
  const handleDryRunRecipe = useMemoizedFn((relativePath: string): void => {
    composer.control.input.input.onValueChange(
      `请对 ${relativePath} 执行 browser_run_recipe_skeleton，dryRun=true 预检。`
    )
  })
  const browserElementPicker = isBrowserLayoutActive ? (
    <Suspense fallback={null}>
      <LazyBrowserElementPickerButton
        stage={browserWorkspace.stage}
        disabled={execution.isWorkspaceMutating}
        onPicked={composer.addBrowserElementSelection}
      />
      <LazyBrowserSaveRecipeStepButton
        sessionId={session.id}
        selection={lastBrowserElementSelection}
        disabled={execution.isWorkspaceMutating}
      />
    </Suspense>
  ) : null
  const composerControl = {
    ...composer.control,
    bottomSlot: (
      <>
        {composer.control.bottomSlot}
        {browserElementPicker}
      </>
    ),
  }

  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const chatPane = (
    <ChatSessionPaneSurface
      capabilities={{ composer, execution }}
      composerControl={composerControl}
      composerDensity={chromeState.browserChatPopoutOpen ? 'compact' : 'default'}
      conversation={conversation.conversationState}
      conversationRefreshKey={conversationRefreshKey}
      isLanding={conversation.isLanding}
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      workspaceVersion={session.workspaceVersion}
      variant={chatPaneVariant}
      onOpenBrowserLink={browserWorkspace.openBrowserLink}
    />
  )
  const [debugPanelWidthExpanded, setDebugPanelWidthExpanded] = useState(false)
  const debugPane = optionalWhenLazy(debug.open, () => (
    <Suspense fallback={null}>
      <LazyChatDebugPaneSurface
        sessionId={session.id}
        open={debug.open}
        onOpenChange={debug.onOpenChange}
        onWidthExpandedChange={setDebugPanelWidthExpanded}
        turnContexts={session.turnContexts}
        trace={session.trace}
        executionGraph={session.executionGraph}
        runtime={session.runtime}
        autoMemoryEnabled={session.autoMemoryEnabled}
        isStreaming={session.isStreaming}
        runProfile={session.runProfile}
        goalMode={session.goalMode}
        lastContextUsageEstimate={session.runtime.lastContextUsageEstimate}
        contextView={session.contextView}
        contextViews={session.contextViewStore.views}
        onRestoreContextView={execution.restoreContextView}
      />
    </Suspense>
  ))

  return (
    <ChatBrowserWindowSurface
      browserSurface={browserWorkspace}
      chatPane={chatPane}
      chromeState={chromeState}
      debugPane={debugPane}
      debugSidePaneExpanded={debugPanelWidthExpanded}
      isWorkspaceMutating={execution.isWorkspaceMutating}
      sessionId={session.id}
      onDryRunRecipe={handleDryRunRecipe}
    />
  )
}

export default ChatPage
