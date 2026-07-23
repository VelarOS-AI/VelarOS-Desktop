/**
 * 为聊天浏览器联动窗口外壳派生布局标记和样式令牌。
 * 将面板、浮窗和调试槽规则集中在这里。
 */

import styles from '@/styles/components/chat/ChatWindow.module.css'

export interface ChatBrowserWindowLayout {
  browserPopoutOpen: boolean
  showBrowserSidePane: boolean
  sidePaneClassName?: string
}

export function computeChatBrowserWindowLayout(input: {
  isBrowserLayoutActive: boolean
  browserChatPopoutOpen: boolean
  hasDebugPane: boolean
  debugSidePaneExpanded?: boolean
}): ChatBrowserWindowLayout {
  const {
    isBrowserLayoutActive,
    browserChatPopoutOpen,
    hasDebugPane,
    debugSidePaneExpanded = false,
  } = input
  const debugSidePaneClassName = hasDebugPane
    ? `${styles.debugSidePaneSlot} ${
        debugSidePaneExpanded ? styles.debugSidePaneSlotExpanded : ''
      }`.trim()
    : undefined

  return {
    browserPopoutOpen: isBrowserLayoutActive && browserChatPopoutOpen,
    showBrowserSidePane: isBrowserLayoutActive && !browserChatPopoutOpen && !hasDebugPane,
    sidePaneClassName: debugSidePaneClassName,
  }
}
