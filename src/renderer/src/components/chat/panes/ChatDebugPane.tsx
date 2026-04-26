import type { ReactElement } from 'react'
import { ChatDebugPanel } from '@/components/debug'
import type { ChatTraceEvent, ChatTurnContextSnapshot } from '@/hooks/chat'
import type { StreamExecutionGraphPayload } from '@shared/types'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ChatWindow.module.css'

export interface ChatDebugPaneState {
  open: boolean
  onOpenChange?: (open: boolean) => void
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph?: StreamExecutionGraphPayload
}

interface ChatDebugPaneProps {
  debug: ChatDebugPaneState
}

const cx = StyleUtils.bindCx(styles)

export function ChatDebugPane({ debug }: ChatDebugPaneProps): ReactElement {
  const { open, onOpenChange, trace, turnContexts, executionGraph } = debug

  return (
    <div className={cx('debugPane', open ? 'debugPaneOpen' : 'debugPaneClosed')}>
      <ChatDebugPanel
        open={open}
        onOpenChange={onOpenChange}
        trace={trace}
        turnContexts={turnContexts}
        executionGraph={executionGraph}
      />
    </div>
  )
}
