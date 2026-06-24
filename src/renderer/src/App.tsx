/**
 * 应用壳：侧边栏与顶栏、主路由组合、独立工作台模式，
 * 以及「页面 ↔ 会话 kind」单向同步与安全重定向。
 */
import { lazy, type ReactElement, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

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
  isStandaloneWorkbenchRoute,
} from '@utils/workbench/workbenchRoute.utils'
import {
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
import { ChatWorkspaceStageTopBarControlsId } from './features/chat/surfaces/chatTopBarControlsHost'
import { scheduleChatConversationPanePreload } from './features/chat/hooks/useChatConversationPaneLazyLoad'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { ChatProvider, useChat } from './hooks/chat/runtime/hooks/useChat'
import { hasActiveWorkspaceCrewRun } from './hooks/chat/runtime/ipc/chatWorkspaceCrewProjection.pure'
import type { ChatSession } from './hooks/chat/runtime/models/chatTypes'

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
const LazyWorkbenchPage = lazy(async () => import('./pages/WorkbenchPage'))
let chatPagePreload: Nullable<Promise<unknown>> = null

const StartupTimingMarks = new Set<string>()

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV || StartupTimingMarks.has(label)) return

  StartupTimingMarks.add(label)
  performance.mark(`velaros:${label}`)
}

function preloadChatPageRoute(): Promise<unknown> {
  markStartupTiming('chat-page-preload:start')
  chatPagePreload ??= import('./pages/ChatPage').then((module) => {
    markStartupTiming('chat-page-preload:done')
    return module
  })

  return chatPagePreload
}

function isPageSessionKind(kind: string): kind is PageSessionKind {
  return kind === 'chat' || kind === 'dev'
}

function hasSessionOrWorkspaceContextMessages(
  session: Pick<ChatSession, 'messages' | 'messagePaging' | 'workspaceContexts'>
): boolean {
  if (!session.messages.isEmpty || (session.messagePaging?.totalCount ?? 0) > 0) return true

  return session.workspaceContexts.some(
    (context) => !context.messages.isEmpty || (context.messagePaging?.totalCount ?? 0) > 0
  )
}

