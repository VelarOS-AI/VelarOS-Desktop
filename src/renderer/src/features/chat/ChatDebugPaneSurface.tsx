import type { ReactElement } from 'react'
import { ChatDebugPane } from '@/components/chat/panes/ChatDebugPane'
import type { ChatTurnContextSnapshot } from '@/hooks/chat'

interface ChatDebugPaneSurfaceProps {
  open: boolean
  onOpenChange?: (open: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
}

export function ChatDebugPaneSurface({
  open,
  onOpenChange,
  turnContexts,
}: ChatDebugPaneSurfaceProps): ReactElement | null {
  return (
    <ChatDebugPane
      debug={{
        open,
        onOpenChange,
        turnContexts,
      }}
    />
  )
}
