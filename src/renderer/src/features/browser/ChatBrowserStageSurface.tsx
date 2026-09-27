/**
 * 域：**浏览器空间的会话页外壳**（主区 = 浏览器舞台或全宽聊天，侧区 = 调试面板 / 覆盖面 / 联动聊天）。
 *
 * 组合树：
 *   ChatBrowserStageSurface
 *   ├─ 浏览器工作区舞台或聊天面板
 *   ├─ 浏览器联动聊天面板或调试面板
 *   ├─ 浏览器联动聊天浮窗
 *   ├─ 浏览器舞台工具条控件
 *   └─ 聊天窗口网格
 *
 * ## 侧区是一条**优先级链**，不是并列开关（改顺序会改产品行为）
 *   `debugPane`（调试档独占） > 覆盖面 + 联动聊天的组合 > 只有覆盖面 > 只有联动聊天 > 空。
 *   `sidePane` / `sidePaneClassName` / `resolvedSidePaneStyle` 三条链**必须同序**：三者错位的表现是
 *   「面板画对了但宽度/圆角是另一档的」。加新侧区时三处一起加，别只加渲染。
 *
 * ## 其他不变量
 *  - **主区不存在时不回落空白**：浏览器主区被折叠（`browserMainPaneOpen=false`）时主区换成全宽聊天，
 *    而不是让页面空着——浏览器空间未绑站点是正常态（见 useBrowserPageStage 文件头）。
 *  - **顶栏按钮走 portal**：本组件不拥有顶栏 DOM，宿主 div 由 App 提供（`chatTopBarControlsHost`），
 *    找不到宿主时静默不投（挂载顺序不保证）。
 *  - **侧栏宽度镜像 ref**：拖拽回调要在同一帧读到新宽度，state 下一帧才到。
 */

import {
  type CSSProperties,
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { ChatCircleIcon, SidebarSimpleIcon } from '@phosphor-icons/react'

import { isNotNull, optionalWhen, optionalWhenLazy, toNullable } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import {
  BrowserArtifactsWindowFrameName,
  BrowserUserScriptsWindowFrameName,
} from '@shared/constants/windows'
import { ChromeBrowserIcon } from '@/components/brand'
import { ChatWindow } from '@/components/chat/ChatWindow'
import { ChatPopoutWindow } from '@/features/chat/surfaces/ChatPopoutWindow'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import { computeChatBrowserWindowLayout } from '@/features/chat/surfaces/computeChatBrowserWindowLayout'
import { useStageSideChatWidth } from '@/features/chat/surfaces/useStageSideChatWidth'
import { useMemoizedFn } from '@/hooks/generic'
import { useI18n } from '@/i18n'
import { OnboardingShowBrowserSideChatEventName } from '@/utils/onboarding/onboardingInteractionEvents'

import type { ChatBrowserWorkspaceSurfaceModel } from './hooks/useChatBrowserWorkspaceSurface'
import type { useChatPageChromeState } from './hooks/useChatPageChromeState'

import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'
import workspaceStageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const cx = StyleUtils.bindCx(chatWindowStyles)

const LazyBrowserHeaderControls = lazy(async () =>
  import('./chrome/BrowserHeaderControls').then((module) => ({
    default: module.BrowserHeaderControls,
  }))
)
const LazyBrowserWorkspaceArtifactsPanel = lazy(async () =>
  import('./panels/BrowserWorkspaceArtifactsPanel').then((module) => ({
    default: module.BrowserWorkspaceArtifactsPanel,
  }))
)
const LazyBrowserUserScriptsPanel = lazy(async () =>
  import('./panels/BrowserUserScriptsPanel').then((module) => ({
    default: module.BrowserUserScriptsPanel,
  }))
)
const LazyBrowserLinkedChatPane = lazy(async () =>
  import('./panels/BrowserLinkedChatPanels').then((module) => ({
    default: module.BrowserLinkedChatPane,
  }))
)
const LazyBrowserLinkedChatPopout = lazy(async () =>
  import('./panels/BrowserLinkedChatPanels').then((module) => ({
    default: module.BrowserLinkedChatPopout,
  }))
)
const LazyBrowserWorkspaceStage = lazy(async () =>
  import('./workspace/BrowserWorkspaceStage').then((module) => ({
    default: module.BrowserWorkspaceStage,
  }))
)

type ChatPageChromeStateModel = ReturnType<typeof useChatPageChromeState>

export interface ChatBrowserStageSurfaceProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  chatPane: ReactNode
  fullChatPane: ReactNode
  chromeState: ChatPageChromeStateModel
  debugPane?: ReactNode
  debugSidePaneExpanded?: boolean
  initialBrowserSideChatOpen?: boolean
  sideChatNavigatorAvailable?: boolean
  isWorkspaceMutating: boolean
  overlay?: ReactNode
  sessionId: string
  stageToolbarSlot?: ReactNode
  onCurrentBrowserUrlChange?: (url: Nullable<string>) => void
  onOpenBrowserHome?: () => void
  onRequestedBrowserWorkspacePathConsumed?: () => void
  requestedBrowserWorkspacePath?: LooseOptional<string>
  sidePaneOverride?: ReactNode
  sidePaneOverrideClassName?: string
  sidePaneOverrideStyle?: CSSProperties
}

