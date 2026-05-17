/**
 * 应用壳：侧边栏与顶栏、主路由组合、独立工作台模式，
 * 以及「页面 ↔ 会话 kind」单向同步与安全重定向。
 */
import { lazy, type ReactElement, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { BugIcon } from '@phosphor-icons/react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { IconButton, Inline } from '@velaros/ui-foundation'
import { AppShell } from '@velaros/ui-velar'

import { WorkspaceGitCommitControl, WorkspaceSessionControl } from '@components/business'
import { Sidebar, TopBar } from '@components/shell'
import { getPageIdFromPath, getPagePath } from '@utils/app/layout.utils'
import {
  getChatDebugPanelOpen,
  setChatDebugPanelOpen as persistChatDebugPanelOpen,
} from '@utils/chat/chatDebugPanelStorage'
import { isSelfIterationTargetRuntime } from '@utils/selfIteration/runtime'
import { isSettingsFocusTarget, isSettingsTab } from '@utils/settings/settingsRouteGuards'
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
import { readPendingSelfIterationRestartResumeIds } from '@/features/devConsole/selfIteration/selfIterationRestartResume'
import { useI18n } from '@/i18n/core/I18nProvider'

import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { useChat } from './hooks/chat'
import { LightEditorPage } from './pages/LightEditorPage'
import type { SettingsFocusTarget, SettingsTab } from './pages/registry/settingsPageTabs'
import { WorkbenchPage } from './pages/WorkbenchPage'

import styles from '@/styles/app/App.module.css'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const
const BROWSER_TOPBAR_CONTROLS_ID = 'browser-topbar-controls'
const DEV_CONSOLE_TOPBAR_CONTROLS_ID = 'dev-console-topbar-controls'
const LazySelfIterationTargetBridgeMount = lazy(async () => {
  const module = await import('./features/devConsole/hooks/useSelfIterationTargetBridge')

  return { default: module.SelfIterationTargetBridgeMount }
})

function App(): ReactElement {
  const location = useLocation()

  if (location.pathname === '/light') {
    return <LightEditorApp />
  }

  if (isStandaloneWorkbenchRoute(location.pathname, location.search)) {
    return (
      <StandaloneWorkbenchApp lockedProjectId={getStandaloneWorkbenchProjectId(location.search)} />
    )
  }

  return <MainApp />
}

function LightEditorApp(): ReactElement {
  return (
    <GlobalMessageProvider>
      <Routes>
        <Route path="/light" element={<LightEditorPage />} />
        <Route path="*" element={<Navigate to="/light" replace />} />
      </Routes>
    </GlobalMessageProvider>
  )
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
    ensureSessionKind,
  } = useChat()
  const handledRestartResumeRef = useRef<string | null>(null)
  const browserLayoutWasActiveRef = useRef(false)
  const page = getPageIdFromPath(location.pathname)
  const pageDefinition = getPageDefinition(page)
  const isChatPage = page === 'chat'
  const isChatBrowserLayoutActive = isChatPage && browserLayoutActive
  const pageGateContext: PageGateContext = { debugFeaturesEnabled }
  const devConsoleEnabled = isPageVisible(getPageDefinition('devConsole'), pageGateContext)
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
    void navigate({
      pathname: getPagePath('settings'),
      search: searchParams.toString(),
    })
  }

  const navigateToPage = (nextPage: PageId): void => {
    void navigate(getPagePath(nextPage))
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
      void navigate(getPagePath('devConsole'), { replace: true })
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
  const routeRenderContext: PageRouteRenderContext = {
    currentSessionKind: currentSession.kind,
    chat: {
      conversationVersion,
      debugOpen: chatDebugPanelOpen,
      onBrowserLayoutActiveChange: handleBrowserLayoutActiveChange,
      onDebugOpenChange: setChatDebugPanelOpen,
      onOpenSettingsLocation: openSettingsLocation,
    },
    devConsole: {
      debugOpen: chatDebugPanelOpen,
      onDebugOpenChange: setChatDebugPanelOpen,
    },
    settings: {
      requestedTab,
      requestedFocus,
      requestedKey,
    },
  }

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
              contextControl: isChatPage ? (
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
          {PageDefinitions.map((definition) => (
            <Route
              key={definition.id}
              path={definition.path}
              element={renderPageRoute(definition, routeRenderContext, pageGateContext)}
            />
          ))}
          <Route path="*" element={<Navigate to={DefaultPagePath} replace />} />
        </Routes>
      </AppShell>
    </GlobalMessageProvider>
  )
}

export default App
