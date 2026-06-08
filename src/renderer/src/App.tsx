/**
 * 应用壳：侧边栏与顶栏、主路由组合、独立工作台模式，
 * 以及「页面 ↔ 会话 kind」单向同步与安全重定向。
 */
import {
  lazy,
  type ReactElement,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { BugIcon } from '@phosphor-icons/react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { AppShell } from '@velaros/ui/product/layout/AppShell'

import type { ChatMessage } from '@velaros/core/types'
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
  renderPageRoute,
} from '@/config/pages.config'
import { useI18n } from '@/i18n'

import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { ChatProvider, useChat } from './hooks/chat/runtime/hooks/useChat'
import { scheduleChatConversationPanePreload } from './features/chat/hooks/useChatConversationPaneLazyLoad'

import styles from '@/styles/app/App.module.css'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const
const BROWSER_TOPBAR_CONTROLS_ID = 'browser-topbar-controls'
const DEV_WORKBENCH_TOPBAR_CONTROLS_ID = 'dev-workbench-topbar-controls'
const LazyWorkspaceGitCommitControl = lazy(async () =>
  import('@components/business/git/WorkspaceGitCommitControl').then((module) => ({
    default: module.WorkspaceGitCommitControl,
  }))
)
const LazyWorkspaceSessionControl = lazy(async () =>
  import('@components/business/workspace/WorkspaceSessionControl').then((module) => ({
    default: module.WorkspaceSessionControl,
  }))
)
const LazyChatSessionBranchTopBarControl = lazy(async () =>
  import('@components/chat/ChatSessionBranchTopBarControl').then((module) => ({
    default: module.ChatSessionBranchTopBarControl,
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

function getLatestUserMessageId(messages: ChatMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') return message.id
  }

  return ''
}

function App(): ReactElement {
  const location = useLocation()

  if (location.pathname === '/light') return <LightEditorApp />

  if (isStandaloneWorkbenchRoute(location.pathname, location.search)) return (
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
          element={(
            <Suspense fallback={null}>
              <LazyLightEditorPage />
            </Suspense>
          )}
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
          element={(
            <Suspense fallback={null}>
              <LazyWorkbenchPage standalone lockedProjectId={lockedProjectId} />
            </Suspense>
          )}
        />
        <Route path="*" element={<Navigate to={getPagePath('workbench')} replace />} />
      </Routes>
    </GlobalMessageProvider>
  )
}

function MainApp(): ReactElement {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useI18n()
  const { sidebarCollapsed, setSidebarCollapsed, toggleSidebar } = useLayout()
  const [chatDebugPanelOpen, setChatDebugPanelOpenState] = useState(false)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const { messages, currentSession, conversationVersion, isStreaming, runtime, ensureSessionKind } =
    useChat()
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
  const isChatBrowserLayoutActive = isBrowserLayoutCapablePage && browserLayoutActive
  const showDevWorkbenchTopActions = isDevWorkbenchPage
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

  // 嵌入浏览器布局时关闭调试抽屉，避免与全屏视图争用可视区域。
  useEffect(() => {
    if (isChatBrowserLayoutActive && chatDebugPanelOpen) {
      setChatDebugPanelOpen(false)
    }
  }, [chatDebugPanelOpen, isChatBrowserLayoutActive, setChatDebugPanelOpen])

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
      const sessionPageDefinition = getPageDefinitionForSessionKind(currentSession.kind)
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

  const latestUserMessageId = getLatestUserMessageId(messages)
  const gitSummaryRefreshKey = [
    currentSession.id,
    currentSession.workspaceVersion,
    latestUserMessageId,
    runtime.lastRunFinishedAt ?? '',
  ].join(':')
  const isChatWorkspaceSwitchLocked =
    isStreaming ||
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input'
  const gitCommitControl =
    isChatPage && currentSession.kind === 'chat' && !isChatBrowserLayoutActive ? (
      <Suspense fallback={null}>
        <LazyWorkspaceGitCommitControl
          sessionId={currentSession.id}
          refreshKey={gitSummaryRefreshKey}
          disabled={isChatWorkspaceSwitchLocked}
        />
      </Suspense>
    ) : null

  const devWorkbenchTopActions = showDevWorkbenchTopActions ? (
    <div id={DEV_WORKBENCH_TOPBAR_CONTROLS_ID} className={styles.emptyTopBarControlsHost} />
  ) : null
  const showDevWorkbenchDebugButton = isDevWorkbenchPage
  const chatDebugButton =
    (isChatPage || showDevWorkbenchDebugButton) && !isChatBrowserLayoutActive ? (
      <IconButton
        label={t('debug.openPanel')}
        size="icon-sm"
        variant="outline"
        aria-pressed={chatDebugPanelOpen}
        className={chatDebugPanelOpen ? 'bg-muted/55 shadow-none' : 'shadow-none'}
        onClick={() => setChatDebugPanelOpen((open) => !open)}
      >
        <BugIcon size={15} />
      </IconButton>
    ) : null
  const topBarRightSlot = optionalWhenLazy(
    chatDebugButton || (!isChatBrowserLayoutActive && devWorkbenchTopActions),
    () => (
      <>
        {!isChatBrowserLayoutActive && devWorkbenchTopActions}
        {chatDebugButton}
      </>
    )
  )
  const routeRenderContext: PageRouteRenderContext = {
    currentSessionKind: currentSession.kind,
    chat: {
      conversationVersion,
      debugOpen: chatDebugPanelOpen,
      onBrowserLayoutActiveChange: handleBrowserLayoutActiveChange,
      onDebugOpenChange: setChatDebugPanelOpen,
      onOpenSettingsLocation: openSettingsLocation,
    },
    devWorkbench: {
      debugOpen: chatDebugPanelOpen,
      onBrowserLayoutActiveChange: handleBrowserLayoutActiveChange,
      onDebugOpenChange: setChatDebugPanelOpen,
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
            }}
          />
        }
        header={
          <TopBar
            meta={{
              contextControl: optionalWhen(
                isBrowserLayoutCapablePage,
                <>
                  <div
                    id={BROWSER_TOPBAR_CONTROLS_ID}
                    className={
                      isChatBrowserLayoutActive
                        ? styles.topBarControlsHost
                        : styles.emptyTopBarControlsHost
                    }
                  />
                  {!isChatBrowserLayoutActive && (isChatPage || !messages.isEmpty || gitCommitControl) ? (
                    <div className={styles.topBarWorkspaceControls}>
                      {isChatPage ? (
                        <Suspense fallback={null}>
                          <LazyChatSessionBranchTopBarControl />
                        </Suspense>
                      ) : null}
                      {!messages.isEmpty ? (
                        <Suspense fallback={null}>
                          <LazyWorkspaceSessionControl
                            sessionId={currentSession.id}
                            refreshKey={currentSession.workspaceVersion}
                            readOnly={isChatWorkspaceSwitchLocked}
                          />
                        </Suspense>
                      ) : null}
                      {gitCommitControl}
                    </div>
                  ) : null}
                </>
              ),
              contextControlLayout: isChatBrowserLayoutActive ? 'fill' : 'auto',
            }}
            actions={{
              rightSlot: topBarRightSlot,
            }}
          />
        }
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
