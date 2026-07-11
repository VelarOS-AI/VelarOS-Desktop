/**
 * 聊天路由入口：组合聊天页表面钩子和三块展示表面。
 *
 * 阅读流向：先看聊天页表面钩子，再看分组字段：
 * 浏览器、组合器、会话区、会话、执行和调试。
 */
import { lazy, type ReactElement, Suspense, useEffect, useState } from 'react'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  RecalledMemoryTrace,
} from '@velaros/core/types'

import { BrowserElementPickerButton } from '@components/chat/browser/chrome/BrowserElementPickerButton'
import { BrowserSaveRecipeStepButton } from '@components/chat/browser/chrome/BrowserSaveRecipeStepButton'
import type { ChatInputSkillOption } from '@components/chat/composer/chatInputTypes'
import { getCurrentChatSession, useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { useMemoizedFn } from '@hooks/generic'
import { findWorkspaceRootForPath } from '@utils/workspace/workspacePath.utils'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatBrowserStageSurface } from '@/features/chat/surfaces/ChatBrowserStageSurface'
import { ChatCommandConsoleSurface } from '@/features/chat/surfaces/ChatCommandConsoleSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import type { ChatWorkspaceStageSkillPreview } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { FolderMemoryView } from '@/features/memory'
import { rendererIpc } from '@/ipc'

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
const log = Log.tag('chat-page')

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
  const [requestedSkillPreview, setRequestedSkillPreview] =
    useState<Nullable<ChatWorkspaceStageSkillPreview>>(null)
  const openSkillDetailInStage = useMemoizedFn(
    async (skill: ChatInputSkillOption): Promise<void> => {
      try {
        const result = await rendererIpc.settings.readSkill({ id: skill.id })
        if (!result.ok) {
          log.debug('读取 skill 内容失败，跳过工作区侧栏预览', {
            error: result.error,
            skillId: skill.id,
          })
          return
        }

        setRequestedSkillPreview({
          id: skill.id,
          label: skill.label,
          description: skill.description,
          content: result.data,
        })
      } catch (error) {
        log.debug('读取 skill 内容异常，跳过工作区侧栏预览', {
          error,
          skillId: skill.id,
        })
      }
    }
  )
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
      onOpenSkillDetail: openSkillDetailInStage,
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
    if (browserWorkspace.browserContext) {
      await browserWorkspace.openBrowserHome()
    }
    workspace.clearActiveSessionSelection()
  })
  const browserStageToolbarSlot = isBrowserLayoutActive && (
    <>
      <BrowserElementPickerButton
        stage={browserWorkspace.stage}
        disabled={execution.isWorkspaceMutating}
        onPicked={composer.addBrowserElementSelection}
      />
      <BrowserSaveRecipeStepButton
        sessionId={session.id}
        selection={lastBrowserElementSelection}
        disabled={execution.isWorkspaceMutating}
      />
    </>
  )

  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const [requestedWorkspacePath, setRequestedWorkspacePath] = useState<Nullable<string>>(null)
  const [requestedWorkspaceRootPath, setRequestedWorkspaceRootPath] =
    useState<Nullable<string>>(null)
  const [requestedSystemWorkspacePath, setRequestedSystemWorkspacePath] =
    useState<Nullable<string>>(null)
  const [requestedBrowserWorkspacePath, setRequestedBrowserWorkspacePath] =
    useState<Nullable<string>>(null)
  const [selectedWorkerThreadId, setSelectedWorkerThreadId] = useState<Nullable<string>>(null)
  const [workerThreadOpenRequestKey, setWorkerThreadOpenRequestKey] = useState(0)
  const [selectedRecalledMemory, setSelectedRecalledMemory] =
    useState<Nullable<RecalledMemoryTrace>>(null)
  useEffect(() => {
    setRequestedWorkspacePath(null)
    setRequestedWorkspaceRootPath(null)
    setRequestedSystemWorkspacePath(null)
    setRequestedBrowserWorkspacePath(null)
    setSelectedWorkerThreadId(null)
    setWorkerThreadOpenRequestKey(0)
    setSelectedRecalledMemory(null)
    setRequestedSkillPreview(null)
  }, [session.id])
  const canOpenWorkspacePathInStage = useMemoizedFn(
    async (path: string, projectRootPath: Nullable<string>): Promise<boolean> => {
      const normalizedPath = path.trim()
      if (!normalizedPath) return false

      try {
        if (projectRootPath)
          return (
            await rendererIpc.workbench.readWorkbenchFile({
              projectRoot: projectRootPath,
              path: normalizedPath,
              maxChars: 1,
            })
          ).ok

        if (!workspace.isSystemWorkspaceActive) return false

        return (
          await rendererIpc.chat.readLocalAttachmentFile({
            sessionId: session.id,
            path: normalizedPath,
          })
        ).ok
      } catch (error) {
        log.debug('聊天文件链接预读失败，跳过工作区侧栏打开', {
          error,
          path: normalizedPath,
          projectRootPath,
        })
        return false
      }
    }
  )
  const openWorkspacePathInStage = useMemoizedFn(async (path: string): Promise<boolean> => {
    const normalizedPath = path.trim()
    if (!normalizedPath) return false

    // Browser 空间的文件链接只能交给当前站点私有 workspace 解析。即使校验失败也不回退
    // system/project opener，避免浏览器 Agent 通过链接跨越空间隔离。
    if (browserWorkspace.browserContext) {
      try {
        const preview = await rendererIpc.browser.readBrowserWorkspaceFile(session.id, {
          path: normalizedPath,
          maxChars: 1,
        })
        if (!preview.ok) return false

        setRequestedBrowserWorkspacePath(normalizedPath)
        return true
      } catch (error) {
        log.debug('浏览器工作区文件链接预读失败', {
          error,
          path: normalizedPath,
        })
        return false
      }
    }

    const projectRoot = findWorkspaceRootForPath(normalizedPath, workspace.projectRoots)
    const canOpenPath = await canOpenWorkspacePathInStage(
      normalizedPath,
      toNullable(projectRoot?.path)
    )
    if (!canOpenPath) return false

    if (!projectRoot) {
      if (workspace.isSystemWorkspaceActive) {
        setRequestedSystemWorkspacePath(normalizedPath)
        return true
      }

      return false
    }

    setRequestedWorkspacePath(normalizedPath)
    setRequestedWorkspaceRootPath(projectRoot.path)
    workspace.selectOrCreateProjectWorkspaceContext(projectRoot.path)
    if (workspace.activeProjectRootPath !== projectRoot.path) {
      await workspace.setActiveProjectRootPath(projectRoot.path)
    }

    return true
  })
  const openWorkerThreadInStage = useMemoizedFn((threadId: string): void => {
    setSelectedWorkerThreadId(threadId)
    setWorkerThreadOpenRequestKey((current) => current + 1)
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
  const clearRequestedBrowserWorkspacePath = useMemoizedFn((): void => {
    setRequestedBrowserWorkspacePath(null)
  })
  const scopedConversationRefreshKey = [
    conversationRefreshKey,
    conversation.conversationState.activeMemberSessionId,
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
      showLandingWorkspaceControl={false}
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
        requestedSkillPreview={requestedSkillPreview}
        sessionId={session.id}
        selectedRecalledMemory={selectedRecalledMemory}
        selectedWorkerThreadId={selectedWorkerThreadId}
        workerThreadOpenRequestKey={workerThreadOpenRequestKey}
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
        workspaceRoot={session.rootPath}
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
        sessionRootPath={session.rootPath}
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
        requestedBrowserWorkspacePath={requestedBrowserWorkspacePath}
        onRequestedBrowserWorkspacePathConsumed={clearRequestedBrowserWorkspacePath}
      />
    </>
  )
}

/**
 * 聊天路由分派：活跃成员是记忆成员（kind='memory'）时，主内容渲染文件夹记忆视图，
 * 而非对话表面；其余走正常聊天页。侧边栏（chat pane）保持不变。
 */
function ChatPageRoute(props: ChatPageProps): ReactElement {
  const isMemoryMember = useChatStore((state) => getCurrentChatSession(state)?.kind === 'memory')
  if (isMemoryMember) return <FolderMemoryView />
  return <ChatPage {...props} />
}

export default ChatPageRoute
