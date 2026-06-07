/**
 * 浏览器联动聊天外壳组合树：
 *
 *   ChatBrowserWindowSurface
 *   ├─ 浏览器工作区舞台或聊天面板
 *   ├─ 浏览器联动聊天面板或调试面板
 *   ├─ 浏览器联动聊天浮窗
 *   ├─ 浏览器头部控件传送门
 *   └─ 聊天窗口网格和会话过渡遮罩
 */

import { createPortal } from 'react-dom'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { useState } from 'react'

import { BrowserHeaderControls } from '@components/chat/browser/chrome/BrowserHeaderControls'
import { BrowserWorkspaceArtifactsPanel } from '@components/chat/browser/panels/BrowserWorkspaceArtifactsPanel'
import {
  BrowserLinkedChatPane,
  BrowserLinkedChatPopout,
} from '@components/chat/browser/panels/BrowserLinkedChatPanels'
import { BrowserWorkspaceStage } from '@components/chat/browser/workspace/BrowserWorkspaceStage'
import { ChatWindow } from '@components/chat/ChatWindow'
import type { ChatBrowserWorkspaceSurfaceModel } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import type { useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { useMemoizedFn } from '@hooks/generic'
import { computeChatBrowserWindowLayout } from '@/features/chat/surfaces/computeChatBrowserWindowLayout'

type ChatPageChromeStateModel = ReturnType<typeof useChatPageChromeState>

interface ChatBrowserWindowSurfaceProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  chatPane: ReactNode
  chromeState: ChatPageChromeStateModel
  debugPane?: ReactNode
  debugSidePaneExpanded?: boolean
  isWorkspaceMutating: boolean
  overlay?: ReactNode
  sessionId: string
  onDryRunRecipe?: (relativePath: string) => void
  sidePaneOverride?: ReactNode
  sidePaneOverrideClassName?: string
  sidePaneOverrideStyle?: CSSProperties
}

export function ChatBrowserWindowSurface({
  browserSurface,
  chatPane,
  chromeState,
  debugPane,
  debugSidePaneExpanded = false,
  isWorkspaceMutating,
  overlay,
  sessionId,
  onDryRunRecipe,
  sidePaneOverride,
  sidePaneOverrideClassName,
  sidePaneOverrideStyle,
}: ChatBrowserWindowSurfaceProps): ReactElement {
  const { isBrowserLayoutActive } = browserSurface
  const [artifactsPanelOpen, setArtifactsPanelOpen] = useState(false)

  const layout = computeChatBrowserWindowLayout({
    browserChatPopoutOpen: chromeState.browserChatPopoutOpen,
    hasDebugPane: !!debugPane,
    debugSidePaneExpanded,
    isBrowserLayoutActive,
    showSessionTransition: chromeState.showSessionTransition,
  })

  const mainPane = (
    <div style={{ display: 'flex', minHeight: 0, minWidth: 0, flex: 1 }}>
      <ChatBrowserMainPane
        browserSurface={browserSurface}
        fallbackChatPane={chatPane}
        fitViewportWidth={layout.showBrowserSidePane || artifactsPanelOpen}
      />
      <BrowserWorkspaceArtifactsPanel
        sessionId={sessionId}
        isOpen={artifactsPanelOpen && isBrowserLayoutActive}
        onClose={() => setArtifactsPanelOpen(false)}
        onDryRunRecipe={onDryRunRecipe}
      />
    </div>
  )

  const browserSidePane = optionalWhenLazy(layout.showBrowserSidePane, () => (
    <BrowserLinkedChatPane
      chatPane={chatPane}
      isVisible={layout.showBrowserSidePane}
      onOpenPopout={chromeState.openBrowserChatPopout}
    />
  ))

  const sidePane = debugPane ?? sidePaneOverride ?? browserSidePane
  const sidePaneClassName = debugPane
    ? layout.sidePaneClassName
    : sidePaneOverride
      ? sidePaneOverrideClassName
      : layout.sidePaneClassName
  const sidePaneStyle = optionalWhenLazy(!debugPane, () => optionalWhen(sidePaneOverride, sidePaneOverrideStyle))

  const browserChatPopout = (
    <BrowserLinkedChatPopout
      chatPane={chatPane}
      isOpen={layout.browserPopoutOpen}
      onClose={chromeState.closeBrowserChatPopout}
    />
  )

  const browserHeaderControls = (
    <ChatBrowserHeaderPortal
      browserSurface={browserSurface}
      chromeState={chromeState}
      isWorkspaceMutating={isWorkspaceMutating}
      artifactsPanelOpen={artifactsPanelOpen}
      onToggleArtifactsPanel={() => setArtifactsPanelOpen((previous) => !previous)}
    />
  )

  return (
    <>
      {browserHeaderControls}
      <ChatWindow
        mainPane={mainPane}
        sidePane={sidePane}
        sidePaneClassName={sidePaneClassName}
        sidePaneStyle={sidePaneStyle}
        overlay={
          <>
            <div className={layout.sessionTransitionOverlayClassName} aria-hidden="true" />
            {overlay}
          </>
        }
      />
      {browserChatPopout}
    </>
  )
}

interface ChatBrowserMainPaneProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  fallbackChatPane: ReactNode
  fitViewportWidth: boolean
}

function ChatBrowserMainPane({
  browserSurface,
  fallbackChatPane,
  fitViewportWidth,
}: ChatBrowserMainPaneProps): ReactElement {
  const stage = browserSurface.stage

  const onReload = useMemoizedFn((): void => {
    void stage.navigate('reload')
  })

  if (!browserSurface.isBrowserLayoutActive) return <>{fallbackChatPane}</>

  return (
    <BrowserWorkspaceStage
      viewportRef={stage.viewportRef}
      webviewRef={stage.webviewRef}
      currentUrl={toNullable(stage.addressUrl ?? browserSurface.browserContext?.url)}
      currentUrlLabel={stage.addressLabel}
      fitViewportWidth={fitViewportWidth}
      isNavigating={stage.isNavigating}
      isPagePending={stage.isPagePending}
      isZooming={stage.isZooming}
      isZoomOverlayVisible={stage.isZoomOverlayVisible}
      pageZoomFactor={stage.pageZoomFactor}
      presentationError={stage.presentationError}
      webviewPartition={browserSurface.webviewPartition}
      onReload={onReload}
      onPageZoom={stage.setPageZoom}
    />
  )
}

interface ChatBrowserHeaderPortalProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  chromeState: ChatPageChromeStateModel
  isWorkspaceMutating: boolean
  artifactsPanelOpen: boolean
  onToggleArtifactsPanel: () => void
}

function ChatBrowserHeaderPortal({
  browserSurface,
  chromeState,
  isWorkspaceMutating,
  artifactsPanelOpen,
  onToggleArtifactsPanel,
}: ChatBrowserHeaderPortalProps): Nullable<ReturnType<typeof createPortal>> {
  const isBrowserLayoutActive = browserSurface.isBrowserLayoutActive

  if (!isBrowserLayoutActive || !chromeState.browserTopBarControlsHost) return null

  const stage = browserSurface.stage

  return createPortal(
    <BrowserHeaderControls
      controller={stage}
      browserSiteUrls={browserSurface.browserSiteUrls}
      isSwitchingBrowserSite={stage.isNavigating || isWorkspaceMutating}
      onSelectBrowserSite={browserSurface.selectBrowserSite}
      artifactsPanelOpen={artifactsPanelOpen}
      onToggleArtifactsPanel={onToggleArtifactsPanel}
    />,
    chromeState.browserTopBarControlsHost
  )
}
