/**
 * 应用壳：侧边栏与顶栏、主路由组合、独立工作台模式，
 * 以及「页面 ↔ 会话 kind」单向同步与安全重定向。
 */
import { lazy, type ReactElement, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppShell } from '@velaros/ui/product/layout/AppShell'

import { Sidebar, TopBar } from '@components/shell'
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
import { ChatEmptyPlaceholder } from './features/chat/surfaces/ChatEmptyPlaceholder'
import { ChatWorkspaceStageTopBarControlsId } from './features/chat/surfaces/chatTopBarControlsHost'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { ChatProvider, useChatAppShell } from './hooks/chat/runtime/hooks/useChat'
import { useCloudFeatureAccess } from './runtime/account/CloudAccountContext'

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
  chatPagePreload ??= import('./pages/ChatPage')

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
      <StandaloneWorkbenchApp
        lockedProjectId={getStandaloneWorkbenchProjectId(location.search)}
        lockedProjectRootPath={getStandaloneWorkbenchProjectRootPath(location.search)}
        registerLockedProject={getStandaloneWorkbenchRegisterProject(location.search)}
      />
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
  const { sidebarCollapsed, setSidebarCollapsed, toggleSidebar } = useLayout()
  const [chatDebugPanelOpen, setChatDebugPanelOpenState] = useState(false)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const featureAccess = useCloudFeatureAccess()
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const [browserStartPageActive, setBrowserStartPageActive] = useState(false)
  // App 外壳只订阅低频切片：流式 delta 不触发根组件重渲染（值比较 selector）。
  const { session: chatShellSession, actions: chatShellActions } = useChatAppShell()
  const browserLayoutWasActiveRef = useRef(false)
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
  const effectiveBrowserStartPageActive = isBrowserLayoutCapablePage && browserStartPageActive
  const isChatBrowserLayoutActive =
    isBrowserLayoutCapablePage && (browserLayoutActive || effectiveBrowserStartPageActive)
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
  // 顶部切换器「+」在当前 folder 新增一个工作区（系统/浏览器直接建，项目走选目录）；浏览器顺带进入。
  const addWorkspaceToActiveFolder = useCallback(
    (space: WorkspaceSpaceKind): Promise<void> =>
      chatShellActions.addWorkspaceToFolder(chatShellSession.currentSessionFolderId, space).then((added) => {
        if (added && space === WorkspaceSpaceKind.Browser) setBrowserStartPageActive(true)
      }),
    [chatShellActions.addWorkspaceToFolder, chatShellSession.currentSessionFolderId]
  )
  const closeBrowserStartPage = useCallback((): void => {
    setBrowserStartPageActive(false)
    setBrowserLayoutActive(false)
    browserLayoutWasActiveRef.current = false
    setSidebarCollapsed(false)
  }, [setSidebarCollapsed])

  const handleBrowserLayoutActiveChange = useCallback(
    (active: boolean): void => {
      setBrowserLayoutActive(active)
      // 首次进入浏览器布局时自动收起侧栏，释放横向空间；仅在该过渡沿线上触发一次。
      if (active && !browserLayoutWasActiveRef.current && !sidebarCollapsed) {
        setSidebarCollapsed(true)
      }
      browserLayoutWasActiveRef.current = active
    },
    [setSidebarCollapsed, sidebarCollapsed]
  )

  useEffect(() => {
    if (previousPageTransitionSignalRef.current === pageTransitionSignal) return

    previousPageTransitionSignalRef.current = pageTransitionSignal
    setPageTransitionKey((key) => key + 1)
  }, [pageTransitionSignal])

  useEffect(() => {
    if (page === 'settings' && requestedTabParam === 'memory') {
      void navigate(getPagePath('memory'), { replace: true })
      return
    }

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
        onSelectProjectWorkspaceContext={chatShellActions.selectOrCreateActiveSessionProjectWorkspaceContext}
        onSelectBrowserWorkspaceContext={chatShellActions.selectOrCreateActiveSessionBrowserWorkspaceContext}
        onSelectSystemWorkspaceContext={chatShellActions.selectOrCreateActiveSessionSystemWorkspaceContext}
        onCloseBrowserStartPage={closeBrowserStartPage}
        onOpenBrowserStartPage={optionalWhen(isBrowserLayoutCapablePage, openBrowserStartPage)}
      />
    </Suspense>
  )
  const chatSpaceDock = optionalWhen(
    isBrowserLayoutCapablePage && chatShellSession.hasConversation && !!chatTopBarSession,
    <div className={styles.chatSpaceDock} data-chat-space-dock>
      <Suspense fallback={null}>
        <LazyChatTopBarControls
          currentSession={chatTopBarSession!}
          enabled={isBrowserLayoutCapablePage}
          region="dock"
          showWorkspaceSwitcher
          browserStartPageActive={effectiveBrowserStartPageActive}
          onSelectProjectWorkspaceContext={chatShellActions.selectOrCreateActiveSessionProjectWorkspaceContext}
          onSelectBrowserWorkspaceContext={chatShellActions.selectOrCreateActiveSessionBrowserWorkspaceContext}
          onSelectSystemWorkspaceContext={chatShellActions.selectOrCreateActiveSessionSystemWorkspaceContext}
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
          {!chatShellSession.hasConversation && isChatPage ? (
            <ChatEmptyPlaceholder />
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
          {(pageTransitionKey > 0) && (
            <div
              key={pageTransitionKey}
              className={styles.pageTransitionSweep}
              data-testid="page-transition-sweep"
              aria-hidden="true"
            />
          )}
        </div>
      </AppShell>
    </GlobalMessageProvider>
  )
}

export default App
