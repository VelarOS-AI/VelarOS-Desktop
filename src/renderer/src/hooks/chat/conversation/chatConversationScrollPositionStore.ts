import { createConversationScrollPositionStore } from '@velaros-ai/ui/conversation'

/**
 * 每个会话的滚动位置——与 Workbench 同一个实现（UI 包 `createConversationScrollPositionStore`）。
 *
 * 跟随到底时每来一段流式内容都会滚一次、存一次：以前每个滚动事件同步写一次 localStorage
 * （流式时每秒上百次），现在先记在内存里、合并成一次写入。存储键沿用原来的，已记下的位置照读。
 */
const chatConversationScrollPositions = createConversationScrollPositionStore({
  storageKey: 'velaros.chat.conversation-scroll-position.v1',
})

export function readChatConversationScrollPosition(sessionId: string): Nullable<number> {
  return chatConversationScrollPositions.read(sessionId.trim())
}

export function saveChatConversationScrollPosition(sessionId: string, scrollTop: number): void {
  chatConversationScrollPositions.save(sessionId.trim(), scrollTop)
}
