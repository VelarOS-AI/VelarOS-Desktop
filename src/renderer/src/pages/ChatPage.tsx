/**
 * 聊天路由入口：组合聊天页表面钩子和三块展示表面。
 *
 * 阅读流向：先看聊天页表面钩子，再看分组字段：
 * 浏览器、组合器、会话区、会话、执行和调试。
 */
import { lazy, type ReactElement, Suspense, useEffect, useState } from 'react'

import type { AgentDeveloperContext, AgentSurfaceId, RecalledMemoryTrace } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/generic'
import { findWorkspaceRootForPath } from '@utils/workspace/workspacePath.utils'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatBrowserStageSurface } from '@/features/chat/surfaces/ChatBrowserStageSurface'
import { ChatCommandConsoleSurface } from '@/features/chat/surfaces/ChatCommandConsoleSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'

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
const LazyChatWorkspaceStageChrome = lazy(async () =>
  import('@/features/chat/surfaces/ChatWorkspaceStageChrome').then((module) => ({
    default: module.ChatWorkspaceStageChrome,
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
  browserStartPageActive?: boolean
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  composerPlaceholder?: string
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  onCloseBrowserStartPage?: () => void
  onOpenBrowserStartPage?: () => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

function ChatPage({
  conversationRefreshKey,
  browserStartPageActive = false,
  agentSurfaceId = null,
  developerContext = null,
  composerPlaceholder,
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  onCloseBrowserStartPage,
  onOpenBrowserStartPage,
  debugOpen = false,
  onDebugOpenChange,
}: ChatPageProps): ReactElement {
  markStartupTiming('chat-page:render')
  const { browser, composer, conversation, session, workspace, execution, debug } =
    useChatPageSurface({
      onOpenSettingsLocation,
      onBrowserLayoutActiveChange,
      browserStartPageActive,
      debugOpen,
      onDebugOpenChange,
      agentSurfaceId,
      developerContext,
      composerPlaceholder,
    })
  const { workspace: browserWorkspace, chrome: chromeState } = browser
  const isBrowserLayoutActive = browserWorkspace.isBrowserLayoutActive || browserStartPageActive
  const browserSurface =
    isBrowserLayoutActive === browserWorkspace.isBrowserLayoutActive
      ? browserWorkspace
      : {
          ...browserWorkspace,
          isBrowserLayoutActive,
        }
  useEffect(() => {
    if (browserStartPageActive && browserWorkspace.browserContext) {
      onCloseBrowserStartPage?.()
    }
  }, [browserStartPageActive, browserWorkspace.browserContext, onCloseBrowserStartPage])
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
  const handleExitBrowserWorkspace = useMemoizedFn(async (): Promise<void> => {
    onCloseBrowserStartPage?.()
    workspace.selectOrCreateSystemWorkspaceContext()
    await workspace.setSystemWorkspaceActive()
  })
  const browserStageToolbarSlot = isBrowserLayoutActive ? (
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

  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const [requestedWorkspacePath, setRequestedWorkspacePath] = useState<Nullable<string>>(null)
  const [requestedWorkspaceRootPath, setRequestedWorkspaceRootPath] =
    useState<Nullable<string>>(null)
  const [requestedSystemWorkspacePath, setRequestedSystemWorkspacePath] =
    useState<Nullable<string>>(null)
  const [selectedWorkerThreadId, setSelectedWorkerThreadId] = useState<Nullable<string>>(null)
  const [selectedRecalledMemory, setSelectedRecalledMemory] =
    useState<Nullable<RecalledMemoryTrace>>(null)
  useEffect(() => {
    setRequestedWorkspacePath(null)
    setRequestedWorkspaceRootPath(null)
    setRequestedSystemWorkspacePath(null)
    setSelectedWorkerThreadId(null)
    setSelectedRecalledMemory(null)
  }, [session.activeWorkspaceContextId])
  const openWorkspacePathInStage = useMemoizedFn(async (path: string): Promise<boolean> => {
    const projectRoot = findWorkspaceRootForPath(path, workspace.projectRoots)
    if (!projectRoot) {
      if (workspace.isSystemWorkspaceActive) {
        setRequestedSystemWorkspacePath(path)
        return true
      }

      return false
    }

    setRequestedWorkspacePath(path)
    setRequestedWorkspaceRootPath(projectRoot.path)
    workspace.selectOrCreateProjectWorkspaceContext(projectRoot.path)
    if (workspace.activeProjectRootPath !== projectRoot.path) {
      await workspace.setActiveProjectRootPath(projectRoot.path)
    }

    return true
  })
  const openWorkerThreadInStage = useMemoizedFn((threadId: string): void => {
    setSelectedWorkerThreadId(threadId)
  })
  const openRecalledMemoryInStage = useMemoizedFn((memory: RecalledMemoryTrace): void => {
    setSelectedRecalledMemory(memory)
  })
  const activeRequestedWorkspacePath =
    requestedWorkspaceRootPath === workspace.activeProjectRootPath ? requestedWorkspacePath : null
  const clearRequestedWorkspacePath = useMemoizedFn((): void => {
    setRequestedWorkspacePath(null)
    setRequestedWorkspaceRootPath(null)
  })
  const clearRequestedSystemWorkspacePath = useMemoizedFn((): void => {
    setRequestedSystemWorkspacePath(null)
  })
  const scopedConversationRefreshKey = [
    conversationRefreshKey,
    conversation.conversationState.activeWorkspaceContextId,
  ].join(':workspace:')
  const renderChatPane = (
    workspaceStageActions: ChatWorkspaceStageFileActions = EmptyChatWorkspaceStageFileActions
  ): ReactElement => (
    <ChatSessionPaneSurface
      capabilities={{ composer, execution }}
      composerControl={composer.control}
      composerDensity={chromeState.browserChatPopoutOpen ? 'compact' : 'default'}
      conversation={conversation.conversationState}
      conversationRefreshKey={scopedConversationRefreshKey}
      isLanding={conversation.isLanding}
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      workspaceVersion={session.workspaceVersion}
      landingWorkspaceControl={{
        browserStartPageActive,
        onCloseBrowserStartPage,
        onOpenBrowserStartPage,
      }}
      variant={chatPaneVariant}
      onOpenBrowserLink={browserSurface.openBrowserLink}
      onOpenFileChange={workspaceStageActions.onOpenFileChange}
      selectedWorkerThreadId={selectedWorkerThreadId}
      onOpenWorkerThread={openWorkerThreadInStage}
      onOpenRecalledMemory={openRecalledMemoryInStage}
      onOpenWorkspacePath={openWorkspacePathInStage}
      onReviewFileChanges={workspaceStageActions.onReviewFileChanges}
    />
  )
  const chatPane = renderChatPane()
  const workspaceChromeChatPane = isBrowserLayoutActive ? (
    chatPane
  ) : (
    <Suspense fallback={chatPane}>
      <LazyChatWorkspaceStageChrome
        debugOpen={debug.open}
        isSystemWorkspaceActive={workspace.isSystemWorkspaceActive}
        messages={conversation.conversationState.messages}
        requestedWorkspacePath={activeRequestedWorkspacePath}
        requestedSystemWorkspacePath={requestedSystemWorkspacePath}
        sessionId={session.id}
        selectedRecalledMemory={selectedRecalledMemory}
        selectedWorkerThreadId={selectedWorkerThreadId}
        workerThreads={conversation.conversationState.workerThreads}
        workspaceRoots={workspace.projectRoots}
        workspaceRootPath={workspace.activeProjectRootPath}
        onDebugOpenChange={debug.onOpenChange}
        onOpenBrowserLink={browserSurface.openBrowserLink}
        onSelectedWorkerThreadIdChange={setSelectedWorkerThreadId}
        onSelectedRecalledMemoryChange={setSelectedRecalledMemory}
        onRequestedSystemWorkspacePathConsumed={clearRequestedSystemWorkspacePath}
        onRequestedWorkspacePathConsumed={clearRequestedWorkspacePath}
      >
        {(workspaceStageActions) => renderChatPane(workspaceStageActions)}
      </LazyChatWorkspaceStageChrome>
    </Suspense>
  )
  const [debugPanelWidthExpanded, setDebugPanelWidthExpanded] = useState(false)
  const [commandConsoleOpen, setCommandConsoleOpen] = useState(false)
  const debugPane = optionalWhenLazy(debug.open, () => (
    <Suspense fallback={null}>
      <LazyChatDebugPaneSurface
        sessionId={session.id}
        workspaceContextId={session.activeWorkspaceContextId}
        workspaceRoot={session.projectRef}
        open={debug.open}
        onOpenChange={debug.onOpenChange}
        onWidthExpandedChange={setDebugPanelWidthExpanded}
        turnContexts={session.turnContexts}
        trace={session.trace}
        workerThreads={session.workerThreads}
        executionGraph={session.executionGraph}
        runtime={session.runtime}
        isStreaming={session.isStreaming}
        goalMode={session.goalMode}
        lastContextUsageEstimate={session.runtime.lastContextUsageEstimate}
        contextView={session.contextView}
        contextViews={session.contextViewStore.views}
        onRestoreContextView={execution.restoreContextView}
      />
    </Suspense>
  ))

  return (
    <>
      <ChatCommandConsoleSurface
        activeProjectRootPath={workspace.activeProjectRootPath}
        messages={conversation.conversationState.messages}
        open={commandConsoleOpen}
        sessionId={session.id}
        onOpenChange={setCommandConsoleOpen}
      />
      <ChatBrowserStageSurface
        browserSurface={browserSurface}
        chatPane={workspaceChromeChatPane}
        chromeState={chromeState}
        debugOpen={debug.open}
        debugPane={debugPane}
        debugSidePaneExpanded={debugPanelWidthExpanded}
        isWorkspaceMutating={execution.isWorkspaceMutating}
        sessionId={session.id}
        stageToolbarSlot={browserStageToolbarSlot}
        onDryRunRecipe={handleDryRunRecipe}
        onDebugOpenChange={debug.onOpenChange}
        onExitBrowserWorkspace={handleExitBrowserWorkspace}
        onOpenBrowserHome={onOpenBrowserStartPage}
      />
    </>
  )
}

export default ChatPage