function App(): ReactElement {
  const location = useLocation()

  if (location.pathname === '/light') return <LightEditorApp />

  if (isStandaloneWorkbenchRoute(location.pathname, location.search))
    return (
      <StandaloneWorkbenchApp lockedProjectId={getStandaloneWorkbenchProjectId(location.search)} />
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

function StandaloneWorkbenchApp({
  lockedProjectId,
}: {
  lockedProjectId: Nullable<string>
}): ReactElement {
  return (
    <GlobalMessageProvider>
      <Routes>
        <Route
          path={getPagePath('workbench')}
          element={
            <Suspense fallback={null}>
              <LazyWorkbenchPage standalone lockedProjectId={lockedProjectId} />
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
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const [browserStartPageActive, setBrowserStartPageActive] = useState(false)
  const {
    currentSession,
    conversationVersion,
    isStreaming,
    runtime,
    ensureSessionKind,
    bindActiveSessionProject,
    selectActiveSessionWorkspaceContext,
    selectOrCreateActiveSessionProjectWorkspaceContext,
  } = useChat()
  const browserLayoutWasActiveRef = useRef(false)
  const previousPagePathRef = useRef(location.pathname)
  const [pageTransitionKey, setPageTransitionKey] = useState(0)
  const page = getPageIdFromPath(location.pathname)
  const pageDefinition = getPageDefinition(page)
  const isChatPage = page === 'chat'
  const pageGateContext: PageGateContext = { debugFeaturesEnabled }
  const devWorkbenchEnabled = isPageVisible(getPageDefinition('devWorkbench'), pageGateContext)
  const isDevWorkbenchPage =
    page === 'devWorkbench' && devWorkbenchEnabled && currentSession.kind === 'dev'
  const isBrowserLayoutCapablePage = isChatPage || isDevWorkbenchPage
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
    setBrowserStartPageActive(true)
  }, [])
  const closeBrowserStartPage = useCallback((): void => {
    setBrowserStartPageActive(false)
    setBrowserLayoutActive(false)
    browserLayoutWasActiveRef.current = false
  }, [])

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
    if (previousPagePathRef.current === location.pathname) return

    previousPagePathRef.current = location.pathname
    setPageTransitionKey((key) => key + 1)
  }, [location.pathname])

  useEffect(() => {
    if (page === 'settings' && requestedTabParam === 'memory') {
      void navigate(getPagePath('memory'), { replace: true })
      return
    }

    if (!isPageVisible(pageDefinition, pageGateContext)) {
      void navigate(DefaultPagePath, { replace: true })
      return
    }

    // 仅让 URL 跟随会话类型，避免反向改 kind；首屏恢复会话时常用 navigate 规避路由竞态。
    if (pageDefinition.sessionKind && currentSession.kind !== pageDefinition.sessionKind) {
      const sessionPageDefinition = isPageSessionKind(currentSession.kind)
        ? getPageDefinitionForSessionKind(currentSession.kind)
        : null
      if (sessionPageDefinition && isPageVisible(sessionPageDefinition, pageGateContext)) {
        void navigate(sessionPageDefinition.path, { replace: true })
        return
      }

      if (pageDefinition.sessionKind === 'chat') {
        ensureSessionKind('chat')
        return
      }

      void navigate(DefaultPagePath, { replace: true })
    }
  }, [
    currentSession.kind,
    debugFeaturesEnabled,
    ensureSessionKind,
    navigate,
    page,
    pageDefinition,
    requestedTabParam,
  ])

  const isChatWorkspaceSwitchLocked =
    isStreaming ||
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input'
  const hasStartedChatSession = hasSessionOrWorkspaceContextMessages(currentSession)
  const chatTopBarSession = isPageSessionKind(currentSession.kind)
    ? {
        id: currentSession.id,
        kind: currentSession.kind,
        projectRef: currentSession.projectRef,
        workspaceVersion: currentSession.workspaceVersion,
        activeWorkspaceContextId: currentSession.activeWorkspaceContextId,
        workspaceContexts: currentSession.workspaceContexts.map((context) => ({
          id: context.id,
          title: context.title,
          rootPath: context.rootPath,
          isStreaming: context.isStreaming || hasActiveWorkspaceCrewRun(context.crewAgentRuns),
          runtimeStatus: context.runtime.status,
        })),
      }
    : null

  const chatWorkspaceStageTopActions = isBrowserLayoutCapablePage ? (
    <div id={ChatWorkspaceStageTopBarControlsId} className={styles.emptyTopBarControlsHost} />
  ) : null
  const chatTopBarActions = optionalWhen(
    isBrowserLayoutCapablePage && !!chatTopBarSession,
    <Suspense fallback={null}>
      <LazyChatTopBarControls
        currentSession={chatTopBarSession!}
        enabled={isBrowserLayoutCapablePage}
        isBrowserLayoutActive={isChatBrowserLayoutActive}
        isChatPage={isBrowserLayoutCapablePage}
        isWorkspaceSwitchLocked={isChatWorkspaceSwitchLocked}
        region="actions"
        showWorkspaceSwitcher={hasStartedChatSession}
        browserStartPageActive={effectiveBrowserStartPageActive}
        onBindActiveSessionProject={bindActiveSessionProject}
        onSelectWorkspaceContext={selectActiveSessionWorkspaceContext}
        onSelectProjectWorkspaceContext={selectOrCreateActiveSessionProjectWorkspaceContext}
        onCloseBrowserStartPage={closeBrowserStartPage}
        onOpenBrowserStartPage={optionalWhen(isBrowserLayoutCapablePage, openBrowserStartPage)}
      />
    </Suspense>
  )
  const chatSpaceDock = optionalWhen(
    isBrowserLayoutCapablePage && hasStartedChatSession && !!chatTopBarSession,
    <div className={styles.chatSpaceDock} data-chat-space-dock>
      <Suspense fallback={null}>
        <LazyChatTopBarControls
          currentSession={chatTopBarSession!}
          enabled={isBrowserLayoutCapablePage}
          isBrowserLayoutActive={isChatBrowserLayoutActive}
          isChatPage={isBrowserLayoutCapablePage}
          isWorkspaceSwitchLocked={isChatWorkspaceSwitchLocked}
          region="dock"
          showWorkspaceSwitcher={hasStartedChatSession}
          browserStartPageActive={effectiveBrowserStartPageActive}
          onBindActiveSessionProject={bindActiveSessionProject}
          onSelectWorkspaceContext={selectActiveSessionWorkspaceContext}
          onSelectProjectWorkspaceContext={selectOrCreateActiveSessionProjectWorkspaceContext}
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
        meta={{
          contextControl: optionalWhen(
            isBrowserLayoutCapablePage && !!chatTopBarSession,
            <Suspense fallback={null}>
              <LazyChatTopBarControls
                currentSession={chatTopBarSession!}
                enabled={isBrowserLayoutCapablePage}
                isBrowserLayoutActive={isChatBrowserLayoutActive}
                isChatPage={isBrowserLayoutCapablePage}
                isWorkspaceSwitchLocked={isChatWorkspaceSwitchLocked}
                region="context"
                showWorkspaceSwitcher={hasStartedChatSession}
                browserStartPageActive={effectiveBrowserStartPageActive}
                onBindActiveSessionProject={bindActiveSessionProject}
                onSelectWorkspaceContext={selectActiveSessionWorkspaceContext}
                onSelectProjectWorkspaceContext={selectOrCreateActiveSessionProjectWorkspaceContext}
                onCloseBrowserStartPage={closeBrowserStartPage}
                onOpenBrowserStartPage={optionalWhen(
                  isBrowserLayoutCapablePage,
                  openBrowserStartPage
                )}
              />
            </Suspense>
          ),
          contextControlLayout: isChatBrowserLayoutActive ? 'fill' : 'auto',
        }}
        actions={{
          rightSlot: topBarRightSlot,
        }}
      />
      {chatSpaceDock}
    </div>
  )
  const routeRenderContext: PageRouteRenderContext = {
    currentSessionKind: currentSession.kind,
    chat: {
      conversationVersion,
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
    <GlobalMessageProvider>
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
            }}
          />
        }
        header={appHeader}
      >
        <div className={styles.pageTransitionRoot}>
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
          {pageTransitionKey > 0 ? (
            <div
              key={pageTransitionKey}
              className={styles.pageTransitionSweep}
              data-testid="page-transition-sweep"
              aria-hidden="true"
            />
          ) : null}
        </div>
      </AppShell>
    </GlobalMessageProvider>
  )
}

export default App
