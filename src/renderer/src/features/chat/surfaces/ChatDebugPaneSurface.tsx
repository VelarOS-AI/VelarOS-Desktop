import type { ReactElement } from 'react'

import { ChatDebugPanel } from '@/components/debug'
import type { ChatRuntimeState, ChatTraceEvent, ChatTurnContextSnapshot } from '@/hooks/chat'

interface ChatDebugPaneSurfaceProps {
  sessionId: string
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
  trace: ChatTraceEvent[]
  runtime: ChatRuntimeState
  isStreaming: boolean
  goalMode: boolean
}

/** 聊天页右侧的调试面板；只在打开时由聊天页按需加载。 */
export function ChatDebugPaneSurface(props: ChatDebugPaneSurfaceProps): ReactElement {
  return <ChatDebugPanel {...props} open showCloseButton={false} />
}
