/**
 * Derived layout flags and CSS tokens for Chat's browser-linked window shell.
 * Keeps pane vs popout vs debug slot rules centralized for `ChatBrowserWindowSurface`.
 */

import styles from '@/styles/components/chat/ChatWindow.module.css'

export interface ChatBrowserWindowLayout {
  browserPopoutOpen: boolean
  sessionTransitionOverlayClassName: string
  showBrowserSidePane: boolean
  sidePaneClassName: string | undefined
}

export function computeChatBrowserWindowLayout(input: {
  isBrowserLayoutActive: boolean
  browserChatPopoutOpen: boolean
  showSessionTransition: boolean
  hasDebugPane: boolean
}): ChatBrowserWindowLayout {
  const { isBrowserLayoutActive, browserChatPopoutOpen, showSessionTransition, hasDebugPane } =
    input
  return {
    browserPopoutOpen: isBrowserLayoutActive && browserChatPopoutOpen,
    sessionTransitionOverlayClassName: `${styles.sessionTransitionOverlay} ${
      showSessionTransition ? styles.sessionTransitionOverlayActive : ''
    }`.trim(),
    showBrowserSidePane: isBrowserLayoutActive && !browserChatPopoutOpen,
    sidePaneClassName: hasDebugPane ? styles.debugSidePaneSlot : undefined,
  }
}
