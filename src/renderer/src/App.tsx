import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  AppShell,
  Sidebar,
  TopBar,
  WorkspaceGitCommitControl,
  WorkspaceSessionControl,
} from '@/components'
import { DefaultPagePath, type PageId } from '@/config/pages.config'
import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { useSearchParamValues } from './hooks/app/useSearchParamValues'
import { useChat } from './hooks/chat'
import { useLayout } from './hooks/app/useLayout'
import { useRendererPreferences } from './hooks/app/AppConfigProvider'
import { BROWSER_TOPBAR_CONTROLS_ID } from '@/components/chat/browser/browserTopBar'
import {
  ChatPage,
  DevConsolePage,
  SettingsPage,
  type SettingsFocusTarget,
  type SettingsTab,
} from './pages'
import { readPendingSelfIterationRestartResume } from './features/devConsole/selfIterationRestartResume'
import { DEV_CONSOLE_TOPBAR_CONTROLS_ID } from './features/devConsole/devConsoleTopBar'
import { useSelfIterationTargetBridge } from './features/devConsole/useSelfIterationTargetBridge'
import { getPageIdFromPath, getPagePath } from '@/utils/layout.utils'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const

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

const App = (): React.ReactElement => {
  const location = useLocation()
  const navigate = useNavigate()
  const { sidebarCollapsed, setSidebarCollapsed, toggleSidebar } = useLayout()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const {
    clearMessages,
    messages,
    currentSession,
    conversationVersion,
    isStreaming,
    runtime,
    ensureSessionKind,
    selectSession,
    sessions,
  } = useChat()
  useSelfIterationTargetBridge()
  const handledRestartResumeRef = useRef<string | null>(null)
  const browserLayoutWasActiveRef = useRef(false)
  const page = getPageIdFromPath(location.pathname)
  const devConsoleEnabled = import.meta.env.DEV && debugFeaturesEnabled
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
    if (page === 'devConsole' && !devConsoleEnabled) {
      navigate(DefaultPagePath, { replace: true })
      return
    }

    if (page === 'chat' && currentSession.kind === 'dev') {
      ensureSessionKind('chat')
      return
    }

    if (page === 'devConsole' && devConsoleEnabled && currentSession.kind !== 'dev') {
      ensureSessionKind('dev')
    }
  }, [currentSession.kind, devConsoleEnabled, ensureSessionKind, navigate, page])

  useEffect(() => {
    if (!devConsoleEnabled) {
      return
    }

    const pendingResume = readPendingSelfIterationRestartResume()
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
    currentSession.kind === 'chat' && !browserLayoutActive ? (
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
  const topBarRightSlot =
    !browserLayoutActive && (gitCommitControl || devConsoleTopActions) ? (
      <>
        {gitCommitControl}
        {devConsoleTopActions}
      </>
    ) : undefined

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
              contextControl:
                page === 'chat' ? (
                  <>
                    <div id={BROWSER_TOPBAR_CONTROLS_ID} style={{ display: 'contents' }} />
                    {!browserLayoutActive && messages.length ? (
                      <WorkspaceSessionControl
                        sessionId={currentSession.id}
                        refreshKey={currentSession.workspaceVersion}
                      />
                    ) : null}
                  </>
                ) : undefined,
            }}
            actions={{
              onClearChat:
                page === 'chat' && !browserLayoutActive && messages.length
                  ? clearMessages
                  : undefined,
              isClearDisabled: isStreaming,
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
                />
              ) : null
            }
          />
          <Route
            path={getPagePath('devConsole')}
            element={
              devConsoleEnabled ? (
                currentSession.kind === 'dev' ? (
                  <DevConsolePage />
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
