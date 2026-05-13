/**
 * 应用壳：侧边栏与顶栏、主路由组合、独立工作台模式，
 * 以及「页面 ↔ 会话 kind」单向同步与安全重定向。
 */
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { BugIcon } from '@phosphor-icons/react'
import { WorkspaceGitCommitControl, WorkspaceSessionControl } from '@components/business'
import { Sidebar, TopBar } from '@components/shell'
import { IconButton, Inline } from '@velaros/ui-foundation'
import { AppShell } from '@velaros/ui-velar'
import { DefaultPagePath, type PageId } from '@/config/pages.config'
import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useChat } from './hooks/chat'
import { useI18n } from './i18n'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { ChatPage } from './pages/ChatPage'
import { ComponentLibraryPage } from './pages/ComponentLibraryPage'
import DevConsolePage from './pages/DevConsolePage'
import { SettingsPage, type SettingsFocusTarget, type SettingsTab } from './pages/SettingsPage'
import { readPendingSelfIterationRestartResumeIds } from '@/features/devConsole/selfIteration/selfIterationRestartResume'
import { isSelfIterationTargetRuntime } from '@utils/selfIteration/runtime'
import { isSettingsFocusTarget, isSettingsTab } from '@utils/settings/settingsRouteGuards'
import { WorkbenchPage } from './pages/WorkbenchPage'
import styles from '@/styles/app/App.module.css'
import { getPageIdFromPath, getPagePath } from '@utils/app/layout.utils'
import { getChatDebugPanelOpen, setChatDebugPanelOpen as persistChatDebugPanelOpen } from '@utils/chat/chatDebugPanelStorage'
import {
  getStandaloneWorkbenchProjectId,
  isStandaloneWorkbenchRoute,
} from '@utils/workbench/workbenchRoute.utils'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const
const BROWSER_TOPBAR_CONTROLS_ID = 'browser-topbar-controls'
const DEV_CONSOLE_TOPBAR_CONTROLS_ID = 'dev-console-topbar-controls'
const LazySelfIterationTargetBridgeMount = lazy(async () => {
  const module = await import('./features/devConsole/hooks/useSelfIterationTargetBridge')

  return { default: module.SelfIterationTargetBridgeMount }
})

function App(): ReactElement {
  const location = useLocation()

  if (isStandaloneWorkbenchRoute(location.pathname, location.search)) {
    return (
      <StandaloneWorkbenchApp
        lockedProjectId={getStandaloneWorkbenchProjectId(location.search)}
      />
    )
  }

  return <MainApp />
}

