/**
 * 应用壳：侧边栏与顶栏、主路由组合，
 * 按当前人员执行会话装配工作界面。
 */
import { lazy, type ReactElement, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { AppShell } from '@velaros-ai/ui/product/layout/AppShell'
import { isFunction, Log, optionalWhen, optionalWhenLazy } from '@velaros-ai/velaros/core'

import { ProductAnalyticsNoticeDialog } from '@/components/settings/ProductAnalyticsNoticeDialog'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { Sidebar } from '@/components/shell/Sidebar'
import { TopBar } from '@/components/shell/TopBar'
import { shouldPresentBrowserWorkspaceStage } from '@/features/browser/browserWorkspacePresentation'
import { getDisplayedChatSession, useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { PagePathById } from '@/pages/registry/pageRegistry'
import {
  DefaultPagePath,
  PageDefinitions,
  type PageId,
  type PageRouteContext,
} from '@/pages/registry/pageRegistry'
import {
  isSettingsFocusTarget,
  isSettingsTab,
  type SettingsFocusTarget,
  type SettingsTab,
} from '@/pages/registry/settingsRouteContract'
import { getPageIdFromPath } from '@/utils/app/layout.utils'

import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { scheduleChatConversationPanePreload } from './features/chat/hooks/useChatConversationPaneLazyLoad'
import {
  ChatWorkspaceStageTopBarControlsId,
  PageTopBarControlsHostId,
} from './features/chat/surfaces/chatTopBarControlsHost'
import { DynamicGuideHost } from './features/onboarding/components/DynamicGuideHost'
import { TourHost } from './features/onboarding/components/TourHost'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { ChatProvider, useChatAppShell } from './hooks/chat/runtime/hooks/useChat'
import { SessionInvalidationNotice } from './runtime/account/SessionInvalidationNotice'
import { AppConfigErrorNotice } from './runtime/config/AppConfigErrorNotice'

import styles from '@/styles/App.module.css'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const
const LazyChatTopBarControls = lazy(async () =>
  import('@/features/chat/surfaces/ChatTopBarControls').then((module) => ({
    default: module.ChatTopBarControls,
  }))
)
let chatPagePreload: Nullable<Promise<unknown>> = null

function preloadChatPageRoute(): Promise<unknown> {
  chatPagePreload ??= import('./pages/ChatPage').then((module) => {
    globalThis.performance?.mark('velaros:chat-page:module-loaded')
    return module
  })

  return chatPagePreload
}

function App(): ReactElement {
  // GlobalMessageProvider 必须在 ChatProvider **之上**：ChatProvider 体内的
  // useChatPersistence 要用全局消息报「会话目录写盘失败」，而它此前挂在 MainApp 的 JSX 里，
  // 也就是 ChatProvider 的下游 —— 于是 ChatProvider 一挂载就抛
  // 「useGlobalMessage must be used within GlobalMessageProvider」，整个界面死在启动。
  // 名字里的 Global 就是它该待的位置：任何层级的 hook 都能吐 toast，这条不变式靠位置保证。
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
  const { sidebarCollapsed, toggleSidebar } = useLayout()
  const [chatDebugPanelOpen, setChatDebugPanelOpenState] = useState(false)
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const [browserStartPageActive, setBrowserStartPageActive] = useState(false)
  // App 外壳只订阅低频切片：流式 delta 不触发根组件重渲染（值比较 selector）。
  const { session: chatShellSession } = useChatAppShell()
  const currentPersonId = useChatStore((state) => getDisplayedChatSession(state).personId)
  const page = getPageIdFromPath(location.pathname)
  const isChatPage = page === 'chat'
  const isBrowserLayoutCapablePage = isChatPage
  const pageTransitionSignal = isBrowserLayoutCapablePage
    ? `${location.pathname}:${chatShellSession.currentSessionId}`
    : location.pathname
  const previousPageTransitionSignalRef = useRef(pageTransitionSignal)
  const [pageTransitionKey, setPageTransitionKey] = useState(0)
  // 起始页只在当前会话选择浏览器资源视图时显示，不改变执行空间。
  const isCurrentBrowserWorkspace = shouldPresentBrowserWorkspaceStage(
    chatShellSession.currentSessionResourceView
  )
  const effectiveBrowserStartPageActive =
    isBrowserLayoutCapablePage &&
    isCurrentBrowserWorkspace &&
    (browserStartPageActive || !browserLayoutActive)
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
      pathname: PagePathById.settings,
      search: searchParams.toString(),
    })
  }

  useEffect(() => {
    if (!isChatPage) return

    void preloadChatPageRoute().catch((error: unknown) => {
      Log.tag('app-route-preload').warn('Chat page preloading failed', error)
    })
    return scheduleChatConversationPanePreload()
  }, [isChatPage])

  const navigateToPage = (nextPage: PageId): void => {
    void navigate(PagePathById[nextPage])
  }

  const setChatDebugPanelOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setChatDebugPanelOpenState((previous) => (isFunction(next) ? next(previous) : next))
  }, [])
  const openBrowserStartPage = useCallback((): void => {
    setBrowserStartPageActive(true)
  }, [])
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

  const chatTopBarSession = {
    id: chatShellSession.currentSessionId,
  }

  const chatWorkspaceStageTopActions = isBrowserLayoutCapablePage && (
    <div id={ChatWorkspaceStageTopBarControlsId} className={styles.emptyTopBarControlsHost} />
  )
  const pageTopBarActions = (
    <div id={PageTopBarControlsHostId} className={styles.emptyTopBarControlsHost} />
  )
  const chatTopBarActions = optionalWhen(
    isBrowserLayoutCapablePage,
    <Suspense fallback={null}>
      <LazyChatTopBarControls
        currentSession={chatTopBarSession}
        enabled={isBrowserLayoutCapablePage && currentPersonId !== undefined}
        region="actions"
        sessionStarted={chatShellSession.hasStartedChatSession}
        debugOpen={chatDebugPanelOpen}
        onToggleDebugPane={setChatDebugPanelOpen}
      />
    </Suspense>
  )
  const chatSpaceDock = optionalWhen(
    isBrowserLayoutCapablePage && chatShellSession.hasConversation,
    <div
      className={styles.chatSpaceDock}
      data-chat-space-dock
      data-tour-include-menu-panels="workspace-dock"
    >
      <Suspense fallback={null}>
        <LazyChatTopBarControls
          currentSession={chatTopBarSession}
          enabled={isBrowserLayoutCapablePage && currentPersonId !== undefined}
          region="dock"
          sessionStarted={chatShellSession.hasStartedChatSession}
        />
      </Suspense>
    </div>
  )
  const topBarRightSlot = (
    <>
      {pageTopBarActions}
      {chatWorkspaceStageTopActions}
      {chatTopBarActions}
    </>
  )
  const appHeader = isChatPage &&
    chatShellSession.hasConversation &&
    currentPersonId !== undefined && (
      <div className={styles.appHeaderLayer}>
        <TopBar rightSlot={topBarRightSlot} />
        {chatSpaceDock}
      </div>
    )
  const routeRenderContext: PageRouteContext = {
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
    <>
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
        header={appHeader}
      >
        <div className={styles.pageTransitionRoot}>
          {
            <Routes>
              <Route path="/" element={<Navigate to={DefaultPagePath} replace />} />
              {PageDefinitions.map((definition) => (
                <Route
                  key={definition.id}
                  path={definition.path}
                  element={definition.render(routeRenderContext)}
                />
              ))}
              <Route path="*" element={<Navigate to={DefaultPagePath} replace />} />
            </Routes>
          }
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
      {/* 引导子树独立降级：引导层任何渲染异常只让引导消失，不许砸主界面。 */}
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
