import { createPortal } from 'react-dom'
import type { ReactElement, ReactNode } from 'react'
import { BrowserHeaderControls } from '@/components/chat/browser/chrome/BrowserHeaderControls'
import {
  BrowserLinkedChatPane,
  BrowserLinkedChatPopout,
} from '@/components/chat/browser/panels/BrowserLinkedChatPanels'
import { BrowserWorkspaceStage } from '@/components/chat/browser/workspace/BrowserWorkspaceStage'
import { ChatWindow } from '@/components/chat/ChatWindow'
import type { useChatBrowserWorkspaceSurface } from '@/hooks/chat/browser/useChatBrowserWorkspaceSurface'
import type { useChatPageChromeState } from '@/hooks/chat/browser/useChatPageChromeState'
import styles from '@/styles/components/chat/ChatWindow.module.css'

type ChatBrowserWorkspaceSurfaceModel = ReturnType<typeof useChatBrowserWorkspaceSurface>
type ChatPageChromeStateModel = ReturnType<typeof useChatPageChromeState>

interface ChatBrowserWindowSurfaceProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  chatPane: ReactNode
  chromeState: ChatPageChromeStateModel
  debugPane?: ReactNode
  isWorkspaceMutating: boolean
}

export function ChatBrowserWindowSurface({
  browserSurface,
  chatPane,
  chromeState,
  debugPane,
  isWorkspaceMutating,
}: ChatBrowserWindowSurfaceProps): ReactElement {
  const { isBrowserLayoutActive } = browserSurface
  const mainPane = isBrowserLayoutActive ? (
    <BrowserWorkspaceStage
      viewportRef={browserSurface.stage.viewportRef}
      webviewRef={browserSurface.stage.webviewRef}
      currentUrl={browserSurface.stage.addressUrl ?? browserSurface.browserContext?.url ?? null}
      currentUrlLabel={browserSurface.stage.addressLabel}
      isNavigating={browserSurface.stage.isNavigating}
      isPagePending={browserSurface.stage.isPagePending}
      presentationError={browserSurface.stage.presentationError}
      onReload={() => {
        void browserSurface.stage.navigate('reload')
      }}
    />
  ) : (
    chatPane
  )
  const showBrowserSidePane = isBrowserLayoutActive && !chromeState.browserChatPopoutOpen
  const browserSidePane = showBrowserSidePane ? (
    <BrowserLinkedChatPane
      chatPane={chatPane}
      isVisible={showBrowserSidePane}
      onOpenPopout={chromeState.openBrowserChatPopout}
    />
  ) : undefined
  const sidePane = debugPane ?? browserSidePane
  const sidePaneClassName = debugPane ? styles.debugSidePaneSlot : undefined
  const browserChatPopout = (
    <BrowserLinkedChatPopout
      chatPane={chatPane}
      isOpen={isBrowserLayoutActive && chromeState.browserChatPopoutOpen}
      onClose={chromeState.closeBrowserChatPopout}
    />
  )
  const browserHeaderControls =
    isBrowserLayoutActive && chromeState.browserTopBarControlsHost
      ? createPortal(
          <BrowserHeaderControls
            controller={browserSurface.stage}
            browserSiteUrls={browserSurface.browserSiteUrls}
            isSwitchingBrowserSite={browserSurface.stage.isNavigating || isWorkspaceMutating}
            onSelectBrowserSite={browserSurface.selectBrowserSite}
          />,
          chromeState.browserTopBarControlsHost
        )
      : null

  return (
    <>
      {browserHeaderControls}
      <ChatWindow
        mainPane={mainPane}
        sidePane={sidePane}
        sidePaneClassName={sidePaneClassName}
        overlay={
          <div
            className={`${styles.sessionTransitionOverlay} ${
              chromeState.showSessionTransition ? styles.sessionTransitionOverlayActive : ''
            }`.trim()}
            aria-hidden="true"
          />
        }
      />
      {browserChatPopout}
    </>
  )
}
