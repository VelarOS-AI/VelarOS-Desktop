/**
 * 聊天路由入口：组合聊天页表面钩子和三块展示表面。
 *
 * 阅读流向：先看聊天页表面钩子，再看分组字段：
 * 浏览器、组合器、会话区、会话、执行和调试。
 */
import { lazy, type ReactElement, Suspense, useEffect, useRef, useState } from 'react'
import type { AgentDeveloperContext, AgentSurfaceId } from '@velaros-ai/agent/protocol'
import { last, Log, optionalWhenLazy, toNullable } from '@velaros-ai/core'
import type { ChatInputSkillOption } from '@velaros-ai/ui/conversation/composer'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChatWindow } from '@components/chat/ChatWindow'
import { useMemoizedFn } from '@hooks/generic'
import { findWorkspaceRootForPath } from '@utils/workspace/workspacePath.utils'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import {
  resolveBrowserLinkWorkspaceAction,
  shouldOpenBrowserSideChatInitially,
} from '@/features/chat/models/browserLinkWorkspaceRouting'
import { shouldPresentBrowserWorkspaceStage } from '@/features/chat/models/browserWorkspacePresentation'
import { RemoteChatSessionPane } from '@/features/chat/remote-session/RemoteChatSessionPane'
import { useSelectedRemoteSessionId } from '@/features/chat/remote-session/remoteSessionSelectionStore'
import { useExternalAgentRemoteSessions } from '@/features/chat/remote-session/useExternalAgentRemoteSessions'
import { ChatCommandConsoleEntryPoint } from '@/features/chat/surfaces/ChatCommandConsoleEntryPoint'
import { ChatDebugSplitSurface } from '@/features/chat/surfaces/ChatDebugSplitSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import type { ChatWorkspaceStageSkillPreview } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { isGameModActive, isGameWorkspaceSpace } from '@/features/game/gameModActivation'
import { useGameToolCardRegistrations } from '@/features/game/gameToolCardChannel'
import { useModToolCardRegistrations } from '@/features/shell/contributions/modToolCardChannel'
import { useShellModOverview } from '@/features/shell/contributions/useShellContributions'
import { rendererIpc } from '@/ipc'

