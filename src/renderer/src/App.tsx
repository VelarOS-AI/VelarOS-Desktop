import { Suspense, lazy, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { BugIcon } from '@phosphor-icons/react'
import { WorkspaceGitCommitControl, WorkspaceSessionControl } from '@/components/business'
import { Sidebar } from '@/components/shell/Sidebar'
import { TopBar } from '@/components/shell/TopBar'
import { AppShell } from '@/components/ui/layout/AppShell'
import { IconButton } from '@/components/ui/buttons/IconButton'
import { Inline } from '@/components/ui'
import { DefaultPagePath, type PageId } from '@/config/pages.config'
import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useChat } from './hooks/chat'
import { useI18n } from './i18n'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { ChatPage } from './pages/ChatPage'
import { ComponentLibraryPage } from './pages/ComponentLibraryPage'
import { DevConsolePage } from './pages/DevConsolePage'
import { SettingsPage, type SettingsFocusTarget, type SettingsTab } from './pages/SettingsPage'
import { WorkbenchPage } from './pages/WorkbenchPage'
import { getPageIdFromPath, getPagePath } from '@/utils/app/layout.utils'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const
const BROWSER_TOPBAR_CONTROLS_ID = 'browser-topbar-controls'
const DEV_CONSOLE_TOPBAR_CONTROLS_ID = 'dev-console-topbar-controls'
const SELF_ITERATION_RESTART_RESUME_STORAGE_KEY = 'velaros.selfIteration.pendingRestartResume.v1'
const CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY = 'velaros.chat.debugPanel.open.v1'
const BrowserTopBarControlsHostStyle: CSSProperties = {
  display: 'flex',
  flex: '1 1 0%',
  minWidth: 0,
  width: '100%',
}
const EmptyTopBarControlsHostStyle: CSSProperties = {
  display: 'contents',
}

const LazySelfIterationTargetBridgeMount = lazy(async () => {
  const module = await import('./features/devConsole/hooks/useSelfIterationTargetBridge')

  return { default: module.SelfIterationTargetBridgeMount }
})

function readPendingSelfIterationRestartResumeId(): {
  sessionId: string
  runId: string
} | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    const raw = window.localStorage.getItem(SELF_ITERATION_RESTART_RESUME_STORAGE_KEY)
    if (!raw) {
      return null
    }

    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }

    const record = parsed as Record<string, unknown>
    const sessionId = typeof record.sessionId === 'string' ? record.sessionId : ''
    const runId = typeof record.runId === 'string' ? record.runId : ''

    return sessionId && runId ? { sessionId, runId } : null
  } catch {
    return null
  }
}

function isSettingsTab(value: string | null): value is SettingsTab {
  return (
    value === 'system' ||
    value === 'permissions' ||
    value === 'model' ||
    value === 'memory' ||
    value === 'tools'
  )
}

function isSettingsFocusTarget(value: string | null): value is SettingsFocusTarget {
  return value === 'provider'
}

function isSelfIterationTargetRuntime(): boolean {
  return Boolean(window.api?.isSelfIterationTarget)
}

function readChatDebugPanelOpen(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  try {
    return window.localStorage.getItem(CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function App(): ReactElement {
  const location = useLocation()
  const navigate = useNavigate()
  const { t } = useI18n()
  const { sidebarCollapsed, setSidebarCollapsed, toggleSidebar } = useLayout()
  const [chatDebugPanelOpen, setChatDebugPanelOpenState] = useState(readChatDebugPanelOpen)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const {
    messages,
    currentSession,
    conversationVersion,
    isStreaming,
    runtime,
    ensureSessionKind,
    selectSession,
    sessions,
  } = useChat()
  const handledRestartResumeRef = useRef<string | null>(null)
  const browserLayoutWasActiveRef = useRef(false)
  const page = getPageIdFromPath(location.pathname)
  const isChatPage = page === 'chat'
  const isChatBrowserLayoutActive = isChatPage && browserLayoutActive
  const workbenchSearchParams = new URLSearchParams(location.search)
  const standaloneWorkbenchProjectId = workbenchSearchParams.get('projectId')
  const isStandaloneWorkbench =
    page === 'workbench' && workbenchSearchParams.get('standalone') === '1'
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
      try {
        window.localStorage.setItem(CHAT_DEBUG_PANEL_OPEN_STORAGE_KEY, value ? 'true' : 'false')
      } catch {
        // Debug panel persistence failure should not affect chat.
      }
      return value
    })
  }, [])

  const handleBrowserLayoutActiveChange = useCallback(
    (active: boolean): void => {
      setBrowserLayoutActive(active)
      if (active && !browserLayoutWasActiveRef.current && !sidebarCollapsed) {
        setSidebarCollapsed(true)
      }
      browserLayoutWasActiveRef.current = active
    },
    [setSidebarCollapsed, sidebarCollapsed]
  )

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

    // Sync page to session kind (one-directional: navigate to match current session,
    // never change the session kind to match the page).
    // This fixes the initial-load case where the URL doesn't match the restored session.
    // Using navigate() instead of ensureSessionKind() avoids the race condition where
    // React Router defers navigation and creates an intermediate mismatch state that
    // triggered spurious reverse ensureSessionKind() calls.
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

  useEffect(() => {
    if (!devConsoleEnabled) {
      return
    }

    const pendingResume = readPendingSelfIterationRestartResumeId()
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

  if (isStandaloneWorkbench) {
    return (
      <GlobalMessageProvider>
        <Routes>
          <Route
            path={getPagePath('workbench')}
            element={<WorkbenchPage standalone lockedProjectId={standaloneWorkbenchProjectId} />}
          />
          <Route path="*" element={<Navigate to={getPagePath('workbench')} replace />} />
        </Routes>
      </GlobalMessageProvider>
    )
  }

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
    <div id={DEV_CONSOLE_TOPBAR_CONTROLS_ID} style={{ display: 'contents' }} />
  ) : null
  const devConsoleContextControl = showDevConsoleTopActions ? (
    <Inline gap="sm" align="center" className="min-w-0">
      <span
        className="truncate font-mono text-xs font-medium tabular-nums text-foreground"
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
                      style={
                        isChatBrowserLayoutActive
                          ? BrowserTopBarControlsHostStyle
                          : EmptyTopBarControlsHostStyle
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
