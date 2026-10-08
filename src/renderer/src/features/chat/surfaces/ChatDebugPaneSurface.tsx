import type { ReactElement } from 'react'

import { ChatDebugPanel } from '@/components/debug/panel/ChatDebugPanel'
import {
  type ChatRuntimeState,
  type ChatTraceEvent,
} from '@/hooks/chat/runtime/hooks/useChat/index'

interface ChatDebugPaneSurfaceProps {
  sessionId: string
  onOpenChange?: (open: boolean) => void
  trace: ChatTraceEvent[]
  runtime: ChatRuntimeState
  isStreaming: boolean
}

/** 聊天页右侧的调试面板；只在打开时由聊天页按需加载。 */
export function ChatDebugPaneSurface(props: ChatDebugPaneSurfaceProps): ReactElement {
  return <ChatDebugPanel {...props} open showCloseButton={false} />
}