export function ChatBrowserStageSurface({
  browserSurface,
  chatPane,
  fullChatPane,
  chromeState,
  debugPane,
  debugSidePaneExpanded = false,
  initialBrowserSideChatOpen = true,
  sideChatNavigatorAvailable = true,
  isWorkspaceMutating,
  overlay,
  sessionId,
  stageToolbarSlot,
  onCurrentBrowserUrlChange,
  onOpenBrowserHome,
  onRequestedBrowserWorkspacePathConsumed,
  requestedBrowserWorkspacePath = null,
  sidePaneOverride,
  sidePaneOverrideClassName,
  sidePaneOverrideStyle,
}: ChatBrowserStageSurfaceProps): ReactElement {
  const { t } = useI18n()
  const { isBrowserLayoutActive } = browserSurface
  // 「已保存内容」「网页脚本」各开一个独立窗口：值是聚焦请求（每点一次入口加一，开着就提到前面），null 是没开
  const [artifactsWindow, setArtifactsWindow] = useState<Nullable<number>>(null)
  const [userScriptsWindow, setUserScriptsWindow] = useState<Nullable<number>>(null)
  const [browserMainPaneOpen, setBrowserMainPaneOpen] = useState(true)
  const [browserSideChatOpen, setBrowserSideChatOpen] = useState(initialBrowserSideChatOpen)
  const [browserSidePaneOverrideOpen, setBrowserSidePaneOverrideOpen] = useState(true)
  const [topBarControlsHost, setTopBarControlsHost] = useState<Nullable<HTMLElement>>(null)
  // 浏览器舞台复用通用侧边聊天宽度机制（钳制 / 拖拽 / CSS 变量）。
  const sideChat = useStageSideChatWidth(isBrowserLayoutActive)
  const handleOpenBrowserHome = useMemoizedFn(async (): Promise<void> => {
    await browserSurface.openBrowserHome()
    onOpenBrowserHome?.()
  })

  const layout = computeChatBrowserWindowLayout({
    browserChatPopoutOpen: chromeState.browserChatPopoutOpen,
    hasDebugPane: !!debugPane,
    debugSidePaneExpanded,
    isBrowserLayoutActive: isBrowserLayoutActive && browserMainPaneOpen,
  })
  const hasBrowserSidePaneOverride = !!sidePaneOverride
  const showBrowserSidePaneOverride =
    browserMainPaneOpen && hasBrowserSidePaneOverride && browserSidePaneOverrideOpen
  const showBrowserSidePane = layout.showBrowserSidePane && browserSideChatOpen
  const shouldFitBrowserViewportWidth =
    !debugPane && (showBrowserSidePaneOverride || showBrowserSidePane)

  useEffect(() => {
    onCurrentBrowserUrlChange?.(
      toNullable(browserSurface.stage.addressUrl ?? browserSurface.browserContext?.url)
    )
  }, [
    browserSurface.browserContext?.url,
    browserSurface.stage.addressUrl,
    onCurrentBrowserUrlChange,
  ])

  const toggleBrowserSideChat = useCallback((): void => {
    setBrowserSideChatOpen((current) => !current)
  }, [])

  const toggleBrowserSidePaneOverride = useCallback((): void => {
    if (!hasBrowserSidePaneOverride) return

    setBrowserSidePaneOverrideOpen((current) => !current)
  }, [hasBrowserSidePaneOverride])

  useEffect(() => {
    setTopBarControlsHost(document.getElementById(ChatWorkspaceStageTopBarControlsId))
  }, [])

  useEffect(() => {
    if (!hasBrowserSidePaneOverride) return

    setBrowserSidePaneOverrideOpen(true)
  }, [hasBrowserSidePaneOverride])

  useEffect(() => {
    setBrowserMainPaneOpen(true)
  }, [sessionId])

  useEffect(() => {
    const showTourStage = (): void => {
      setBrowserMainPaneOpen(true)
      setBrowserSideChatOpen(true)
      setArtifactsWindow(null)
      setUserScriptsWindow(null)
    }
    window.addEventListener(OnboardingShowBrowserSideChatEventName, showTourStage)
    return () => window.removeEventListener(OnboardingShowBrowserSideChatEventName, showTourStage)
  }, [])

  useEffect(() => {
    if (isBrowserLayoutActive && requestedBrowserWorkspacePath?.trim()) {
      setArtifactsWindow((request) => (request ?? 0) + 1)
    }
  }, [isBrowserLayoutActive, requestedBrowserWorkspacePath])

  const topBarControls = optionalWhenLazy(isBrowserLayoutActive, () => (
    <div
      className={workspaceStageStyles.workspaceStageControls}
      data-tour-id="browser-layout-controls"
    >
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={`${workspaceStageStyles.workspaceStageControlButton} ${workspaceStageStyles.workspaceStageControlLeadingButton}`}
        title={
          browserMainPaneOpen ? t('browser.hideWorkspacePanel') : t('browser.showWorkspacePanel')
        }
        label={
          browserMainPaneOpen ? t('browser.hideWorkspacePanel') : t('browser.showWorkspacePanel')
        }
        data-active={browserMainPaneOpen}
        onClick={() => setBrowserMainPaneOpen((open) => !open)}
      >
        <ChromeBrowserIcon size={18} />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={workspaceStageStyles.workspaceStageControlButton}
        title={showBrowserSidePaneOverride ? t('browser.hideSidePane') : t('browser.showSidePane')}
        label={showBrowserSidePaneOverride ? t('browser.hideSidePane') : t('browser.showSidePane')}
        disabled={!hasBrowserSidePaneOverride}
        data-active={showBrowserSidePaneOverride}
        onClick={toggleBrowserSidePaneOverride}
      >
        <SidebarSimpleIcon size={18} />
      </IconButton>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={`${workspaceStageStyles.workspaceStageControlButton} ${workspaceStageStyles.workspaceStageControlLeadingButton}`}
        title={browserSideChatOpen ? t('browser.hideLinkedChat') : t('browser.showLinkedChat')}
        label={browserSideChatOpen ? t('browser.hideLinkedChat') : t('browser.showLinkedChat')}
        data-active={browserSideChatOpen}
        onClick={toggleBrowserSideChat}
      >
        <ChatCircleIcon size={18} />
      </IconButton>
    </div>
  ))
  const browserHeaderPersistentAction = optionalWhenLazy(
    isBrowserLayoutActive && browserMainPaneOpen,
    () => <>{stageToolbarSlot}</>
  )
  const browserHeaderControls = optionalWhenLazy(
    isBrowserLayoutActive && browserMainPaneOpen,
    () => (
      <Suspense fallback={null}>
        <LazyBrowserHeaderControls
          controller={browserSurface.stage}
          browserSiteUrls={browserSurface.browserSiteUrls}
          isSwitchingBrowserSite={browserSurface.stage.isNavigating || isWorkspaceMutating}
          onSelectBrowserSite={browserSurface.selectBrowserSite}
          onOpenBrowserHome={handleOpenBrowserHome}
          onNavigateAddress={browserSurface.openBrowserLink}
          onOpenArtifactsWindow={() => setArtifactsWindow((request) => (request ?? 0) + 1)}
          onOpenUserScriptsWindow={() => setUserScriptsWindow((request) => (request ?? 0) + 1)}
          persistentAction={browserHeaderPersistentAction}
        />
      </Suspense>
    )
  )
  const browserStageToolbarSlot = optionalWhenLazy(
    isBrowserLayoutActive && browserMainPaneOpen,
    () => <>{browserHeaderControls}</>
  )

  const browserMainPane = (
    <div
      style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1 }}
      data-tour-id="browser-main-pane"
    >
      <ChatBrowserMainPane
        browserSurface={browserSurface}
        fallbackChatPane={chatPane}
        fitViewportWidth={shouldFitBrowserViewportWidth}
        stageToolbarSlot={browserStageToolbarSlot}
      />
    </div>
  )
  const mainPane = browserMainPaneOpen ? browserMainPane : fullChatPane

  const browserSidePaneContent = optionalWhenLazy(showBrowserSidePane, () => (
    <Suspense fallback={null}>
      <div
        className={chatWindowStyles.stageSideChatResizeHandle}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('browser.resizeLinkedChat')}
        onPointerDown={sideChat.onResizePointerDown}
      >
        <span className={chatWindowStyles.stageSideChatResizeHandleBar} />
      </div>
      <LazyBrowserLinkedChatPane
        chatPane={chatPane}
        isVisible={showBrowserSidePane}
        navigatorAvailable={sideChatNavigatorAvailable}
        onOpenPopout={chromeState.openBrowserChatPopout}
      />
    </Suspense>
  ))
  const browserSidePaneOverride = optionalWhenLazy(showBrowserSidePaneOverride, () => (
    <div
      className={StyleUtils.cx(cx('browserSidePaneOverrideSlot'), sidePaneOverrideClassName)}
      style={sidePaneOverrideStyle}
    >
      {sidePaneOverride}
    </div>
  ))
  const browserCompositeSidePane = optionalWhenLazy(
    showBrowserSidePaneOverride && browserSidePaneContent,
    () => (
      <>
        {browserSidePaneOverride}
        <div className={chatWindowStyles.stageResizableSidePane}>{browserSidePaneContent}</div>
      </>
    )
  )

  const sidePane =
    debugPane ??
    browserCompositeSidePane ??
    (showBrowserSidePaneOverride ? sidePaneOverride : null) ??
    browserSidePaneContent
  const sidePaneClassName = debugPane
    ? layout.sidePaneClassName
    : browserCompositeSidePane
      ? chatWindowStyles.browserCompositeSidePaneSlot
      : showBrowserSidePaneOverride
        ? sidePaneOverrideClassName
        : browserSidePaneContent
          ? chatWindowStyles.stageResizableSidePane
          : layout.sidePaneClassName
  const sidePaneStyle = optionalWhenLazy(!debugPane, () =>
    optionalWhen(showBrowserSidePaneOverride, sidePaneOverrideStyle)
  )
  const resolvedSidePaneStyle =
    !debugPane &&
    (browserCompositeSidePane || (!showBrowserSidePaneOverride && browserSidePaneContent))
      ? sideChat.style
      : sidePaneStyle

  const browserChatPopout = optionalWhenLazy(layout.browserPopoutOpen, () => (
    <Suspense fallback={null}>
      <LazyBrowserLinkedChatPopout
        chatPane={chatPane}
        isOpen={layout.browserPopoutOpen}
        onClose={chromeState.closeBrowserChatPopout}
      />
    </Suspense>
  ))

  return (
    <>
      <ChatWindow
        tourId={isBrowserLayoutActive ? 'browser-automation-stage' : undefined}
        mainPane={mainPane}
        sidePane={sidePane}
        sidePaneClassName={sidePaneClassName}
        sidePaneStyle={resolvedSidePaneStyle}
        overlay={overlay}
      />
      {isBrowserLayoutActive && topBarControlsHost
        ? createPortal(topBarControls, topBarControlsHost)
        : null}
      {browserChatPopout}
      {isBrowserLayoutActive && isNotNull(artifactsWindow) && (
        <ChatPopoutWindow
          title={t('browser.workspaceArtifacts')}
          windowName={BrowserArtifactsWindowFrameName}
          focusRequest={artifactsWindow}
          onClose={() => setArtifactsWindow(null)}
        >
          <Suspense fallback={null}>
            <LazyBrowserWorkspaceArtifactsPanel
              sessionId={sessionId}
              requestedPath={requestedBrowserWorkspacePath}
              onRequestedPathConsumed={onRequestedBrowserWorkspacePathConsumed}
            />
          </Suspense>
        </ChatPopoutWindow>
      )}
      {isBrowserLayoutActive && isNotNull(userScriptsWindow) && (
        <ChatPopoutWindow
          title={t('browser.userScripts')}
          windowName={BrowserUserScriptsWindowFrameName}
          focusRequest={userScriptsWindow}
          onClose={() => setUserScriptsWindow(null)}
        >
          <Suspense fallback={null}>
            <LazyBrowserUserScriptsPanel
              sessionId={sessionId}
              currentUrl={toNullable(
                browserSurface.stage.addressUrl ?? browserSurface.browserContext?.url
              )}
            />
          </Suspense>
        </ChatPopoutWindow>
      )}
    </>
  )
}

interface ChatBrowserMainPaneProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  fallbackChatPane: ReactNode
  fitViewportWidth: boolean
  stageToolbarSlot?: ReactNode
}

function ChatBrowserMainPane({
  browserSurface,
  fallbackChatPane,
  fitViewportWidth,
  stageToolbarSlot,
}: ChatBrowserMainPaneProps): ReactElement {
  const stage = browserSurface.stage

  const onReload = useMemoizedFn((): void => {
    void stage.navigate('reload')
  })

  if (!browserSurface.isBrowserLayoutActive) return <>{fallbackChatPane}</>

  return (
    <Suspense fallback={null}>
      <LazyBrowserWorkspaceStage
        viewportRef={stage.viewportRef}
        webviewRef={stage.webviewRef}
        currentUrl={toNullable(stage.addressUrl ?? browserSurface.browserContext?.url)}
        currentUrlLabel={stage.addressLabel}
        fitViewportWidth={fitViewportWidth}
        hasPresentedPage={!!stage.pageState.url}
        isNavigating={stage.isNavigating}
        isPagePending={stage.isPagePending}
        isSettingViewport={stage.isSettingViewport}
        isZooming={stage.isZooming}
        isZoomOverlayVisible={stage.isZoomOverlayVisible}
        pageZoomFactor={stage.pageZoomFactor}
        viewport={stage.pageState.viewport}
        browserViewMode={stage.browserViewMode}
        presentationError={stage.presentationError}
        screenshotShutter={stage.screenshotShutter}
        onScreenshotShutterDone={stage.dismissScreenshotShutter}
        captureFreeze={stage.captureFreeze}
        onCaptureFreezeShown={stage.confirmCaptureFreeze}
        toolbarSlot={stageToolbarSlot}
        webviewPartition={browserSurface.webviewPartition}
        onNavigateAddress={browserSurface.openBrowserLink}
        onReload={onReload}
        onPageZoom={stage.setPageZoom}
        onViewportResize={stage.setViewport}
      />
    </Suspense>
  )
}
