import type { ChatStreamConsumer, ChatStreamEvent, ChatStreamSnapshot } from '@velaros/ipc/protocol'
import { chatStreamProtocol } from '@velaros/ipc/protocol'

import { ConversationRunChangesNotice } from '@shared/conversation/ConversationRunChanges'

// 域：流事件的**纯判定**（要不要丢 / 要不要恢复），不碰 session 状态。
//
// 判定住这里而不是散在 listen/applicator 里：同一个问题（「这条事件现在该怎么处理」）在
// 前台/后台/快照恢复三条路径上必须给同一个答案；判定散开过一次，后台会话的终止事件与
// 前台走了两套口径，答案永不落盘（见 useChatStreamingListen 头注）。

/** 运行完成后的补充投影不重新开启运行态。 */
export function isPostRunStreamEvent(event: ChatStreamEvent): boolean {
  return event.type === 'notice' && event.kind === ConversationRunChangesNotice
}

export function isTerminalStreamEvent(event: ChatStreamEvent): boolean {
  return chatStreamProtocol.isTerminalEvent(event)
}

export function shouldRecoverStoppedSessionForStreamEvent(event: ChatStreamEvent): boolean {
  return !isPostRunStreamEvent(event) && !chatStreamProtocol.isTerminalEvent(event)
}

export function shouldDropLateStreamInput(
  consumer: Pick<ChatStreamConsumer, 'wasUserAborted'>
): boolean {
  return consumer.wasUserAborted
}

export function shouldRecoverStreamingAfterDisconnect(
  consumer: Pick<ChatStreamConsumer, 'mayRecoverFromDisconnect'>
): boolean {
  return consumer.mayRecoverFromDisconnect
}

export function shouldRecoverStreamSnapshot(
  snapshot: Pick<ChatStreamSnapshot, 'isStreaming' | 'items'>,
  wasUserAborted: boolean
): boolean {
  if (!snapshot.isStreaming || wasUserAborted) return false

  return !snapshot.items.some(
    (item) => item.kind === 'event' && chatStreamProtocol.isTerminalEvent(item.event)
  )
}