const LazyChatDebugPaneSurface = lazy(async () =>
  import('@/features/chat/surfaces/ChatDebugPaneSurface').then((module) => ({
    default: module.ChatDebugPaneSurface,
  }))
)
// PERF GUARD: browser controller 必须留在条件 lazy 边界内。静态导入该入口会让所有普通
// Chat 会话加载 useBrowserPageStage、browser actions 和 webview 控件。
const LazyChatBrowserStageEntryPoint = lazy(async () =>
  import('@/features/chat/surfaces/ChatBrowserStageEntryPoint').then((module) => ({
    default: module.ChatBrowserStageEntryPoint,
  }))
)
const LazyChatWorkspaceStageChrome = lazy(async () =>
  import('@/features/chat/surfaces/ChatWorkspaceStageChrome').then((module) => ({
    default: module.ChatWorkspaceStageChrome,
  }))
)
// PERF GUARD 同上：游戏舞台带 webview 与 game IPC，只在游戏空间加载。
const LazyChatGameStageSurface = lazy(async () =>
  import('@/features/game/ChatGameStageSurface').then((module) => ({
    default: module.ChatGameStageSurface,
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

function LocalChatPage({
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
      debugOpen,
      onDebugOpenChange,
      agentSurfaceId,
      developerContext,
      composerPlaceholder,
      onOpenSkillDetail: openSkillDetailInStage,
    })
  const {
    context: browserContext,
    chrome: chromeState,
    enterBrowserSite,
    leaveBrowserSite,
    persistedWorkspace,
  } = browser
  const isBrowserLayoutActive = shouldPresentBrowserWorkspaceStage(session.space)
  // 游戏空间与浏览器空间同一布局形态（画面在左、聊天在右）：两者都**不**套
  // ChatWorkspaceStageChrome（那是「聊天在左、舞台在右」的另一形态，套上就是双层舞台）。
  const modShellOverview = useShellModOverview()
  const isGameLayoutActive =
    isGameModActive(modShellOverview) && isGameWorkspaceSpace(session.space)
  // 工具卡渲染器注册（mod 的 T1 卡 + game 卡）挂在**页面**而不是某一种布局外壳里。
  // 它们注册的是全局 ToolRenderRegistry，与「本会话用哪套布局」无关；原来挂在
  // ChatWorkspaceStageChrome 里，于是浏览器与游戏空间（两者都不套那层外壳）拿不到自定义工具卡
  // ——恰恰是最需要它们的两个空间。两个 hook 都是按快照同步的幂等 effect，上提零行为差异。
  useModToolCardRegistrations(modShellOverview)
  useGameToolCardRegistrations(modShellOverview)
  const browserLinkOpenInFlightRef = useRef<Nullable<string>>(null)
  const currentBrowserPageUrlRef = useRef<Nullable<string>>(
    toNullable(browserContext?.url ?? session.browserSiteUrl)
  )
  useEffect(() => {
    currentBrowserPageUrlRef.current = toNullable(browserContext?.url ?? session.browserSiteUrl)
  }, [browserContext?.url, session.browserSiteUrl, session.id])
  const handleCurrentBrowserUrlChange = useMemoizedFn((url: Nullable<string>): void => {
    currentBrowserPageUrlRef.current = url
  })
  const openBrowserLink = useMemoizedFn(async (url: string): Promise<void> => {
    const action = resolveBrowserLinkWorkspaceAction({
      currentSpace: session.space,
      currentUrl: currentBrowserPageUrlRef.current,
      targetUrl: url,
    })
    if (action.kind === 'ignore' || browserLinkOpenInFlightRef.current === action.url) return

    browserLinkOpenInFlightRef.current = action.url
    try {
      if (action.kind === 'navigate-current') {
        await enterBrowserSite(action.url)
        return
      }

      await workspace.addWorkspaceToFolder(session.folderId, WorkspaceSpaceKind.Browser, {
        browserSiteUrl: action.url,
        forceNew: true,
      })
    } finally {
      if (browserLinkOpenInFlightRef.current === action.url)
        browserLinkOpenInFlightRef.current = null
    }
  })
  useEffect(() => {
    if (browserStartPageActive && browserContext) {
      onCloseBrowserStartPage?.()
    }
  }, [browserContext, browserStartPageActive, onCloseBrowserStartPage])
  const lastBrowserElementSelection = toNullable(
    last(composer.control.input.features?.browserElementSelections ?? [])
  )
  const handleDryRunRecipe = useMemoizedFn((relativePath: string): void => {
    composer.control.input.input.onValueChange(
      `请对 ${relativePath} 执行 browser:run_recipe_skeleton，dryRun=true 预检。`
    )
  })
  const chatPaneVariant = isBrowserLayoutActive || isGameLayoutActive ? 'side' : 'default'
  const [requestedWorkspacePath, setRequestedWorkspacePath] = useState<Nullable<string>>(null)
  const [requestedWorkspaceRootPath, setRequestedWorkspaceRootPath] =
    useState<Nullable<string>>(null)
  const [requestedSystemWorkspacePath, setRequestedSystemWorkspacePath] =
    useState<Nullable<string>>(null)
  const [requestedBrowserWorkspacePath, setRequestedBrowserWorkspacePath] =
    useState<Nullable<string>>(null)
  const [selectedWorkerThreadId, setSelectedWorkerThreadId] = useState<Nullable<string>>(null)
  const [workerThreadOpenRequestKey, setWorkerThreadOpenRequestKey] = useState(0)
  useEffect(() => {
    setRequestedWorkspacePath(null)
    setRequestedWorkspaceRootPath(null)
    setRequestedSystemWorkspacePath(null)
    setRequestedBrowserWorkspacePath(null)
    setSelectedWorkerThreadId(null)
    setWorkerThreadOpenRequestKey(0)
    setRequestedSkillPreview(null)
  }, [session.id])
  const canOpenWorkspacePathInStage = useMemoizedFn(
    async (path: string, projectRootPath: Nullable<string>): Promise<boolean> => {
      const normalizedPath = path.trim()
      if (!normalizedPath) return false

      try {
        if (projectRootPath)
          return (
            await rendererIpc.project.readProjectFile({
              sessionId: session.id,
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
  const openProjectPathInStage = useMemoizedFn(async (path: string): Promise<boolean> => {
    const normalizedPath = path.trim()
    if (!normalizedPath) return false

    // Browser 空间的文件链接只能交给当前站点私有 workspace 解析。即使校验失败也不回退
    // system/project opener，避免浏览器 Agent 通过链接跨越空间隔离。
    if (browserContext) {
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
    workspaceStageActions: ChatWorkspaceStageFileActions = EmptyChatWorkspaceStageFileActions,
    variant: 'default' | 'side' = chatPaneVariant
  ): ReactElement => (
    <ChatSessionPaneSurface
      capabilities={{ composer, execution }}
      composerControl={composer.control}
      composerDensity={
        variant === 'side' && chromeState.browserChatPopoutOpen ? 'compact' : 'default'
      }
      conversation={conversation.conversationState}
      conversationRefreshKey={scopedConversationRefreshKey}
      followLocked={conversation.followLocked}
      isLanding={conversation.isLanding}
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      workspaceVersion={session.workspaceVersion}
      workspaceSpace={session.space}
      landingWorkspaceControl={{
        browserStartPageActive,
        onCloseBrowserStartPage,
        onOpenBrowserStartPage,
      }}
      showLandingWorkspaceControl={false}
      variant={variant}
      onOpenBrowserLink={openBrowserLink}
      onOpenFileChange={workspaceStageActions.onOpenFileChange}
      selectedWorkerThreadId={selectedWorkerThreadId}
      onOpenWorkerThread={openWorkerThreadInStage}
      onOpenProjectPath={openProjectPathInStage}
      onReviewFileChanges={workspaceStageActions.onReviewFileChanges}
      onFollowLockedChange={conversation.setFollowLocked}
    />
  )
  const chatPane = renderChatPane()
  const fullChatPane = renderChatPane(EmptyChatWorkspaceStageFileActions, 'default')
  const workspaceChromeChatPane =
    isBrowserLayoutActive || isGameLayoutActive ? (
      chatPane
    ) : (
      <Suspense fallback={chatPane}>
        <LazyChatWorkspaceStageChrome
          activeWorkspaceSpace={session.space}
          debugOpen={debug.open}
          isSystemWorkspaceActive={workspace.isSystemWorkspaceActive}
          messages={session.messages}
          requestedWorkspacePath={activeRequestedWorkspacePath}
          requestedSystemWorkspacePath={requestedSystemWorkspacePath}
          requestedSkillPreview={requestedSkillPreview}
          sessionId={session.id}
          selectedWorkerThreadId={selectedWorkerThreadId}
          workerThreadOpenRequestKey={workerThreadOpenRequestKey}
          workerThreads={session.workerThreads}
          projectRoots={workspace.projectRoots}
          workspaceRootPath={workspace.activeProjectRootPath}
          onDebugOpenChange={debug.onOpenChange}
          onOpenBrowserLink={openBrowserLink}
          onSelectedWorkerThreadIdChange={setSelectedWorkerThreadId}
          onRequestedSystemWorkspacePathConsumed={clearRequestedSystemWorkspacePath}
          onRequestedWorkspacePathConsumed={clearRequestedWorkspacePath}
        >
          {(workspaceStageActions) => renderChatPane(workspaceStageActions)}
        </LazyChatWorkspaceStageChrome>
      </Suspense>
    )
  const [debugPanelWidthExpanded, setDebugPanelWidthExpanded] = useState(false)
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
      />
    </Suspense>
  ))

  return (
    <>
      <ChatCommandConsoleEntryPoint
        activeProjectRootPath={workspace.activeProjectRootPath}
        messages={session.messages}
        sessionId={session.id}
        sessionRootPath={session.rootPath}
      />
      {isBrowserLayoutActive ? (
        <Suspense fallback={<ChatWindow mainPane={workspaceChromeChatPane} />}>
          <LazyChatBrowserStageEntryPoint
            key={session.id}
            browserContext={browserContext}
            enterBrowserSite={enterBrowserSite}
            leaveBrowserSite={leaveBrowserSite}
            persistedBrowserNavigationHistory={persistedWorkspace.browserNavigationHistory}
            persistedBrowserNavigationHistoryIndex={
              persistedWorkspace.browserNavigationHistoryIndex
            }
            persistedBrowserSiteUrls={persistedWorkspace.browserSiteUrls}
            forceBrowserLayoutActive={isBrowserLayoutActive}
            browserElementSelection={lastBrowserElementSelection}
            chatPane={workspaceChromeChatPane}
            fullChatPane={fullChatPane}
            chromeState={chromeState}
            debugOpen={debug.open}
            debugPane={debugPane}
            debugSidePaneExpanded={debugPanelWidthExpanded}
            isWorkspaceMutating={execution.isWorkspaceMutating}
            initialBrowserSideChatOpen={shouldOpenBrowserSideChatInitially({
              browserSiteUrl: session.browserSiteUrl,
              isLanding: conversation.isLanding,
            })}
            sessionId={session.id}
            onBrowserElementPicked={composer.addBrowserElementSelection}
            onCurrentBrowserUrlChange={handleCurrentBrowserUrlChange}
            onDryRunRecipe={handleDryRunRecipe}
            onDebugOpenChange={debug.onOpenChange}
            onOpenBrowserHome={onOpenBrowserStartPage}
            requestedBrowserWorkspacePath={requestedBrowserWorkspacePath}
            onRequestedBrowserWorkspacePathConsumed={clearRequestedBrowserWorkspacePath}
          />
        </Suspense>
      ) : isGameLayoutActive ? (
        <Suspense fallback={<ChatWindow mainPane={workspaceChromeChatPane} />}>
          <LazyChatGameStageSurface
            key={session.id}
            sessionId={session.id}
            projectRoot={session.rootPath}
            workspaceSpace={session.space}
            chatPane={workspaceChromeChatPane}
            debugPane={debugPane}
            debugOpen={debug.open}
            onDebugOpenChange={debug.onOpenChange}
          />
        </Suspense>
      ) : debugPane ? (
        <ChatDebugSplitSurface
          mainPane={workspaceChromeChatPane}
          debugPane={debugPane}
          debugSidePaneExpanded={debugPanelWidthExpanded}
        />
      ) : (
        <ChatWindow mainPane={workspaceChromeChatPane} />
      )}
    </>
  )
}

function ChatPage(props: ChatPageProps): ReactElement {
  const selectedRemoteSessionId = useSelectedRemoteSessionId()
  const remoteSessions = useExternalAgentRemoteSessions()
  const remoteSession = selectedRemoteSessionId
    ? remoteSessions.find((session) => session.id === selectedRemoteSessionId)
    : null

  if (remoteSession)
    return <ChatWindow mainPane={<RemoteChatSessionPane session={remoteSession} />} />

  return <LocalChatPage {...props} />
}

export default ChatPage
