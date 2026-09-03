/**
 * 聊天路由入口：组合聊天页表面钩子和三块展示表面。
 *
 * 阅读流向：先看聊天页表面钩子，再看分组字段：
 * 浏览器、组合器、会话区、会话、执行和调试。
 */
import { lazy, type ReactElement, Suspense, useEffect, useRef, useState } from 'react'
import {
  resolveBrowserLinkWorkspaceAction,
  shouldOpenBrowserSideChatInitially,
} from '@mods/browser/renderer/features/chat/browserLinkWorkspaceRouting'
import { shouldPresentBrowserWorkspaceStage } from '@mods/browser/renderer/features/chat/browserWorkspacePresentation'
import {
  DesktopModBrowserWorkspaceSurface,
  DesktopModChatSessionBoundaries,
} from '@mods/rendererCatalog'
import { ChatGptPluginChatSessionBoundary } from '@plugins/chatgpt/renderer/contribution'
import type { AgentDeveloperContext, AgentSurfaceId } from '@velaros-ai/agent/protocol'
import type { BrowserScreenshotArtifact } from '@velaros-ai/browser/core/contracts'
import { last, Log, optionalWhenLazy, toNullable } from '@velaros-ai/core'
import type { ChatInputSkillOption } from '@velaros-ai/ui/conversation/composer'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChatWindow } from '@components/chat/ChatWindow'
import { readLocalAttachmentFile } from '@hooks/chat/runtime/ipc/chatAttachmentIpcEffects'
import { useLatest, useMemoizedFn } from '@hooks/generic'
import { useSpaceRuntimeAvailability } from '@hooks/workspace/useSpaceRuntimeGates'
import { attachBrowserScreenshotToCurrentComposer } from '@utils/chat/browserScreenshotComposerAttachment.utils'
import { findWorkspaceRootForPath } from '@utils/workspace/workspacePath.utils'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatCommandConsoleEntryPoint } from '@/features/chat/surfaces/ChatCommandConsoleEntryPoint'
import { ChatDebugSplitSurface } from '@/features/chat/surfaces/ChatDebugSplitSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import type { ChatWorkspaceStageSkillPreview } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { useModToolCardRegistrations } from '@/features/shell/contributions/modToolCardChannel'
import { useShellModOverview } from '@/features/shell/contributions/useShellContributions'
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
  onOpenSettingsLocation?: (tab: 'model' | 'tools', focus: 'provider') => void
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
  const activeSessionIdRef = useLatest(session.id)
  const handleBrowserScreenshotCaptured = useMemoizedFn(
    async (targetSessionId: string, screenshot: BrowserScreenshotArtifact): Promise<boolean> =>
      attachBrowserScreenshotToCurrentComposer({
        targetSessionId,
        screenshot,
        getActiveSessionId: () => activeSessionIdRef.current,
        readAttachmentFile: readLocalAttachmentFile,
        attachFiles: composer.attachFiles,
      })
  )
  const browserModAvailable = useSpaceRuntimeAvailability(WorkspaceSpaceKind.Browser).available
  const isBrowserLayoutActive =
    browserModAvailable && shouldPresentBrowserWorkspaceStage(session.space)
  const modShellOverview = useShellModOverview()
  // Mod 工具卡渲染器注册在页面层，与具体布局外壳解耦。
  useModToolCardRegistrations(modShellOverview)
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
    if (!browserModAvailable) {
      window.open(action.url, '_blank', 'noopener,noreferrer')
      return
    }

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
  const workspaceChromeChatPane = isBrowserLayoutActive ? (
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
          <DesktopModBrowserWorkspaceSurface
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
            debugPane={debugPane}
            debugSidePaneExpanded={debugPanelWidthExpanded}
            isWorkspaceMutating={execution.isWorkspaceMutating}
            initialBrowserSideChatOpen={shouldOpenBrowserSideChatInitially({
              browserSiteUrl: session.browserSiteUrl,
              isLanding: conversation.isLanding,
            })}
            sideChatNavigatorAvailable={!conversation.isLanding}
            sessionId={session.id}
            onBrowserElementPicked={composer.addBrowserElementSelection}
            onScreenshotCaptured={handleBrowserScreenshotCaptured}
            onCurrentBrowserUrlChange={handleCurrentBrowserUrlChange}
            onOpenBrowserHome={onOpenBrowserStartPage}
            requestedBrowserWorkspacePath={requestedBrowserWorkspacePath}
            onRequestedBrowserWorkspacePathConsumed={clearRequestedBrowserWorkspacePath}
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
  return (
    <ChatGptPluginChatSessionBoundary>
      <DesktopModChatSessionBoundaries>
        <LocalChatPage {...props} />
      </DesktopModChatSessionBoundaries>
    </ChatGptPluginChatSessionBoundary>
  )
}

export default ChatPage
