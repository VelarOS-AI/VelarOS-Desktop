import type { ReactElement, ReactNode } from 'react'

import { ChatWindow } from '@/components/chat/ChatWindow'

import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'

interface ChatDebugSplitSurfaceProps {
  mainPane: ReactNode
  debugPane: ReactNode
}

/** 调试侧栏的布局样式由聊天展示表面持有，路由页只负责选择当前表面。 */
export function ChatDebugSplitSurface({
  mainPane,
  debugPane,
}: ChatDebugSplitSurfaceProps): ReactElement {
  return (
    <ChatWindow
      mainPane={mainPane}
      sidePane={debugPane}
      sidePaneClassName={chatWindowStyles.debugSidePaneSlot}
    />
  )
}
