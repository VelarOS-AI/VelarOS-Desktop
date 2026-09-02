/**
 * 应用壳：侧边栏与顶栏、主路由组合，
 * 以及「页面 ↔ 会话 kind」单向同步与安全重定向。
 */
import {
  lazy,
  type ReactElement,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { shouldPresentBrowserWorkspaceStage } from '@mods/browser/renderer/features/chat/browserWorkspacePresentation'
import {
  renderDesktopModTopBarStatus,
  renderDesktopModWorkspaceSetupPlaceholder,
} from '@mods/rendererCatalog'
import {
  renderAgentEngineTopBarStatus,
  renderAgentEngineWorkspaceCreationDialog,
} from '@agent-engines/renderer/contribution'
import { useAvailableAgentEnginePluginContributions } from '@agent-engines/renderer/hooks/useAvailableAgentEnginePluginContributions'
import { isFunction, optionalWhen, optionalWhenLazy, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import { AppShell } from '@velaros-ai/ui/product/layout/AppShell'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'

import type { AgentEngineId } from '@velaros/ipc'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkspaceSpaceBinding,
  isRootBoundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { ProductAnalyticsNoticeDialog } from '@components/settings/ProductAnalyticsNoticeDialog'
import { RenderErrorBoundary, renderErrorSelfHealPort } from '@components/shell/RenderErrorBoundary'
import { Sidebar } from '@components/shell/Sidebar'
import { TopBar } from '@components/shell/TopBar'
import { getPageIdFromPath, getPagePath } from '@utils/app/layout.utils'
import {
  isSettingsFocusTarget,
  isSettingsTab,
  type SettingsFocusTarget,
  type SettingsTab,
} from '@utils/settings/settingsRouteGuards'
import { buildExternalModPageDefinitions } from '@/pages/registry/externalModPageDefinitions'
import {
  buildRuntimePageDefinitions,
  canRenderPageForRuntimeSession,
  DefaultPagePath,
  getPageDefinition,
  getPageDefinitionForSessionKind,
  isExternalModPagePath,
  isPageGatePending,
  isPageVisible,
  type PageGateContext,
  type PageId,
  type PageRouteHostContext,
  type PageSessionKind,
  renderPageRoute,
} from '@/pages/registry/pageRegistry'

import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { DesktopModAgentChatPanel } from './features/agentSurface/DesktopModAgentChatPanel'
import { scheduleChatConversationPanePreload } from './features/chat/hooks/useChatConversationPaneLazyLoad'
import { ChatEmptyPlaceholder } from './features/chat/surfaces/ChatEmptyPlaceholder'
import {
  ChatWorkspaceStageTopBarControlsId,
  PageTopBarControlsHostId,
} from './features/chat/surfaces/chatTopBarControlsHost'
import { DynamicGuideHost, TourHost } from './features/onboarding'
import {
  getActiveAgentModIdsInOverview,
  useShellModOverview,
} from './features/shell/contributions/useShellContributions'
import { useLayout } from './hooks/app/navigation/useLayout'
import { useSearchParamValues } from './hooks/app/navigation/useSearchParamValues'
import { useRendererPreferences } from './hooks/app/provider/AppConfigProvider'
import { ChatProvider, useChatAppShell } from './hooks/chat/runtime/hooks/useChat'
import { useEnterableWorkspaceSpaces } from './hooks/workspace/useSpaceRuntimeGates'
import {
  dispatchOnboardingProjectBound,
  type OnboardingProjectSource,
} from './utils/onboarding/onboardingInteractionEvents'
import { rendererIpc } from './ipc'

import styles from '@/styles/app/App.module.css'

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

function isPageSessionKind(kind: string): kind is PageSessionKind {
  return kind === 'chat'
}

function App(): ReactElement {
  // GlobalMessageProvider 必须在 ChatProvider **之上**：ChatProvider 体内的
  // useChatPersistence 要用全局消息报「会话目录写盘失败」，而它此前挂在 MainApp 的 JSX 里，
  // 也就是 ChatProvider 的下游 —— 于是 ChatProvider 一挂载就抛
  // 「useGlobalMessage must be used within GlobalMessageProvider」，整个界面死在启动。
  // 名字里的 Global 就是它该待的位置：任何层级的 hook 都能吐 toast，这条不变式靠位置保证。
  return (
    <GlobalMessageProvider semanticIconColors position="top-right">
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
  const { debugFeaturesEnabled } = useRendererPreferences()
  // 「此刻能新建哪些空间」的唯一来源：注册表暴露档 + descriptor.runtimeGate 探针。
  // 外壳因此不再内联读任何一个运行开关，也不认识任何具体门控空间。
  const enterableSpaces = useEnterableWorkspaceSpaces()
  const browserWorkspaceAvailable = enterableSpaces.includes(WorkspaceSpaceKind.Browser)
  const engineContributions = useAvailableAgentEnginePluginContributions()
  const [engineSetupRequest, setEngineSetupRequest] =
    useState<Nullable<{ engineId: AgentEngineId; folderId: string }>>(null)
  const [browserLayoutActive, setBrowserLayoutActive] = useState(false)
  const [browserStartPageActive, setBrowserStartPageActive] = useState(false)
  // App 外壳只订阅低频切片：流式 delta 不触发根组件重渲染（值比较 selector）。
  const { session: chatShellSession, actions: chatShellActions } = useChatAppShell()
  const {
    addWorkspaceToFolder,
    ensureSessionKind,
    selectOrCreateActiveSessionBrowserWorkspaceContext,
    startNewChat,
    startNewEngineFolder,
    startNewFolder,
  } = chatShellActions
  const modOverview = useShellModOverview()
  const runtimePageDefinitions = useMemo(
    () => buildRuntimePageDefinitions(buildExternalModPageDefinitions(modOverview)),
    [modOverview]
  )
  const page = getPageIdFromPath(location.pathname, runtimePageDefinitions)
  const pageDefinition = getPageDefinition(page, runtimePageDefinitions)
  const isChatPage = page === 'chat'
  const externalPageDeepLinkPending =
    isExternalModPagePath(location.pathname) && modOverview === null
  const pageGateContext = useMemo<PageGateContext>(
    () => ({
      debugFeaturesEnabled,
      modActivationReady: modOverview !== null,
      activeModIds: getActiveAgentModIdsInOverview(modOverview),
    }),
    [debugFeaturesEnabled, modOverview]
  )
  const isBrowserLayoutCapablePage = isChatPage
  const pageTransitionSignal = isBrowserLayoutCapablePage
    ? `${location.pathname}:${chatShellSession.currentSessionId}`
    : location.pathname
  const previousPageTransitionSignalRef = useRef(pageTransitionSignal)
  const [pageTransitionKey, setPageTransitionKey] = useState(0)
  // 浏览器起始页只属于当前浏览器成员。切到/新建 system 或 project 成员时，即使全局开关
  // 还保留着上一个浏览器成员的恢复意图，也不能继续把浏览器舞台投影到新成员上。
  const isCurrentBrowserWorkspace =
    browserWorkspaceAvailable &&
    shouldPresentBrowserWorkspaceStage(chatShellSession.currentSessionSpace)
  const effectiveBrowserStartPageActive =
    isBrowserLayoutCapablePage &&
    isCurrentBrowserWorkspace &&
    (browserStartPageActive || !browserLayoutActive)
  const isUnboundProjectWorkspaceActive =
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
    void navigate(getPagePath(nextPage, runtimePageDefinitions))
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
      // 门是可用性门：能不能**新建**按注册表现问一次。启动页给的选项已经过同一道筛，
      // 这里复查一遍是为了拦住引导/深链这类不经过列表的入口，而不是替它们猜一个回落空间。
      if (!enterableSpaces.includes(space))
        throw new AppError('UNAVAILABLE', '该工作区当前未启用，请先在设置里开启后再创建。')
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
    [addWorkspaceToFolder, enterableSpaces, startNewChat, startNewFolder]
  )
  const launchEngineWorkspace = useCallback((engineId: AgentEngineId): void => {
    setEngineSetupRequest({ engineId, folderId: '' })
  }, [])
  const bindActiveProjectWorkspaceFolder = useCallback(
    async (projectRef: string, source: OnboardingProjectSource): Promise<void> => {
      const folderId = chatShellSession.currentSessionFolderId
      const added = await addWorkspaceToFolder(folderId, WorkspaceSpaceKind.Project, {
        projectRef,
      })
      if (!added) throw new AppError('CONFLICT', '项目工作区已不可用。')
      dispatchOnboardingProjectBound(projectRef, source)
    },
    [addWorkspaceToFolder, chatShellSession.currentSessionFolderId]
  )
  const openPendingProjectWorkspaceFolder = useCallback(async (): Promise<void> => {
    const projectRef = toNullable(
      toNullable(Result.unwrap(await rendererIpc.system.pickDirectory()))?.trim()
    )
    if (projectRef) await bindActiveProjectWorkspaceFolder(projectRef, 'existing')
  }, [bindActiveProjectWorkspaceFolder])
  const createPendingProjectWorkspaceFolder = useCallback(
    async (name: string): Promise<void> => {
      const projectRef = Result.unwrap(await rendererIpc.project.createProjectDirectory(name))
      await bindActiveProjectWorkspaceFolder(projectRef, 'new')
    },
    [bindActiveProjectWorkspaceFolder]
  )
  // 顶部切换器「+」在当前 folder 新增一个工作区；项目先进入选择页，浏览器直接进入起始页。
  const addWorkspaceToActiveFolder = useCallback(
    async (space: WorkspaceSpaceKind): Promise<void> => {
      // 与 launchWorkspace 同款：按绑定语义分派（root 先建未绑定成员，site 建后翻起始页）。
      const binding = getWorkspaceSpaceBinding(space)
      if (binding === 'root') {
        const folderId = chatShellSession.currentSessionFolderId
        const added = await addWorkspaceToFolder(folderId, space, {
          deferProjectBinding: true,
          forceNew: true,
        })
        if (!added) throw new AppError('CONFLICT', '无法创建项目工作区。')
        return
      }

      const added = await addWorkspaceToFolder(
        chatShellSession.currentSessionFolderId,
        space,
        undefined
      )
      if (added && binding === 'site') setBrowserStartPageActive(true)
    },
    [addWorkspaceToFolder, chatShellSession.currentSessionFolderId]
  )
  /**
   * 新建一个外部 agent 工作区。
   *
   * 判决（2026-08-07）：**优先加进当前对话**，没有当前对话才新建一条。上一版无条件走
   * `startNewEngineFolder`，于是用户在某个文件夹里点「+」，侧边栏却冒出一个新文件夹——绑定当时
   * 挂在 folder 上，除了新建没有第二条路。绑定下沉到工作区之后这条路就通了。
   *
   * `projectRef` 传的就是引擎的工作目录：engine 空间是 root 绑定空间，不传会再弹一次选目录。
   */
  const createEngineWorkspace = useCallback(
    async (workspaceRoot: string): Promise<void> => {
      if (!engineSetupRequest) throw new AppError('UNAVAILABLE', '开发引擎插件当前不可用。')
      const { engineId } = engineSetupRequest
      // 目标 folder：侧边栏点的是哪一条就加进哪一条；顶栏「+」没指定就用当前对话。
      const folderId = engineSetupRequest.folderId || chatShellSession.currentSessionFolderId
      if (folderId) {
        const added = await addWorkspaceToFolder(folderId, WorkspaceSpaceKind.Engine, {
          forceNew: true,
          projectRef: workspaceRoot,
          engineBinding: { kind: 'engine', engineId, workspaceRoot },
        })
        if (added) return
      }
      await startNewEngineFolder(engineId, workspaceRoot)
    },
    [
      addWorkspaceToFolder,
      chatShellSession.currentSessionFolderId,
      engineSetupRequest,
      startNewEngineFolder,
    ]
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
    // 关门只收「新建入口」，**不动已打开的会话**：启用门是可用性门，fail 方向是数据可见、
    // 能力拒绝（design-principles §7）。此处曾把用户从引擎会话上强行拽走（startNewChat），
    // 配合列表过滤后净效果是「我的对话没了」——磁盘上完好、界面上既看不到也删不掉。
    // 现在留在原地：转录照读，输入区由 composer 的门关提示禁用并指向开关。
    if (!engineSetupRequest) return
    if (engineContributions.some((entry) => entry.engineId === engineSetupRequest.engineId)) return
    setEngineSetupRequest(null)
  }, [engineContributions, engineSetupRequest])

  useEffect(() => {
    if (previousPageTransitionSignalRef.current === pageTransitionSignal) return

    previousPageTransitionSignalRef.current = pageTransitionSignal
    setPageTransitionKey((key) => key + 1)
  }, [pageTransitionSignal])

  useEffect(() => {
    if (externalPageDeepLinkPending || isPageGatePending(pageDefinition, pageGateContext)) return

    if (!isPageVisible(pageDefinition, pageGateContext)) {
      void navigate(DefaultPagePath, { replace: true })
      return
    }

    // 仅让 URL 跟随会话类型，避免反向改 kind；首屏恢复会话时常用 navigate 规避路由竞态。
    if (!canRenderPageForRuntimeSession(pageDefinition, chatShellSession.currentSessionKind)) {
      const sessionPageDefinition = isPageSessionKind(chatShellSession.currentSessionKind)
        ? getPageDefinitionForSessionKind(
            chatShellSession.currentSessionKind,
            runtimePageDefinitions
          )
        : null
      if (sessionPageDefinition && isPageVisible(sessionPageDefinition, pageGateContext)) {
        void navigate(sessionPageDefinition.path, { replace: true })
        return
      }

      if (pageDefinition.sessionKind === 'chat') {
        ensureSessionKind()
        return
      }

      void navigate(DefaultPagePath, { replace: true })
    }
  }, [
    chatShellSession.currentSessionKind,
    debugFeaturesEnabled,
    ensureSessionKind,
    externalPageDeepLinkPending,
    navigate,
    page,
    pageDefinition,
    pageGateContext,
    requestedTabParam,
    runtimePageDefinitions,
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
  const pageTopBarActions = (
    <div id={PageTopBarControlsHostId} className={styles.emptyTopBarControlsHost} />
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
    isBrowserLayoutCapablePage && chatShellSession.hasConversation && !!chatTopBarSession,
    <div
      className={styles.chatSpaceDock}
      data-chat-space-dock
      data-tour-include-menu-panels="workspace-dock"
    >
      <Suspense fallback={null}>
        <LazyChatTopBarControls
          currentSession={chatTopBarSession!}
          enabled={isBrowserLayoutCapablePage}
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
  // 引擎可用状态挂在顶栏左上角，与右侧按钮同一行；非引擎会话时组件自己回 null。
  const chatTopBarStatus = optionalWhen(
    isBrowserLayoutCapablePage && !!chatTopBarSession,
    <>
      {renderDesktopModTopBarStatus({
        sessionId: chatShellSession.currentSessionId,
        space: chatShellSession.currentSessionSpace,
      })}
      {renderAgentEngineTopBarStatus({
        sessionId: chatShellSession.currentSessionId,
        space: chatShellSession.currentSessionSpace,
      })}
    </>
  )
  const appHeader = (
    <div className={styles.appHeaderLayer}>
      <TopBar
        meta={{ contextControl: chatTopBarStatus }}
        actions={{
          rightSlot: topBarRightSlot,
        }}
      />
      {chatSpaceDock}
    </div>
  )
  const routeRenderContext: PageRouteHostContext = {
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
    hostSurfaces: {
      AgentChatPanel: DesktopModAgentChatPanel,
    },
    invokeModCapability: async (request) => {
      const result = await rendererIpc.settings.invokeModCapability(request)
      return result.ok ? result.data : { status: 'failed', reason: result.error.message }
    },
    readModSettings: async (modId) => {
      const result = await rendererIpc.settings.getModSettings()
      return result.ok
        ? { status: 'ok', values: result.data[modId] ?? {} }
        : { status: 'failed', reason: result.error.message }
    },
    patchModSettings: async (modId, values) => {
      const result = await rendererIpc.settings.patchModSettings({ modId, values })
      return result.ok
        ? { status: 'ok', values: result.data[modId] ?? {} }
        : { status: 'failed', reason: result.error.message }
    },
  }

  return (
    <>
      <AppShell
        sidebarCollapsed={sidebarCollapsed}
        sidebar={
          <Sidebar
            pageGateContext={pageGateContext}
            pageDefinitions={runtimePageDefinitions}
            control={{
              activePageId: page,
              onNavigate: navigateToPage,
              collapsed: sidebarCollapsed,
              onToggleSidebar: toggleSidebar,
              onShowBrowserStartPage: showBrowserStartPage,
              onRequestEngineWorkspace: (folderId: string, engineId: AgentEngineId): void => {
                setEngineSetupRequest({ folderId, engineId })
              },
            }}
          />
        }
        header={appHeader}
      >
        <div className={styles.pageTransitionRoot}>
          {isUnboundProjectWorkspaceActive && isChatPage ? (
            renderDesktopModWorkspaceSetupPlaceholder({
              kind: 'project',
              onCreateFolder: createPendingProjectWorkspaceFolder,
              onOpenFolder: openPendingProjectWorkspaceFolder,
            })
          ) : !chatShellSession.hasConversation && isChatPage ? (
            <ChatEmptyPlaceholder
              onLaunchWorkspace={launchWorkspace}
              onLaunchEngine={launchEngineWorkspace}
            />
          ) : (
            <Routes>
              <Route path="/" element={<Navigate to={DefaultPagePath} replace />} />
              {runtimePageDefinitions.map((definition) => (
                <Route
                  key={definition.id}
                  path={definition.path}
                  element={renderPageRoute(definition, routeRenderContext, pageGateContext)}
                />
              ))}
              <Route
                path="*"
                element={
                  externalPageDeepLinkPending ? null : <Navigate to={DefaultPagePath} replace />
                }
              />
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
      {renderAgentEngineWorkspaceCreationDialog({
        engineId: engineSetupRequest?.engineId ?? 'codex',
        open: !!engineSetupRequest,
        onOpenChange: (open) => !open && setEngineSetupRequest(null),
        onConfirm: createEngineWorkspace,
      })}
    </>
  )
}

export default App
