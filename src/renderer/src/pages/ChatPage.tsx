/**
 * 聊天路由入口：组合聊天页表面钩子和三块展示表面。
 *
 * 阅读流向：先看聊天页表面钩子，再看分组字段：
 * 浏览器、组合器、会话区、会话、执行和调试。
 */
import {
  lazy,
  type ReactElement,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLatest, useMemoizedFn } from 'ahooks'

import type { BrowserScreenshotArtifact } from '@velaros-ai/capabilities/browser/contracts'
import { ChatThinkingVisibilityProvider } from '@velaros-ai/ui/conversation'
import { Log, optionalWhenLazy, toNullable } from '@velaros-ai/velaros/core'
import { createAbortError } from '@velaros-ai/velaros/core/error'
import { currentPlatform as platformCompatibility } from '@velaros-ai/velaros/core/platform'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChatWindow } from '@/components/chat/ChatWindow'
import {
  resolveBrowserLinkWorkspaceAction,
  shouldOpenBrowserSideChatInitially,
} from '@/features/browser/browserLinkWorkspaceRouting'
import { shouldPresentBrowserWorkspaceStage } from '@/features/browser/browserWorkspacePresentation'
import { useBrowserWorkspaceVisibility } from '@/features/browser/hooks/useBrowserWorkspaceVisibility'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface/index'
import { ChatCommandConsoleEntryPoint } from '@/features/chat/surfaces/ChatCommandConsoleEntryPoint'
import { ChatDebugSplitSurface } from '@/features/chat/surfaces/ChatDebugSplitSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { WorkspaceStartSurface } from '@/features/workspace/WorkspaceLauncher'
import { readLocalAttachmentFile } from '@/hooks/chat/runtime/ipc/chatAttachmentIpcEffects'
import {
  getDisplayedChatSession,
  updateChatSession,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'
import { attachBrowserScreenshotToCurrentComposer } from '@/utils/chat/browserScreenshotComposerAttachment.utils'
import { findWorkspaceRootForPath } from '@/utils/workspace/workspacePath.utils'

const LazyChatBrowserStageEntryPoint = lazy(async () =>
  import('@/features/browser/ChatBrowserStageEntryPoint').then((module) => ({
    default: module.ChatBrowserStageEntryPoint,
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
const log = Log.tag('chat-page')

interface ChatPageProps {
  conversationRefreshKey: number
  browserStartPageActive?: boolean
  onOpenSettingsLocation?: (tab: 'model', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  onCloseBrowserStartPage?: () => void
  onOpenBrowserStartPage?: () => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

interface WorkspaceFileOpenIntent {
  targetSessionId: string
  path: Nullable<string>
  projectRootPath: Nullable<string>
  kind: 'project' | 'browser' | 'system'
}

function ChatExecutionPage({
  conversationRefreshKey,
  browserStartPageActive = false,
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  onCloseBrowserStartPage,
  onOpenBrowserStartPage,
  debugOpen = false,
  onDebugOpenChange,
}: ChatPageProps): ReactElement {
  const { browser, composer, conversation, session, workspace, execution, debug } =
    useChatPageSurface({
      onOpenSettingsLocation,
      onBrowserLayoutActiveChange,
      debugOpen,
      onDebugOpenChange,
    })
  const {
    context: browserContext,
    chrome: chromeState,
    enterBrowserSite,
    leaveBrowserSite,
    persistedWorkspace,
  } = browser
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
  const navigationScope = useMemo(() => ({ sessionId: session.id }), [session.id])
  const committedNavigationScope = useRef<Nullable<typeof navigationScope>>(null)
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
  const isBrowserLayoutActive = shouldPresentBrowserWorkspaceStage(session.resourceView)
  useBrowserWorkspaceVisibility(session.id, isBrowserLayoutActive)
  const browserLinkOpenInFlightRef =
    useRef<Nullable<{ scope: typeof navigationScope; url: string }>>(null)
  const currentBrowserPageUrlRef = useRef<Nullable<string>>(
    toNullable(browserContext?.url ?? session.browserSiteUrl)
  )
  useEffect(() => {
    currentBrowserPageUrlRef.current = toNullable(browserContext?.url ?? session.browserSiteUrl)
  }, [browserContext?.url, session.browserSiteUrl, session.id])
  const handleCurrentBrowserUrlChange = useMemoizedFn((url: Nullable<string>): void => {
    currentBrowserPageUrlRef.current = url
  })
  const openBrowserLink = useCallback(
    async (url: string): Promise<void> => {
      const action = resolveBrowserLinkWorkspaceAction({
        currentView: session.resourceView,
        currentUrl: currentBrowserPageUrlRef.current,
        targetUrl: url,
      })
      if (action.kind === 'ignore') return

      const request = { scope: navigationScope, url: action.url }
      try {
        if (committedNavigationScope.current !== navigationScope) throw createAbortError()
        const pending = browserLinkOpenInFlightRef.current
        if (pending?.scope === navigationScope && pending.url === action.url) return
        browserLinkOpenInFlightRef.current = request
        await enterBrowserSite(action.url)
        if (committedNavigationScope.current !== navigationScope) throw createAbortError()
        updateChatSession(navigationScope.sessionId, (current) => ({
          ...current,
          browserSiteUrl: action.url,
          resourceView: 'browser',
        }))
      } catch (error) {
        log.caught('打开聊天网页链接失败', error, { sessionId: navigationScope.sessionId, url })
        if (error instanceof Error && error.name === 'AbortError') return
        if (committedNavigationScope.current !== navigationScope) return
        messageLatest.current.error({
          title: tLatest.current('browser.navigationFailed'),
          description: translateAppErrorMessage(localeLatest.current, error),
        })
      } finally {
        if (browserLinkOpenInFlightRef.current === request)
          browserLinkOpenInFlightRef.current = null
      }
    },
    [enterBrowserSite, localeLatest, messageLatest, navigationScope, session.resourceView, tLatest]
  )
  useEffect(() => {
    if (browserStartPageActive && browserContext) {
      onCloseBrowserStartPage?.()
    }
  }, [browserContext, browserStartPageActive, onCloseBrowserStartPage])
  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const [fileOpenIntent, setFileOpenIntent] = useState<Nullable<WorkspaceFileOpenIntent>>(null)
  const {
    start: startNavigation,
    isActive: isNavigationActive,
    abandonInFlightRequests: abandonNavigation,
  } = useMonotonicAsyncRequest()
  const [selectedWorkerThreadId, setSelectedWorkerThreadId] = useState<Nullable<string>>(null)
  const [workerThreadOpenRequestKey, setWorkerThreadOpenRequestKey] = useState(0)
  // 未提交的新成员渲染不撤销当前页面；提交换代及卸载才封闭旧请求。
  useLayoutEffect(() => {
    committedNavigationScope.current = navigationScope
    return () => {
      committedNavigationScope.current = null
      abandonNavigation()
      if (browserLinkOpenInFlightRef.current?.scope === navigationScope)
        browserLinkOpenInFlightRef.current = null
    }
  }, [abandonNavigation, navigationScope])
  useEffect(() => {
    // 预览根和打开请求只属于当前会话，切换后不继续沿用。
    setFileOpenIntent((current) => (current?.targetSessionId === session.id ? current : null))
    setSelectedWorkerThreadId(null)
    setWorkerThreadOpenRequestKey(0)
  }, [session.id])
  const openProjectPathInStage = useCallback(
    async (path: string): Promise<boolean> => {
      const normalizedPath = path.trim()
      if (!normalizedPath) return false

      const owningSessionId = navigationScope.sessionId
      if (
        committedNavigationScope.current !== navigationScope ||
        getDisplayedChatSession().id !== owningSessionId
      )
        throw createAbortError()
      const generation = startNavigation()
      const assertCurrentNavigation = (): void => {
        if (
          committedNavigationScope.current !== navigationScope ||
          !isNavigationActive(generation) ||
          getDisplayedChatSession().id !== owningSessionId
        )
          throw createAbortError()
      }
      try {
        // 路径归属决定读取端口；相对路径仅使用当前页面来源，失败不跨端口重试。
        const isBrowserPath =
          browserContext &&
          (platformCompatibility.isAbsolutePathText(normalizedPath)
            ? platformCompatibility.isPathTextInside(normalizedPath, browserContext.workspaceRoot)
            : isBrowserLayoutActive)
        if (isBrowserPath) {
          const preview = await rendererIpc.browser.readBrowserWorkspaceFile(owningSessionId, {
            path: normalizedPath,
            maxChars: 1,
          })
          assertCurrentNavigation()
          if (!preview.ok) return false

          updateChatSession(owningSessionId, (current) => ({ ...current, resourceView: 'browser' }))
          setFileOpenIntent({
            kind: 'browser',
            targetSessionId: owningSessionId,
            path: normalizedPath,
            projectRootPath: null,
          })
          return true
        }

        const projectRoot = findWorkspaceRootForPath(normalizedPath, workspace.projectRoots)
        let canOpenPath = false
        if (projectRoot) {
          canOpenPath = (
            await rendererIpc.project.readProjectFile({
              sessionId: owningSessionId,
              projectRoot: projectRoot.path,
              path: normalizedPath,
              maxChars: 1,
            })
          ).ok
        } else if (workspace.isSystemWorkspaceActive) {
          canOpenPath = (
            await rendererIpc.chat.readLocalAttachmentFile({
              sessionId: owningSessionId,
              path: normalizedPath,
            })
          ).ok
        }
        assertCurrentNavigation()
        if (!canOpenPath) {
          if (projectRoot) {
            const directory = await rendererIpc.project.listProjectDirectory({
              sessionId: owningSessionId,
              projectRoot: projectRoot.path,
              path: normalizedPath,
              limit: 1,
            })
            assertCurrentNavigation()
            if (!directory.ok) return false
          } else if (!workspace.isSystemWorkspaceActive) return false

          const opened = await rendererIpc.system.openPath(owningSessionId, normalizedPath, true)
          assertCurrentNavigation()
          return opened.ok && opened.data.opened
        }

        if (!projectRoot) {
          updateChatSession(owningSessionId, (current) => ({ ...current, resourceView: 'files' }))
          setFileOpenIntent({
            kind: 'system',
            targetSessionId: owningSessionId,
            path: normalizedPath,
            projectRootPath: null,
          })
          return true
        }

        updateChatSession(owningSessionId, (current) => ({ ...current, resourceView: 'files' }))
        setFileOpenIntent({
          kind: 'project',
          targetSessionId: owningSessionId,
          path: normalizedPath,
          projectRootPath: projectRoot.path,
        })

        return true
      } catch (error) {
        // IPC 拒绝也须先检查归属，不能把旧成员的失败交给当前页面。
        assertCurrentNavigation()
        throw error
      }
    },
    [
      browserContext,
      isBrowserLayoutActive,
      isNavigationActive,
      navigationScope,
      startNavigation,
      workspace.isSystemWorkspaceActive,
      workspace.projectRoots,
    ]
  )
  const openWorkerThreadInStage = useMemoizedFn((threadId: string): void => {
    setSelectedWorkerThreadId(threadId)
    setWorkerThreadOpenRequestKey((current) => current + 1)
  })
  const activeFileOpenIntent =
    fileOpenIntent?.targetSessionId === session.id ? fileOpenIntent : null
  const displayedProjectRootPath =
    activeFileOpenIntent?.projectRootPath ?? workspace.activeProjectRootPath
  const displayedWorkspaceSpace = activeFileOpenIntent?.projectRootPath
    ? WorkspaceSpaceKind.Project
    : session.space
  const isSystemWorkspaceStageActive =
    !displayedProjectRootPath && workspace.isSystemWorkspaceActive
  const activeRequestedWorkspacePath =
    activeFileOpenIntent?.kind === 'project' ? activeFileOpenIntent.path : null
  const requestedSystemWorkspacePath =
    isSystemWorkspaceStageActive && activeFileOpenIntent?.kind === 'system'
      ? (activeFileOpenIntent?.path ?? null)
      : null
  const requestedBrowserWorkspacePath =
    isBrowserLayoutActive && activeFileOpenIntent?.kind === 'browser'
      ? (activeFileOpenIntent?.path ?? null)
      : null
  const clearRequestedFileOpenIntent = useCallback((): void => {
    setFileOpenIntent((current) =>
      current === fileOpenIntent && current ? { ...current, path: null } : current
    )
  }, [fileOpenIntent])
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
      workspaceSpace={session.space}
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
        activeWorkspaceSpace={displayedWorkspaceSpace}
        debugOpen={debug.open}
        isSystemWorkspaceActive={isSystemWorkspaceStageActive}
        messages={session.messages}
        requestedWorkspacePath={activeRequestedWorkspacePath}
        requestedSystemWorkspacePath={requestedSystemWorkspacePath}
        sessionId={session.id}
        selectedWorkerThreadId={selectedWorkerThreadId}
        workerThreadOpenRequestKey={workerThreadOpenRequestKey}
        workerThreads={session.workerThreads}
        projectRoots={workspace.projectRoots}
        workspaceRootPath={displayedProjectRootPath}
        onOpenBrowserLink={openBrowserLink}
        onSelectedWorkerThreadIdChange={setSelectedWorkerThreadId}
        onRequestedSystemWorkspacePathConsumed={clearRequestedFileOpenIntent}
        onRequestedWorkspacePathConsumed={clearRequestedFileOpenIntent}
      >
        {(workspaceStageActions) => renderChatPane(workspaceStageActions)}
      </LazyChatWorkspaceStageChrome>
    </Suspense>
  )
  const debugPane = optionalWhenLazy(debug.open, () => (
    <Suspense fallback={null}>
      <LazyChatDebugPaneSurface
        sessionId={session.id}
        onOpenChange={debug.onOpenChange}
        trace={session.trace}
        runtime={session.runtime}
        isStreaming={session.isStreaming}
      />
    </Suspense>
  ))

  return (
    <ChatThinkingVisibilityProvider visible={!!composer.control.input.thinkingVisibility?.value}>
      <ChatCommandConsoleEntryPoint sessionId={session.id} />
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
            chatPane={workspaceChromeChatPane}
            fullChatPane={fullChatPane}
            chromeState={chromeState}
            debugPane={debugPane}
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
            onRequestedBrowserWorkspacePathConsumed={clearRequestedFileOpenIntent}
          />
        </Suspense>
      ) : (
        <ChatDebugSplitSurface mainPane={workspaceChromeChatPane} debugPane={debugPane} />
      )}
    </ChatThinkingVisibilityProvider>
  )
}

export default function ChatPage(props: ChatPageProps): ReactElement {
  const personId = useChatStore((state) => getDisplayedChatSession(state).personId)
  return personId !== undefined ? <ChatExecutionPage {...props} /> : <WorkspaceStartSurface />
}
