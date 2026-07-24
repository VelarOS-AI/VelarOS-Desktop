/**
 * 应用壳：侧边栏与顶栏、主路由组合、独立工作台模式，
 * 以及「页面 ↔ 会话 kind」单向同步与安全重定向。
 */
import { lazy, type ReactElement, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { isFunction, optionalWhen,optionalWhenLazy, toNullable } from '@velaros/core'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import { AppShell } from '@velaros/ui/product/layout/AppShell'
import { suppressWorkbenchProjectAiIndexPromptForRootPath } from '@velaros/workbench/models/project/workbenchProjectAiIndexDecision'

import {
  getWorkspaceSpaceBinding,
  isRootBoundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { Sidebar, TopBar } from '@components/shell'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@components/shell/RenderErrorBoundary'
import { getPageIdFromPath, getPagePath } from '@utils/app/layout.utils'
import {
  isSettingsFocusTarget,
  isSettingsTab,
  type SettingsFocusTarget,
  type SettingsTab,
} from '@utils/settings/settingsRouteGuards'
import {
  getStandaloneWorkbenchProjectId,
  getStandaloneWorkbenchProjectRootPath,
  getStandaloneWorkbenchRegisterProject,
  isStandaloneWorkbenchRoute,
} from '@utils/workbench/workbenchRoute.utils'
import {
  canRenderPageForRuntimeSession,
  DefaultPagePath,
  getPageDefinition,
  getPageDefinitionForSessionKind,
  isPageVisible,
  PageDefinitions,
  type PageGateContext,
  type PageId,
  type PageRouteRenderContext,
  type PageSessionKind,
  renderPageRoute,
} from '@/config/pages.config'

import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { scheduleChatConversationPanePreload } from './features/chat/hooks/useChatConversationPaneLazyLoad'
import { shouldPresentBrowserWorkspaceStage } from './features/chat/models/browserWorkspacePresentation'
import { ChatEmptyPlaceholder } from './features/chat/surfaces/ChatEmptyPlaceholder'
import { ChatWorkspaceStageTopBarControlsId } from './features/chat/surfaces/chatTopBarControlsHost'
import { ProjectWorkspaceSetupPlaceholder } from './features/chat/surfaces/ProjectWorkspaceSetupPlaceholder'
import { DynamicGuideHost, TourHost } from './features/onboarding'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { ChatProvider, useChatAppShell } from './hooks/chat/runtime/hooks/useChat'
import { useCloudFeatureAccess } from './runtime/account/CloudAccountContext'
import {
  dispatchOnboardingProjectBound,
  type OnboardingProjectSource,
} from './utils/onboarding/onboardingInteractionEvents'
import { rendererIpc } from './ipc'

import styles from '@/styles/app/App.module.css'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const
const LazyChatTopBarControls = lazy(async () =>
  import('@/features/chat/surfaces/ChatTopBarControls').then((module) => ({
    default: module.ChatTopBarControls,
  }))
)
const LazyLightEditorPage = lazy(async () =>
  import('./pages/LightEditorPage').then((module) => ({ default: module.LightEditorPage }))
)
const LazyFileHistoryWindowPage = lazy(async () =>
  import('./pages/FileHistoryWindowPage').then((module) => ({
    default: module.FileHistoryWindowPage,
  }))
)
const LazyWorkbenchPage = lazy(async () => import('./pages/WorkbenchPage'))
let chatPagePreload: Nullable<Promise<unknown>> = null

function preloadChatPageRoute(): Promise<unknown> {
  chatPagePreload ??= import('./pages/ChatPage').then((module) => {
    globalThis.performance?.mark('velaros:chat-page:module-loaded')
    return module
  })

  return chatPagePreload
}

function isPageSessionKind(kind: string): kind is PageSessionKind {
  return kind === 'chat'
}

function App(): ReactElement {
  const location = useLocation()

  if (location.pathname === '/light') return <LightEditorApp />

  if (location.pathname === '/file-history') return <FileHistoryWindowApp />

  if (isStandaloneWorkbenchRoute(location.pathname, location.search))
    return (
      <ChatProvider>
        <StandaloneWorkbenchApp
          lockedProjectId={getStandaloneWorkbenchProjectId(location.search)}
          lockedProjectRootPath={getStandaloneWorkbenchProjectRootPath(location.search)}
          registerLockedProject={getStandaloneWorkbenchRegisterProject(location.search)}
        />
      </ChatProvider>
    )

  return (
    <ChatProvider>
      <MainApp />
    </ChatProvider>
  )
}

function LightEditorApp(): ReactElement {
  return (
    <GlobalMessageProvider>
      <Routes>
        <Route
          path="/light"
          element={
            <Suspense fallback={null}>
              <LazyLightEditorPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/light" replace />} />
      </Routes>
    </GlobalMessageProvider>
  )
}

function FileHistoryWindowApp(): ReactElement {
  return (
    <GlobalMessageProvider semanticIconColors={false} position="bottom-right">
      <Routes>
        <Route
          path="/file-history"
          element={
            <Suspense fallback={null}>
              <LazyFileHistoryWindowPage />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to="/file-history" replace />} />
      </Routes>
    </GlobalMessageProvider>
  )
}

function StandaloneWorkbenchApp({
  lockedProjectId,
  lockedProjectRootPath,
  registerLockedProject = false,
}: {
  lockedProjectId: Nullable<string>
  lockedProjectRootPath: Nullable<string>
  registerLockedProject?: boolean
}): ReactElement {
  return (
    <GlobalMessageProvider semanticIconColors={false} position="bottom-right">
      <Routes>
        <Route
          path={getPagePath('workbench')}
          element={
            <Suspense fallback={null}>
              <LazyWorkbenchPage
                standalone
                lockedProjectId={lockedProjectId}
                lockedProjectRootPath={lockedProjectRootPath}
                registerLockedProject={registerLockedProject}
              />
            </Suspense>
          }
        />
        <Route path="*" element={<Navigate to={getPagePath('workbench')} replace />} />
      </Routes>
    </GlobalMessageProvider>
  )
}

function MainApp(): ReactElement {
  const location = useLocation()
  const navigate = useNavigate()
  const { sidebarCollapsed, toggleSidebar } = useLayout()
  const [chatDebugPanelOpen, setChatDebugPanelOpenState] = useState(false)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const featureAccess = useCloudFeatureAccess()
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const [browserStartPageActive, setBrowserStartPageActive] = useState(false)
  // App 外壳只订阅低频切片：流式 delta 不触发根组件重渲染（值比较 selector）。
  const { session: chatShellSession, actions: chatShellActions } = useChatAppShell()
  const page = getPageIdFromPath(location.pathname)
  const pageDefinition = getPageDefinition(page)
  const isChatPage = page === 'chat'
  const pageGateContext: PageGateContext = { debugFeaturesEnabled }
  const isBrowserLayoutCapablePage = isChatPage
  const pageTransitionSignal = isBrowserLayoutCapablePage
    ? `${location.pathname}:${chatShellSession.currentSessionId}`
    : location.pathname
  const previousPageTransitionSignalRef = useRef(pageTransitionSignal)
  const [pageTransitionKey, setPageTransitionKey] = useState(0)
  // 浏览器起始页只属于当前浏览器成员。切到/新建 system 或 project 成员时，即使全局开关
  // 还保留着上一个浏览器成员的恢复意图，也不能继续把浏览器舞台投影到新成员上。
  const isCurrentBrowserWorkspace = shouldPresentBrowserWorkspaceStage(
    chatShellSession.currentSessionSpace
  )
  const effectiveBrowserStartPageActive =
    isBrowserLayoutCapablePage &&
    isCurrentBrowserWorkspace &&
    (browserStartPageActive || !browserLayoutActive)
  const isUnboundProjectWorkspaceActive =
    chatShellSession.hasConversation &&
    isRootBoundSpace(chatShellSession.currentSessionSpace) &&
    !chatShellSession.currentSessionRootPath
  const isChatBrowserLayoutActive = isBrowserLayoutCapablePage && isCurrentBrowserWorkspace
  const {
    tab: requestedTabParam,
    focus: requestedFocusParam,
    request: requestedKeyParam,
  } = useSearchParamValues(settingsSearchParamKeys)
  const requestedTab = optionalWhenLazy(
    isSettingsTab(requestedTabParam),
    () => requestedTabParam as SettingsTab
  )
  const requestedFocus = optionalWhenLazy(
    isSettingsFocusTarget(requestedFocusParam),
    () => requestedFocusParam as SettingsFocusTarget
  )
  const requestedKeyValue = requestedKeyParam ? +requestedKeyParam : Number.NaN
  const requestedKey = optionalWhenLazy(Number.isFinite(requestedKeyValue), () => requestedKeyValue)

  const openSettingsLocation = (tab: SettingsTab, focus: SettingsFocusTarget): void => {
    const searchParams = new URLSearchParams({
      tab,
      focus,
      request: String(Date.now()),
    })
    void navigate({
      pathname: getPagePath('settings'),
      search: searchParams.toString(),
    })
  }

  useEffect(() => {
    if (!isChatPage) return

    void preloadChatPageRoute()
    return scheduleChatConversationPanePreload()
  }, [isChatPage])

  const navigateToPage = (nextPage: PageId): void => {
    void navigate(getPagePath(nextPage))
  }

  const setChatDebugPanelOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setChatDebugPanelOpenState((previous) => (isFunction(next) ? next(previous) : next))
  }, [])
  const openChatDebugPanel = useCallback((): void => {
    if (page !== 'chat') void navigate(getPagePath('chat'))
    setChatDebugPanelOpen(true)
  }, [navigate, page, setChatDebugPanelOpen])
  const openBrowserStartPage = useCallback((): void => {
    if (!chatShellActions.selectOrCreateActiveSessionBrowserWorkspaceContext()) return

    setBrowserStartPageActive(true)
  }, [chatShellActions.selectOrCreateActiveSessionBrowserWorkspaceContext])
  // 侧边栏新增浏览器工作区后进入浏览器：成员已由 chatShellActions.addWorkspaceToFolder 创建+选中，这里只翻起始页开关。
  const showBrowserStartPage = useCallback((): void => {
    setBrowserStartPageActive(true)
  }, [])
  const launchWorkspace = useCallback(
    async (space: WorkspaceSpaceKind): Promise<void> => {
      // 空间可组装（宪章 §2）：启动行为按绑定语义分派——none 直接开聊，root 先建未绑定成员，
      // site 建成员后翻开起始页。
      const binding = getWorkspaceSpaceBinding(space)
      if (binding === 'none') {
        chatShellActions.startNewChat()
        return
      }

      if (binding === 'root') {
        const folderId = chatShellActions.startNewFolder('chat')
        const added = await chatShellActions.addWorkspaceToFolder(folderId, space, {
          deferProjectBinding: true,
          forceNew: true,
        })
        if (!added) throw new AppError('CONFLICT', '无法创建项目工作区。')
        return
      }

      const folderId = chatShellActions.startNewFolder('chat')
      const added = await chatShellActions.addWorkspaceToFolder(folderId, space)
      if (added && binding === 'site') setBrowserStartPageActive(true)
    },
    [
      chatShellActions.addWorkspaceToFolder,
      chatShellActions.startNewChat,
      chatShellActions.startNewFolder,
    ]
  )
  const bindActiveProjectWorkspaceFolder = useCallback(
    async (projectRef: string, source: OnboardingProjectSource): Promise<void> => {
      const folderId = chatShellSession.currentSessionFolderId
      const added = await chatShellActions.addWorkspaceToFolder(
        folderId,
        WorkspaceSpaceKind.Project,
        {
          projectRef,
        }
      )
      if (!added) throw new AppError('CONFLICT', '项目工作区已不可用。')
      // 空项目没有可分析的代码；记录“稍后构建”决策，避免 Workbench 自动弹出 CodeGraph。
      // 用户后续仍可从工作台右上角主动开始构建。
      if (source === 'new') {
        suppressWorkbenchProjectAiIndexPromptForRootPath(projectRef)
      }
      dispatchOnboardingProjectBound(projectRef, source)
    },
    [chatShellActions.addWorkspaceToFolder, chatShellSession.currentSessionFolderId]
  )
  const openPendingProjectWorkspaceFolder = useCallback(async (): Promise<void> => {
    const projectRef = toNullable(
      toNullable(Result.unwrap(await rendererIpc.workspace.pickDirectory()))?.trim()
    )
    if (projectRef) await bindActiveProjectWorkspaceFolder(projectRef, 'existing')
  }, [bindActiveProjectWorkspaceFolder])
  const createPendingProjectWorkspaceFolder = useCallback(
    async (name: string): Promise<void> => {
      const projectRef = Result.unwrap(await rendererIpc.workspace.createProjectDirectory(name))
      await bindActiveProjectWorkspaceFolder(projectRef, 'new')
    },
    [bindActiveProjectWorkspaceFolder]
  )
  // 顶部切换器「+」在当前 folder 新增一个工作区；项目先进入选择页，浏览器直接进入起始页。
  const addWorkspaceToActiveFolder = useCallback(
    async (space: WorkspaceSpaceKind): Promise<void> => {
      // 与 launchWorkspace 同款：按绑定语义分派（root 先建未绑定成员，site 建后翻起始页）。
      const binding = getWorkspaceSpaceBinding(space)
      if (binding === 'root') {
        const folderId = chatShellSession.currentSessionFolderId
        const added = await chatShellActions.addWorkspaceToFolder(folderId, space, {
          deferProjectBinding: true,
          forceNew: true,
        })
        if (!added) throw new AppError('CONFLICT', '无法创建项目工作区。')
        return
      }

      const added = await chatShellActions.addWorkspaceToFolder(
        chatShellSession.currentSessionFolderId,
        space,
        undefined
      )
      if (added && binding === 'site') setBrowserStartPageActive(true)
    },
    [chatShellActions.addWorkspaceToFolder, chatShellSession.currentSessionFolderId]
  )
  const closeBrowserStartPage = useCallback((): void => {
    setBrowserStartPageActive(false)
    setBrowserLayoutActive(false)
  }, [])

  const handleBrowserLayoutActiveChange = useCallback((active: boolean): void => {
    // 侧边栏展开状态属于用户偏好；浏览器布局装载/卸载不能替用户改写它。
    setBrowserLayoutActive(active)
  }, [])

  useEffect(() => {
    if (previousPageTransitionSignalRef.current === pageTransitionSignal) return

    previousPageTransitionSignalRef.current = pageTransitionSignal
    setPageTransitionKey((key) => key + 1)
  }, [pageTransitionSignal])

  useEffect(() => {
    if (featureAccess.resolved && page === 'workbench' && !featureAccess.workbenchEditor) {
      void navigate(DefaultPagePath, { replace: true })
      return
    }

    if (!isPageVisible(pageDefinition, pageGateContext)) {
      void navigate(DefaultPagePath, { replace: true })
      return
    }

    // 仅让 URL 跟随会话类型，避免反向改 kind；首屏恢复会话时常用 navigate 规避路由竞态。
    if (!canRenderPageForRuntimeSession(pageDefinition, chatShellSession.currentSessionKind)) {
      const sessionPageDefinition = isPageSessionKind(chatShellSession.currentSessionKind)
        ? getPageDefinitionForSessionKind(chatShellSession.currentSessionKind)
        : null
      if (sessionPageDefinition && isPageVisible(sessionPageDefinition, pageGateContext)) {
        void navigate(sessionPageDefinition.path, { replace: true })
        return
      }

      if (pageDefinition.sessionKind === 'chat') {
        chatShellActions.ensureSessionKind('chat')
        return
      }

      void navigate(DefaultPagePath, { replace: true })
    }
  }, [
    chatShellSession.currentSessionKind,
    debugFeaturesEnabled,
    featureAccess.resolved,
    featureAccess.workbenchEditor,
    chatShellActions.ensureSessionKind,
    navigate,
    page,
    pageDefinition,
    requestedTabParam,
  ])

  const chatTopBarSession = isPageSessionKind(chatShellSession.currentSessionKind)
    ? {
        id: chatShellSession.currentSessionId,
        kind: chatShellSession.currentSessionKind,
        space: chatShellSession.currentSessionSpace,
        projectRef: chatShellSession.currentSessionRootPath,
        // 活跃成员为 activeMemberSessionId；同 folder 全部成员投影为各工作区，供切换器列出。
        activeMemberSessionId: chatShellSession.currentSessionId,
        workspaceContexts: chatShellSession.activeFolderMemberProjections,
        workspaceVersion: chatShellSession.currentSessionWorkspaceVersion,
      }
    : null

  const chatWorkspaceStageTopActions = isBrowserLayoutCapablePage && (
    <div id={ChatWorkspaceStageTopBarControlsId} className={styles.emptyTopBarControlsHost} />
  )
  const chatTopBarActions = optionalWhen(
    isBrowserLayoutCapablePage && !!chatTopBarSession,
    <Suspense fallback={null}>
      <LazyChatTopBarControls
        currentSession={chatTopBarSession!}
        enabled={isBrowserLayoutCapablePage}
        region="actions"
        showWorkspaceSwitcher={chatShellSession.hasStartedChatSession}
        browserStartPageActive={effectiveBrowserStartPageActive}
        onSelectProjectWorkspaceContext={
          chatShellActions.selectOrCreateActiveSessionProjectWorkspaceContext
        }
        onSelectBrowserWorkspaceContext={
          chatShellActions.selectOrCreateActiveSessionBrowserWorkspaceContext
        }
        onSelectSystemWorkspaceContext={
          chatShellActions.selectOrCreateActiveSessionSystemWorkspaceContext
        }
        onCloseBrowserStartPage={closeBrowserStartPage}
        onOpenBrowserStartPage={optionalWhen(isBrowserLayoutCapablePage, openBrowserStartPage)}
      />
    </Suspense>
  )
  const chatSpaceDock = optionalWhen(
    isBrowserLayoutCapablePage && chatShellSession.hasConversation && !!chatTopBarSession,
    <div
      className={styles.chatSpaceDock}
      data-chat-space-dock
      data-tour-include-menu-panels="workspace-dock"
    >
      <Suspense fallback={null}>
        <LazyChatTopBarControls
          currentSession={chatTopBarSession!}
          enabled={isBrowserLayoutCapablePage}
          region="dock"
          showWorkspaceSwitcher
          browserStartPageActive={effectiveBrowserStartPageActive}
          onSelectProjectWorkspaceContext={
            chatShellActions.selectOrCreateActiveSessionProjectWorkspaceContext
          }
          onSelectBrowserWorkspaceContext={
            chatShellActions.selectOrCreateActiveSessionBrowserWorkspaceContext
          }
          onSelectSystemWorkspaceContext={
            chatShellActions.selectOrCreateActiveSessionSystemWorkspaceContext
          }
          onSelectWorkspaceContext={chatShellActions.selectActiveSessionWorkspaceContext}
          onAddWorkspace={addWorkspaceToActiveFolder}
          onCloseBrowserStartPage={closeBrowserStartPage}
          onOpenBrowserStartPage={optionalWhen(isBrowserLayoutCapablePage, openBrowserStartPage)}
        />
      </Suspense>
    </div>
  )
  const topBarRightSlot = optionalWhenLazy(
    chatTopBarActions || chatWorkspaceStageTopActions,
    () => (
      <>
        {chatWorkspaceStageTopActions}
        {!isChatBrowserLayoutActive && chatTopBarActions}
      </>
    )
  )
  const appHeader = (
    <div className={styles.appHeaderLayer}>
      <TopBar
        actions={{
          rightSlot: topBarRightSlot,
        }}
      />
      {chatSpaceDock}
    </div>
  )
  const routeRenderContext: PageRouteRenderContext = {
    currentSessionKind: chatShellSession.currentSessionKind,
    chat: {
      conversationVersion: chatShellSession.conversationVersion,
      browserStartPageActive: effectiveBrowserStartPageActive,
      debugOpen: chatDebugPanelOpen,
      onCloseBrowserStartPage: closeBrowserStartPage,
      onBrowserLayoutActiveChange: handleBrowserLayoutActiveChange,
      onDebugOpenChange: setChatDebugPanelOpen,
      onOpenBrowserStartPage: openBrowserStartPage,
      onOpenSettingsLocation: openSettingsLocation,
    },
    settings: {
      requestedTab,
      requestedFocus,
      requestedKey,
    },
  }

  return (
    <GlobalMessageProvider
      semanticIconColors={page !== 'workbench'}
      position={page === 'workbench' ? 'bottom-right' : 'top-right'}
    >
      <AppShell
        sidebarCollapsed={sidebarCollapsed}
        sidebar={
          <Sidebar
            control={{
              activePageId: page,
              onNavigate: navigateToPage,
              collapsed: sidebarCollapsed,
              onToggleSidebar: toggleSidebar,
              onOpenChatDebugPanel: openChatDebugPanel,
              onShowBrowserStartPage: showBrowserStartPage,
            }}
          />
        }
        header={appHeader}
      >
        <div className={styles.pageTransitionRoot}>
          {isUnboundProjectWorkspaceActive && isChatPage ? (
            <ProjectWorkspaceSetupPlaceholder
              onCreateFolder={createPendingProjectWorkspaceFolder}
              onOpenFolder={openPendingProjectWorkspaceFolder}
            />
          ) : !chatShellSession.hasConversation && isChatPage ? (
            <ChatEmptyPlaceholder onLaunchWorkspace={launchWorkspace} />
          ) : (
            <Routes>
              <Route path="/" element={<Navigate to={DefaultPagePath} replace />} />
              {PageDefinitions.map((definition) => (
                <Route
                  key={definition.id}
                  path={definition.path}
                  element={renderPageRoute(definition, routeRenderContext, pageGateContext)}
                />
              ))}
              <Route path="*" element={<Navigate to={DefaultPagePath} replace />} />
            </Routes>
          )}
          {pageTransitionKey > 0 && (
            <div
              key={pageTransitionKey}
              className={styles.pageTransitionSweep}
              data-testid="page-transition-sweep"
              aria-hidden="true"
            />
          )}
        </div>
      </AppShell>
      {/* 引导子树独立降级：引导层任何渲染异常只让引导消失，不许砸主界面。 */}
      <RenderErrorBoundary
        scope="onboarding-tour"
        selfHeal={renderErrorSelfHealPort}
        fallback={() => null}
      >
        <TourHost />
        <DynamicGuideHost />
      </RenderErrorBoundary>
    </GlobalMessageProvider>
  )
}

export default App