function StandaloneWorkbenchApp({
  lockedProjectId,
}: {
  lockedProjectId: string | null
}): ReactElement {
  return (
    <GlobalMessageProvider>
      <Routes>
        <Route
          path={getPagePath('workbench')}
          element={<WorkbenchPage standalone lockedProjectId={lockedProjectId} />}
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
  const [chatDebugPanelOpen, setChatDebugPanelOpenState] = useState(getChatDebugPanelOpen)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const {
    messages,
    currentSession,
    conversationVersion,
    isStreaming,
    runtime,
    selectSession,
    sessions,
  } = useChat()
  const handledRestartResumeRef = useRef<string | null>(null)
  const browserLayoutWasActiveRef = useRef(false)
  const page = getPageIdFromPath(location.pathname)
  const isChatPage = page === 'chat'
  const isChatBrowserLayoutActive = isChatPage && browserLayoutActive
  const devConsoleEnabled = import.meta.env.DEV && debugFeaturesEnabled
  const componentLibraryEnabled = import.meta.env.DEV && debugFeaturesEnabled
  const showDevConsoleTopActions =
    page === 'devConsole' && devConsoleEnabled && currentSession.kind === 'dev'
  const {
    tab: requestedTabParam,
    focus: requestedFocusParam,
    request: requestedKeyParam,
  } = useSearchParamValues(settingsSearchParamKeys)
  const requestedTab = isSettingsTab(requestedTabParam) ? requestedTabParam : undefined
  const requestedFocus = isSettingsFocusTarget(requestedFocusParam)
    ? requestedFocusParam
    : undefined
  const requestedKeyValue = requestedKeyParam ? Number(requestedKeyParam) : Number.NaN
  const requestedKey = Number.isFinite(requestedKeyValue) ? requestedKeyValue : undefined

  const openSettingsLocation = (tab: SettingsTab, focus: SettingsFocusTarget): void => {
    const searchParams = new URLSearchParams({
      tab,
      focus,
      request: String(Date.now()),
    })
    navigate({
      pathname: getPagePath('settings'),
      search: searchParams.toString(),
    })
  }

  const navigateToPage = (nextPage: PageId): void => {
    navigate(getPagePath(nextPage))
  }

  const setChatDebugPanelOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setChatDebugPanelOpenState((previous) => {
      const value = typeof next === 'function' ? next(previous) : next
      persistChatDebugPanelOpen(value)
      return value
    })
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
    if (page === 'devConsole' && !devConsoleEnabled) {
      navigate(DefaultPagePath, { replace: true })
      return
    }

    if (page === 'componentLibrary' && !componentLibraryEnabled) {
      navigate(DefaultPagePath, { replace: true })
      return
    }
    // 仅让 URL 跟随会话类型，避免反向改 kind；首屏恢复会话时常用 navigate 规避路由竞态。
    if (page === 'chat' && currentSession.kind === 'dev') {
      navigate(getPagePath('devConsole'), { replace: true })
      return
    }

    if (page === 'devConsole' && devConsoleEnabled && currentSession.kind !== 'dev') {
      navigate(DefaultPagePath, { replace: true })
    }
  }, [
    componentLibraryEnabled,
    currentSession.kind,
    devConsoleEnabled,
    navigate,
    page,
  ])

  // 宿主机重启后若 localStorage 中有待恢复的运行，则选中对应会话并导航到 Dev Console。
  useEffect(() => {
    if (!devConsoleEnabled) {
      return
    }

    const pendingResume = readPendingSelfIterationRestartResumeIds()
    if (!pendingResume || handledRestartResumeRef.current === pendingResume.runId) {
      return
    }

    handledRestartResumeRef.current = pendingResume.runId
    if (sessions.some((session) => session.id === pendingResume.sessionId)) {
      selectSession(pendingResume.sessionId)
    }
    if (location.pathname !== getPagePath('devConsole')) {
      navigate(getPagePath('devConsole'), { replace: true })
    }
  }, [devConsoleEnabled, location.pathname, navigate, selectSession, sessions])

  const latestUserMessage = [...messages].reverse().find((message) => message.role === 'user')
  const gitSummaryRefreshKey = [
    currentSession.id,
    currentSession.workspaceVersion,
    latestUserMessage?.id ?? '',
    runtime.lastRunFinishedAt ?? '',
  ].join(':')
  const gitCommitControl =
    isChatPage && currentSession.kind === 'chat' && !isChatBrowserLayoutActive ? (
      <WorkspaceGitCommitControl
        sessionId={currentSession.id}
        refreshKey={gitSummaryRefreshKey}
        disabled={
          isStreaming ||
          runtime.status === 'awaiting-confirmation' ||
          runtime.status === 'awaiting-input'
        }
      />
    ) : null
  const devConsoleTopActions = showDevConsoleTopActions ? (
    <div id={DEV_CONSOLE_TOPBAR_CONTROLS_ID} className={styles.emptyTopBarControlsHost} />
  ) : null
  const devConsoleContextControl = showDevConsoleTopActions ? (
    <Inline gap="sm" align="center" className={styles.devConsoleContextInline}>
      <span
        className={styles.truncatedMonoMetric}
        title={currentSession.id}
        aria-label={t('devConsole.topBarSessionIdLabel')}
      >
        {t('devConsole.topBarSessionId', { id: currentSession.id })}
      </span>
    </Inline>
  ) : null
  const shouldMountSelfIterationTargetBridge = isSelfIterationTargetRuntime()
  const showDevConsoleDebugButton =
    page === 'devConsole' && devConsoleEnabled && currentSession.kind === 'dev'
  const chatDebugButton =
    (isChatPage || showDevConsoleDebugButton) && !isChatBrowserLayoutActive ? (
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
  const topBarRightSlot =
    chatDebugButton ||
    (!isChatBrowserLayoutActive && (gitCommitControl || devConsoleTopActions)) ? (
      <>
        {!isChatBrowserLayoutActive && gitCommitControl}
        {!isChatBrowserLayoutActive && devConsoleTopActions}
        {chatDebugButton}
      </>
    ) : undefined

  return (
    <GlobalMessageProvider>
      {shouldMountSelfIterationTargetBridge ? (
        <Suspense fallback={null}>
          <LazySelfIterationTargetBridgeMount />
        </Suspense>
      ) : null}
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
              contextControl:
                isChatPage ? (
                  <>
                    <div
                      id={BROWSER_TOPBAR_CONTROLS_ID}
                      className={
                        isChatBrowserLayoutActive
                          ? styles.topBarControlsHost
                          : styles.emptyTopBarControlsHost
                      }
                    />
                    {!isChatBrowserLayoutActive && messages.length ? (
                      <WorkspaceSessionControl
                        sessionId={currentSession.id}
                        refreshKey={currentSession.workspaceVersion}
                      />
                    ) : null}
                  </>
                ) : (
                  devConsoleContextControl
                ),
              contextControlLayout: isChatBrowserLayoutActive ? 'fill' : 'auto',
            }}
            actions={{
              rightSlot: topBarRightSlot,
            }}
          />
        }
      >
        <Routes>
          <Route path="/" element={<Navigate to={DefaultPagePath} replace />} />
          <Route
            path={getPagePath('chat')}
            element={
              currentSession.kind === 'chat' ? (
                <ChatPage
                  key={conversationVersion}
                  onOpenSettingsLocation={openSettingsLocation}
                  onBrowserLayoutActiveChange={handleBrowserLayoutActiveChange}
                  debugOpen={chatDebugPanelOpen}
                  onDebugOpenChange={setChatDebugPanelOpen}
                />
              ) : null
            }
          />
          <Route path={getPagePath('workbench')} element={<WorkbenchPage />} />
          <Route
            path={getPagePath('componentLibrary')}
            element={
              componentLibraryEnabled ? (
                <ComponentLibraryPage />
              ) : (
                <Navigate to={DefaultPagePath} replace />
              )
            }
          />
          <Route
            path={getPagePath('devConsole')}
            element={
              devConsoleEnabled ? (
                currentSession.kind === 'dev' ? (
                  <DevConsolePage
                    debugOpen={chatDebugPanelOpen}
                    onDebugOpenChange={setChatDebugPanelOpen}
                  />
                ) : null
              ) : (
                <Navigate to={DefaultPagePath} replace />
              )
            }
          />
          <Route
            path={getPagePath('settings')}
            element={
              <SettingsPage
                requestedTab={requestedTab}
                requestedFocus={requestedFocus}
                requestedKey={requestedKey}
              />
            }
          />
          <Route path="*" element={<Navigate to={DefaultPagePath} replace />} />
        </Routes>
      </AppShell>
    </GlobalMessageProvider>
  )
}

export default App
