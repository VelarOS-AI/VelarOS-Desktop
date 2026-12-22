/** 应用壳与路由；聊天始终使用同一个基础工作台。 */
import { lazy, type ReactElement, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { AppShell } from '@velaros-ai/ui/product/layout/AppShell'
import { Log, optionalWhenLazy } from '@velaros-ai/velaros/core'

import { ProductAnalyticsNoticeDialog } from '@/components/settings/ProductAnalyticsNoticeDialog'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { Sidebar } from '@/components/shell/Sidebar'
import { useChatPreviewFocus } from '@/features/chat/surfaces/useChatPreviewFocus'
import { ChatSessionTitle } from '@/features/chat/surfaces/ChatSessionTitle'
import { TopBar } from '@/components/shell/TopBar'

import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { scheduleChatConversationPanePreload } from './features/chat/hooks/useChatConversationPaneLazyLoad'
import { PageTopBarControlsHostId } from './features/chat/surfaces/chatTopBarControlsHost'
import { DynamicGuideHost } from './features/onboarding/components/DynamicGuideHost'
import { TourHost } from './features/onboarding/components/TourHost'
import { useExecutionResources } from './features/people/useExecutionResources'
import type { WorkbenchSidePanelControl } from './features/workbench/workbenchSidePanel'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { ChatProvider, useChatAppShell } from './hooks/chat/runtime/hooks/useChat'
import {
  DefaultPagePath,
  PageDefinitions,
  type PageId,
  PagePathById,
  type PageRouteContext,
} from './pages/registry/pageRegistry'
import {
  isSettingsFocusTarget,
  isSettingsTab,
  type SettingsFocusTarget,
  type SettingsTab,
} from './pages/registry/settingsRouteContract'
import { SessionInvalidationNotice } from './runtime/account/SessionInvalidationNotice'
import { AppConfigErrorNotice } from './runtime/config/AppConfigErrorNotice'
import { getPageIdFromPath } from './utils/app/layout.utils'

import styles from '@/styles/App.module.css'

const LazyChatTopBarControls = lazy(async () => ({
  default: (await import('./features/chat/surfaces/ChatTopBarControls')).ChatTopBarControls,
}))
const LazyChatTopBarResources = lazy(async () => ({
  default: (await import('./features/chat/surfaces/ChatTopBarResources')).ChatTopBarResources,
}))
const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const
let chatPagePreload: Nullable<Promise<unknown>> = null
function preloadChatPageRoute(): Promise<unknown> {
  return (chatPagePreload ??= import('./pages/ChatPage').then((module) => {
    globalThis.performance?.mark('velaros:chat-page:module-loaded')
    return module
  }))
}
function App(): ReactElement {
  return (
    <GlobalMessageProvider semanticIconColors position="top-right">
      <SessionInvalidationNotice />
      <AppConfigErrorNotice />
      <ChatProvider>
        <MainApp />
      </ChatProvider>
    </GlobalMessageProvider>
  )
}
function MainApp(): ReactElement {
  const location = useLocation()
  const navigate = useNavigate()
  const { session } = useChatAppShell()
  const resources = useExecutionResources()
  const [debugOpen, setDebugOpen] = useState(false)
  const [panelSessionId, setPanelSessionId] = useState<Nullable<string>>(null)
  const onPanelChange = useCallback(
    (open: boolean): void => {
      setPanelSessionId(open ? session.currentSessionId : null)
    },
    [session.currentSessionId]
  )
  const [chatRail, setChatRail] = useState<Nullable<HTMLDivElement>>(null)
  const sidePanel: WorkbenchSidePanelControl = {
    onChatRailChange: setChatRail,
    open: panelSessionId === session.currentSessionId,
    onChange: onPanelChange,
  }
  const page = getPageIdFromPath(location.pathname)
  const isChatPage = page === 'chat'
  const { sidebarCollapsed, toggleSidebar, dismissSidebar, overlay } = useLayout(
    isChatPage && sidePanel.open
  )
  useChatPreviewFocus(isChatPage ? chatRail : null, sidePanel.open, session.currentSessionId)
  const previousPath = useRef(location.pathname)
  const [pageTransitionKey, setPageTransitionKey] = useState(0)
  const { tab, focus, request } = useSearchParamValues(settingsSearchParamKeys)
  const requestedTab = optionalWhenLazy(isSettingsTab(tab), () => tab as SettingsTab)
  const requestedFocus = optionalWhenLazy(
    isSettingsFocusTarget(focus),
    () => focus as SettingsFocusTarget
  )
  const requestedKey = optionalWhenLazy(!!request && Number.isFinite(+request), () => +request!)
  const openSettingsLocation = (tab: SettingsTab, focus: SettingsFocusTarget): void => {
    void navigate({
      pathname: PagePathById.settings,
      search: new URLSearchParams({ tab, focus, request: String(Date.now()) }).toString(),
    })
  }
  useEffect(() => {
    if (!isChatPage) return
    void preloadChatPageRoute().catch((error: unknown) =>
      Log.tag('app-route-preload').warn('聊天页面预加载失败', error)
    )
    return scheduleChatConversationPanePreload()
  }, [isChatPage])
  useEffect(() => {
    if (previousPath.current === location.pathname) return
    previousPath.current = location.pathname
    setPageTransitionKey((key) => key + 1)
  }, [location.pathname])
  const routeContext: PageRouteContext = {
    chat: {
      conversationVersion: session.conversationVersion,
      resources: resources.overview,
      onSelectFileProject: resources.selectProject,
      sidePanel,
      debugOpen,
      onDebugOpenChange: setDebugOpen,
      onOpenSettingsLocation: openSettingsLocation,
    },
    settings: { requestedTab, requestedFocus, requestedKey },
  }
  const navigateToPage = (next: PageId): void => {
    dismissSidebar()
    void navigate(PagePathById[next])
  }
  return (
    <>
      <AppShell
        className={overlay ? 'sidebar-overlay' : undefined}
        sidebarCollapsed={overlay || sidebarCollapsed}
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
          isChatPage ? (
            <TopBar
              chatRail={chatRail}
              centerSlot={
                session.hasConversation ? <ChatSessionTitle key={session.currentSessionId} /> : null
              }
              leftSlot={
                <Suspense fallback={null}>
                  <LazyChatTopBarResources key={session.currentSessionId} resources={resources} />
                </Suspense>
              }
              rightSlot={
                <>
                  <div id={PageTopBarControlsHostId} className={styles.emptyTopBarControlsHost} />
                  <Suspense fallback={null}>
                    <LazyChatTopBarControls
                      resources={resources}
                      sidePanel={sidePanel}
                      debugOpen={debugOpen}
                      onToggleDebugPane={setDebugOpen}
                    />
                  </Suspense>
                </>
              }
            />
          ) : undefined
        }
      >
        <div className={styles.pageTransitionRoot} onPointerDown={dismissSidebar}>
          <Routes>
            <Route path="/" element={<Navigate to={DefaultPagePath} replace />} />
            {PageDefinitions.map((definition) => (
              <Route
                key={definition.id}
                path={definition.path}
                element={definition.render(routeContext)}
              />
            ))}
            <Route path="*" element={<Navigate to={DefaultPagePath} replace />} />
          </Routes>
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
      <ProductAnalyticsNoticeDialog />
      <RenderErrorBoundary
        scope="onboarding-tour"
        selfHeal={renderErrorSelfHealPort}
        fallback={() => null}
      >
        <TourHost />
        <DynamicGuideHost />
      </RenderErrorBoundary>
    </>
  )
}
export default App
