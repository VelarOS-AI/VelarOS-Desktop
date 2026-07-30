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
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { ChatCircleIcon, SidebarSimpleIcon, WrenchIcon } from '@phosphor-icons/react'
import { optionalWhen,optionalWhenLazy, toNullable } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { ChromeBrowserIcon } from '@components/brand'
import { ChatWindow } from '@components/chat/ChatWindow'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import type { ChatBrowserWorkspaceSurfaceModel } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import type { useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { useMemoizedFn } from '@hooks/generic'
import { OnboardingShowBrowserSideChatEventName } from '@utils/onboarding/onboardingInteractionEvents'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import { computeChatBrowserWindowLayout } from '@/features/chat/surfaces/computeChatBrowserWindowLayout'
import { useI18n } from '@/i18n'

import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'
import workspaceStageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const cx = StyleUtils.bindCx(chatWindowStyles)

const DefaultBrowserSideChatWidth = 456
const MinimumBrowserSideChatWidth = 352
const MaximumBrowserSideChatWidth = 720
const MinimumBrowserMainPaneWidth = 520

function clampBrowserSideChatWidth(width: number, containerWidth = window.innerWidth): number {
  const availableMaximumWidth =
    containerWidth > 0
      ? Math.max(
          MinimumBrowserSideChatWidth,
          Math.min(MaximumBrowserSideChatWidth, containerWidth - MinimumBrowserMainPaneWidth)
        )
      : MaximumBrowserSideChatWidth

  return Math.max(MinimumBrowserSideChatWidth, Math.min(availableMaximumWidth, width))
}

const LazyBrowserHeaderControls = lazy(async () =>
  import('@components/chat/browser/chrome/BrowserHeaderControls').then((module) => ({
    default: module.BrowserHeaderControls,
  }))
)
const LazyBrowserWorkspaceArtifactsPanel = lazy(async () =>
  import('@components/chat/browser/panels/BrowserWorkspaceArtifactsPanel').then((module) => ({
    default: module.BrowserWorkspaceArtifactsPanel,
  }))
)
const LazyBrowserUserScriptsPanel = lazy(async () =>
  import('@components/chat/browser/panels/BrowserUserScriptsPanel').then((module) => ({
    default: module.BrowserUserScriptsPanel,
  }))
)
const LazyBrowserLinkedChatPane = lazy(async () =>
  import('@components/chat/browser/panels/BrowserLinkedChatPanels').then((module) => ({
    default: module.BrowserLinkedChatPane,
  }))
)
const LazyBrowserLinkedChatPopout = lazy(async () =>
  import('@components/chat/browser/panels/BrowserLinkedChatPanels').then((module) => ({
    default: module.BrowserLinkedChatPopout,
  }))
)
const LazyBrowserWorkspaceStage = lazy(async () =>
  import('@components/chat/browser/workspace/BrowserWorkspaceStage').then((module) => ({
    default: module.BrowserWorkspaceStage,
  }))
)

type ChatPageChromeStateModel = ReturnType<typeof useChatPageChromeState>

export interface ChatBrowserStageSurfaceProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  chatPane: ReactNode
  fullChatPane: ReactNode
  chromeState: ChatPageChromeStateModel
  debugOpen?: boolean
  debugPane?: ReactNode
  debugSidePaneExpanded?: boolean
  initialBrowserSideChatOpen?: boolean
  isWorkspaceMutating: boolean
  overlay?: ReactNode
  sessionId: string
  stageToolbarSlot?: ReactNode
  stageCollapsibleActions?: ReactNode
  onDryRunRecipe?: (relativePath: string) => void
  onDebugOpenChange?: (open: boolean) => void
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
  debugOpen = false,
  debugPane,
  debugSidePaneExpanded = false,
  initialBrowserSideChatOpen = true,
  isWorkspaceMutating,
  overlay,
  sessionId,
  stageToolbarSlot,
  stageCollapsibleActions,
  onDryRunRecipe,
  onDebugOpenChange,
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
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [activeBrowserPanel, setActiveBrowserPanel] =
    useState<Nullable<'artifacts' | 'user-scripts'>>(null)
  const [browserMainPaneOpen, setBrowserMainPaneOpen] = useState(true)
  const [browserSideChatOpen, setBrowserSideChatOpen] = useState(initialBrowserSideChatOpen)
  const [browserSidePaneOverrideOpen, setBrowserSidePaneOverrideOpen] = useState(true)
  const [browserSideChatWidth, setBrowserSideChatWidth] = useState(DefaultBrowserSideChatWidth)
  const [topBarControlsHost, setTopBarControlsHost] = useState<Nullable<HTMLElement>>(null)
  const browserSideChatWidthRef = useRef(browserSideChatWidth)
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
  const artifactsPanelOpen = activeBrowserPanel === 'artifacts'
  const userScriptsPanelOpen = activeBrowserPanel === 'user-scripts'
  const showBrowserSidePaneOverride =
    browserMainPaneOpen && hasBrowserSidePaneOverride && browserSidePaneOverrideOpen
  const showBrowserSidePane = layout.showBrowserSidePane && browserSideChatOpen
  const shouldFitBrowserViewportWidth =
    !!activeBrowserPanel || (!debugPane && (showBrowserSidePaneOverride || showBrowserSidePane))

  useEffect(() => {
    browserSideChatWidthRef.current = browserSideChatWidth
  }, [browserSideChatWidth])

  useEffect(() => {
    onCurrentBrowserUrlChange?.(
      toNullable(browserSurface.stage.addressUrl ?? browserSurface.browserContext?.url)
    )
  }, [
    browserSurface.browserContext?.url,
    browserSurface.stage.addressUrl,
    onCurrentBrowserUrlChange,
  ])

  const syncBrowserSideChatWidth = useCallback((): void => {
    setBrowserSideChatWidth((currentWidth) => {
      const nextWidth = clampBrowserSideChatWidth(currentWidth)
      browserSideChatWidthRef.current = nextWidth
      return nextWidth
    })
  }, [])

  useEffect(() => {
    syncBrowserSideChatWidth()

    window.addEventListener('resize', syncBrowserSideChatWidth)
    return () => {
      window.removeEventListener('resize', syncBrowserSideChatWidth)
    }
  }, [isBrowserLayoutActive, syncBrowserSideChatWidth])

  const handleBrowserSideChatResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      event.preventDefault()

      const startX = event.clientX
      const startWidth = browserSideChatWidthRef.current
      const containerWidth = window.innerWidth
      const previousCursor = document.body.style.cursor
      const previousUserSelect = document.body.style.userSelect
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        const nextWidth = clampBrowserSideChatWidth(
          startWidth - (moveEvent.clientX - startX),
          containerWidth
        )
        browserSideChatWidthRef.current = nextWidth
        setBrowserSideChatWidth(nextWidth)
      }

      const handlePointerUp = (): void => {
        document.body.style.cursor = previousCursor
        document.body.style.userSelect = previousUserSelect
        document.removeEventListener('pointermove', handlePointerMove)
        document.removeEventListener('pointerup', handlePointerUp)
        document.removeEventListener('pointercancel', handlePointerUp)
      }

      document.addEventListener('pointermove', handlePointerMove)
      document.addEventListener('pointerup', handlePointerUp)
      document.addEventListener('pointercancel', handlePointerUp)
    },
    []
  )

  const toggleBrowserSideChat = useCallback((): void => {
    setBrowserSideChatOpen((current) => !current)
  }, [])

  const toggleBrowserSidePaneOverride = useCallback((): void => {
    if (!hasBrowserSidePaneOverride) return

    setBrowserSidePaneOverrideOpen((current) => !current)
  }, [hasBrowserSidePaneOverride])

  const toggleDebugPane = useCallback((): void => {
    onDebugOpenChange?.(!debugOpen)
  }, [debugOpen, onDebugOpenChange])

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
      setActiveBrowserPanel(null)
    }
    window.addEventListener(OnboardingShowBrowserSideChatEventName, showTourStage)
    return () => window.removeEventListener(OnboardingShowBrowserSideChatEventName, showTourStage)
  }, [])

  useEffect(() => {
    if (isBrowserLayoutActive && requestedBrowserWorkspacePath?.trim()) {
      setActiveBrowserPanel('artifacts')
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
      {!!(debugFeaturesEnabled && onDebugOpenChange) && (
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={workspaceStageStyles.workspaceStageControlButton}
          title={debugOpen ? t('debug.closePanel') : t('debug.openPanel')}
          label={debugOpen ? t('debug.closePanel') : t('debug.openPanel')}
          data-active={debugOpen}
          onClick={toggleDebugPane}
        >
          <WrenchIcon size={18} weight="bold" />
        </IconButton>
      )}
    </div>
  ))
  const browserHeaderPersistentAction = optionalWhenLazy(
    isBrowserLayoutActive && browserMainPaneOpen,
    () => <>{stageToolbarSlot}</>
  )
  const browserHeaderCollapsibleActions = optionalWhenLazy(
    isBrowserLayoutActive && browserMainPaneOpen,
    () => <>{stageCollapsibleActions}</>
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
          artifactsPanelOpen={artifactsPanelOpen}
          onToggleArtifactsPanel={() =>
            setActiveBrowserPanel((previous) => (previous === 'artifacts' ? null : 'artifacts'))
          }
          userScriptsPanelOpen={userScriptsPanelOpen}
          onToggleUserScriptsPanel={() =>
            setActiveBrowserPanel((previous) =>
              previous === 'user-scripts' ? null : 'user-scripts'
            )
          }
          persistentAction={browserHeaderPersistentAction}
          collapsibleActions={browserHeaderCollapsibleActions}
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
      {isBrowserLayoutActive && (
        <Suspense fallback={null}>
          {artifactsPanelOpen && (
            <LazyBrowserWorkspaceArtifactsPanel
              sessionId={sessionId}
              isOpen
              onClose={() => setActiveBrowserPanel(null)}
              onDryRunRecipe={onDryRunRecipe}
              requestedPath={requestedBrowserWorkspacePath}
              onRequestedPathConsumed={onRequestedBrowserWorkspacePathConsumed}
            />
          )}
          {userScriptsPanelOpen && (
            <LazyBrowserUserScriptsPanel
              sessionId={sessionId}
              currentUrl={toNullable(
                browserSurface.stage.addressUrl ?? browserSurface.browserContext?.url
              )}
              isOpen
              onClose={() => setActiveBrowserPanel(null)}
            />
          )}
        </Suspense>
      )}
    </div>
  )
  const mainPane = browserMainPaneOpen ? browserMainPane : fullChatPane

  const browserSidePaneContent = optionalWhenLazy(showBrowserSidePane, () => (
    <Suspense fallback={null}>
      <div
        className={chatWindowStyles.browserSideChatResizeHandle}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('browser.resizeLinkedChat')}
        onPointerDown={handleBrowserSideChatResizePointerDown}
      >
        <span className={chatWindowStyles.browserSideChatResizeHandleBar} />
      </div>
      <LazyBrowserLinkedChatPane
        chatPane={chatPane}
        isVisible={showBrowserSidePane}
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
        <div className={chatWindowStyles.browserResizableSidePane}>{browserSidePaneContent}</div>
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
          ? chatWindowStyles.browserResizableSidePane
          : layout.sidePaneClassName
  const sidePaneStyle = optionalWhenLazy(!debugPane, () =>
    optionalWhen(showBrowserSidePaneOverride, sidePaneOverrideStyle)
  )
  const resolvedSidePaneStyle =
    !debugPane && (browserCompositeSidePane || (!showBrowserSidePaneOverride && browserSidePaneContent))
      ? ({
          '--browser-side-chat-width': `${browserSideChatWidth}px`,
        } as CSSProperties)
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
        renderWebview={browserSurface.browserAutomationMode === 'webview'}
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
