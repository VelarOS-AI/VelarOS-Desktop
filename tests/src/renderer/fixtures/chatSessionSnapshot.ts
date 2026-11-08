/** 测试用当前产品快照恢复及 Main 摘要响应装配，不读取任何旧存储格式。 */
import type { ChatSessionStateDiskEntry, ChatSessionStateSaveSnapshot } from '@velaros/ipc'

import type { ChatSession, StoredChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { restoreSessionFromDisk } from '@/hooks/chat/state/session/chatSessionPersistence'

/** Main 初读只返回 worker 摘要，载荷表只覆盖本次返回的主时间线消息。 */
export function createChatSessionDiskEntry(
  snapshot: ChatSessionStateSaveSnapshot
): ChatSessionStateDiskEntry {
  const messageIds = new Set(snapshot.timeline.messages.map((message) => message.id))
  return {
    sessionId: snapshot.session.id as string,
    data: JSON.stringify({
      ...snapshot.session,
      messages: snapshot.timeline.messages,
      messagePaging: snapshot.timeline.messagePaging,
      workerThreads: snapshot.workerThreads.map((thread) => ({ ...thread, messages: [] })),
    }),
    payloads: Object.fromEntries(
      Object.entries(snapshot.payloads).filter(([id]) => messageIds.has(id))
    ),
  }
}

/** 完整产品快照用于隔离验证投影和恢复结算；这不是 Main 初读响应。 */
export function restoreChatSessionSnapshot(snapshot: ChatSessionStateSaveSnapshot): ChatSession {
  const stored = JSON.parse(
    JSON.stringify({
      ...snapshot.session,
      messages: snapshot.timeline.messages,
      messagePaging: snapshot.timeline.messagePaging,
      workerThreads: snapshot.workerThreads,
    })
  ) as StoredChatSession
  return restoreSessionFromDisk(stored, snapshot.payloads)
}
