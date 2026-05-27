/**
 * Browser-linked chat shell — composition tree:
 *
 *   ChatBrowserWindowSurface
 *   ├─ BrowserWorkspaceStage | chatPane           (`ChatBrowserMainPane`)
 *   ├─ BrowserLinkedChatPane | debugPane          (`ChatBrowserSideSlot`)
 *   ├─ BrowserLinkedChatPopout                    (floating chat when layout active)
 *   ├─ BrowserHeaderControls → portal               (`ChatBrowserHeaderPortal`)
 *   └─ ChatWindow                                   (grid + session transition overlay)
 */

import { createPortal } from 'react-dom'
import type { CSSProperties, ReactElement, ReactNode } from 'react'

import { BrowserHeaderControls } from '@components/chat/browser/chrome/BrowserHeaderControls'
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
  isWorkspaceMutating: boolean
  overlay?: ReactNode
  sidePaneOverride?: ReactNode
  sidePaneOverrideClassName?: string
  sidePaneOverrideStyle?: CSSProperties
}

export function ChatBrowserWindowSurface({
  browserSurface,
  chatPane,
  chromeState,
  debugPane,
  isWorkspaceMutating,
  overlay,
  sidePaneOverride,
  sidePaneOverrideClassName,
  sidePaneOverrideStyle,
}: ChatBrowserWindowSurfaceProps): ReactElement {
  const { isBrowserLayoutActive } = browserSurface

  const layout = computeChatBrowserWindowLayout({
    browserChatPopoutOpen: chromeState.browserChatPopoutOpen,
    hasDebugPane: !!debugPane,
    isBrowserLayoutActive,
    showSessionTransition: chromeState.showSessionTransition,
  })

  const mainPane = (
    <ChatBrowserMainPane
      browserSurface={browserSurface}
      fallbackChatPane={chatPane}
      fitViewportWidth={layout.showBrowserSidePane}
    />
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

  if (!browserSurface.isBrowserLayoutActive) {
    return <>{fallbackChatPane}</>
  }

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
}

function ChatBrowserHeaderPortal({
  browserSurface,
  chromeState,
  isWorkspaceMutating,
}: ChatBrowserHeaderPortalProps): Nullable<ReturnType<typeof createPortal>> {
  const isBrowserLayoutActive = browserSurface.isBrowserLayoutActive

  if (!isBrowserLayoutActive || !chromeState.browserTopBarControlsHost) {
    return null
  }

  const stage = browserSurface.stage

  return createPortal(
    <BrowserHeaderControls
      controller={stage}
      browserSiteUrls={browserSurface.browserSiteUrls}
      isSwitchingBrowserSite={stage.isNavigating || isWorkspaceMutating}
      onSelectBrowserSite={browserSurface.selectBrowserSite}
    />,
    chromeState.browserTopBarControlsHost
  )
}
