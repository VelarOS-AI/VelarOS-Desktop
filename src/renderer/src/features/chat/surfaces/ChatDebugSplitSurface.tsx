import type { ReactElement, ReactNode } from 'react'

import { ChatWindow } from '@/components/chat/ChatWindow'

import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'

interface ChatDebugSplitSurfaceProps {
  mainPane: ReactNode
  debugPane: ReactNode
}

/** 调试侧栏开关共用同一布局，保留主聊天区的组件实例与滚动位置。 */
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
