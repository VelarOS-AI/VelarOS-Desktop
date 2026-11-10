/**
 * 应用壳：侧边栏与顶栏、主路由组合，
 * 按当前选中的工作区装配聊天舞台。
 */
import { lazy, type ReactElement, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import { AppShell } from '@velaros-ai/ui/product/layout/AppShell'
import {
  isFunction,
  Log,
  optionalWhen,
  optionalWhenLazy,
  toNullable,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkspaceSpaceBinding,
  isRootBoundSpace,
} from '@/components/business/workspace/workspaceSpaceDescriptors'
import { isSiteBoundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { ProductAnalyticsNoticeDialog } from '@/components/settings/ProductAnalyticsNoticeDialog'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { Sidebar } from '@/components/shell/Sidebar'
import { TopBar } from '@/components/shell/TopBar'
import { ProjectWorkspaceSetupPlaceholder } from '@/features/project/ProjectWorkspaceSetupPlaceholder'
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
import { ChatEmptyPlaceholder } from './features/chat/surfaces/ChatEmptyPlaceholder'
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
import { rendererIpc } from './ipc'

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
  const { session: chatShellSession, actions: chatShellActions } = useChatAppShell()
  const {
    addWorkspaceToFolder,
    selectOrCreateActiveSessionBrowserWorkspaceContext,
    startNewChat,
    startNewFolder,
  } = chatShellActions
  const page = getPageIdFromPath(location.pathname)
  const isChatPage = page === 'chat'
  const currentPersonId = useChatStore((state) => getDisplayedChatSession(state).personId)
  const teamExecutionSelected = useChatStore((state) => state.executionSelection !== null)
  const isExecutionPage = isChatPage || (page === 'teams' && teamExecutionSelected)
  const isBrowserLayoutCapablePage = isChatPage && currentPersonId === null
  const pageTransitionSignal = isBrowserLayoutCapablePage
    ? `${location.pathname}:${chatShellSession.currentSessionId}`
    : location.pathname
  const previousPageTransitionSignalRef = useRef(pageTransitionSignal)
  const [pageTransitionKey, setPageTransitionKey] = useState(0)
  // 浏览器起始页只属于当前浏览器成员。切到/新建 system 或 project 成员时，即使全局开关
  // 还保留着上一个浏览器成员的恢复意图，也不能继续把浏览器舞台投影到新成员上。
  const isCurrentBrowserWorkspace = isSiteBoundSpace(chatShellSession.currentSessionSpace)
  const effectiveBrowserStartPageActive =
    isBrowserLayoutCapablePage &&
    isCurrentBrowserWorkspace &&
    (browserStartPageActive || !browserLayoutActive)
  const isUnboundProjectWorkspaceActive =
    currentPersonId === null &&
    chatShellSession.hasConversation &&
    isRootBoundSpace(chatShellSession.currentSessionSpace) &&
    !chatShellSession.currentSessionRootPath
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
    if (!isExecutionPage) return

    void preloadChatPageRoute().catch((error: unknown) => {
      Log.tag('app-route-preload').warn('聊天页面预加载失败', error)
    })
    return scheduleChatConversationPanePreload()
  }, [isExecutionPage])

  const navigateToPage = (nextPage: PageId): void => {
    void navigate(PagePathById[nextPage])
  }

  const setChatDebugPanelOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setChatDebugPanelOpenState((previous) => (isFunction(next) ? next(previous) : next))
  }, [])
  const openBrowserStartPage = useCallback((): void => {
    if (!selectOrCreateActiveSessionBrowserWorkspaceContext()) return

    setBrowserStartPageActive(true)
  }, [selectOrCreateActiveSessionBrowserWorkspaceContext])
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
        startNewChat()
        return
      }

      if (binding === 'root') {
        const folderId = startNewFolder()
        const added = await addWorkspaceToFolder(folderId, space, {
          deferProjectBinding: true,
          forceNew: true,
        })
        if (!added) throw new AppError('CONFLICT', '无法创建项目工作区。')
        return
      }

      const folderId = startNewFolder()
      const added = await addWorkspaceToFolder(folderId, space)
      if (added && binding === 'site') setBrowserStartPageActive(true)
    },
    [addWorkspaceToFolder, startNewChat, startNewFolder]
  )
  const bindActiveProjectWorkspaceFolder = useCallback(
    async (projectRef: string): Promise<void> => {
      const folderId = chatShellSession.currentSessionFolderId ?? ''
      const added = await addWorkspaceToFolder(folderId, WorkspaceSpaceKind.Project, {
        projectRef,
      })
      if (!added) throw new AppError('CONFLICT', '项目工作区已不可用。')
    },
    [addWorkspaceToFolder, chatShellSession.currentSessionFolderId]
  )
  const openPendingProjectWorkspaceFolder = useCallback(async (): Promise<void> => {
    const projectRef = toNullable(
      toNullable(Result.unwrap(await rendererIpc.system.pickDirectory()))?.trim()
    )
    if (projectRef) await bindActiveProjectWorkspaceFolder(projectRef)
  }, [bindActiveProjectWorkspaceFolder])
  const createPendingProjectWorkspaceFolder = useCallback(
    async (name: string): Promise<void> => {
      const projectRef = Result.unwrap(await rendererIpc.project.createProjectDirectory(name))
      await bindActiveProjectWorkspaceFolder(projectRef)
    },
    [bindActiveProjectWorkspaceFolder]
  )
  // 顶部切换器「+」在当前 folder 新增一个工作区；项目先进入选择页，浏览器直接进入起始页。
  const addWorkspaceToActiveFolder = useCallback(
    async (space: WorkspaceSpaceKind): Promise<void> => {
      // 与 launchWorkspace 同款：按绑定语义分派（root 先建未绑定成员，site 建后翻起始页）。
      const binding = getWorkspaceSpaceBinding(space)
      if (binding === 'root') {
        const folderId = chatShellSession.currentSessionFolderId ?? ''
        const added = await addWorkspaceToFolder(folderId, space, {
          deferProjectBinding: true,
          forceNew: true,
        })
        if (!added) throw new AppError('CONFLICT', '无法创建项目工作区。')
        return
      }

      const added = await addWorkspaceToFolder(
        chatShellSession.currentSessionFolderId ?? '',
        space,
        undefined
      )
      if (added && binding === 'site') setBrowserStartPageActive(true)
    },
    [addWorkspaceToFolder, chatShellSession.currentSessionFolderId]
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

  const chatTopBarSession = {
    id: chatShellSession.currentSessionId,
    personId: currentPersonId,
    space: chatShellSession.currentSessionSpace,
    projectRef: chatShellSession.currentSessionRootPath,
    activeMemberSessionId: chatShellSession.currentSessionId,
    workspaceContexts: chatShellSession.activeFolderMemberProjections,
    workspaceVersion: chatShellSession.currentSessionWorkspaceVersion,
  }

  const chatWorkspaceStageTopActions = isExecutionPage && (
    <div id={ChatWorkspaceStageTopBarControlsId} className={styles.emptyTopBarControlsHost} />
  )
  const pageTopBarActions = (
    <div id={PageTopBarControlsHostId} className={styles.emptyTopBarControlsHost} />
  )
  const chatTopBarActions = optionalWhen(
    isExecutionPage,
    <Suspense fallback={null}>
      <LazyChatTopBarControls
        currentSession={chatTopBarSession}
        enabled={isExecutionPage}
        region="actions"
        showWorkspaceSwitcher={chatShellSession.hasStartedChatSession}
        browserStartPageActive={effectiveBrowserStartPageActive}
        debugOpen={chatDebugPanelOpen}
        onToggleDebugPane={setChatDebugPanelOpen}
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
    isExecutionPage && chatShellSession.hasConversation,
    <div
      className={styles.chatSpaceDock}
      data-chat-space-dock
      data-tour-include-menu-panels="workspace-dock"
    >
      <Suspense fallback={null}>
        <LazyChatTopBarControls
          currentSession={chatTopBarSession}
          enabled={isExecutionPage}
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
  const topBarRightSlot = (
    <>
      {pageTopBarActions}
      {chatWorkspaceStageTopActions}
      {chatTopBarActions}
    </>
  )
  const appHeader = isExecutionPage &&
    chatShellSession.hasConversation &&
    !isUnboundProjectWorkspaceActive && (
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
              onOpenRecentProject={bindActiveProjectWorkspaceFolder}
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
                  element={definition.render(routeRenderContext)}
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
