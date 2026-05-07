import type { ReactElement } from 'react'
import { ChatDebugPanel } from '@/components/debug'
import type { ChatTurnContextSnapshot } from '@/hooks/chat'

export interface ChatDebugPaneState {
  open: boolean
  onOpenChange?: (open: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
}

interface ChatDebugPaneProps {
  debug: ChatDebugPaneState
}

export function ChatDebugPane({ debug }: ChatDebugPaneProps): ReactElement | null {
  const { open, onOpenChange, turnContexts } = debug
  if (!open) {
    return null
  }

  return (
    <ChatDebugPanel
      open={open}
      onOpenChange={onOpenChange}
      showCloseButton={false}
      turnContexts={turnContexts}
    />
  )
}
