/**
 * useChatMessagePaging — 向上翻页加载旧消息
 *
 * 当 session 的 messagePaging 不为 null 时，说明磁盘上还有更早的消息。
 * 本 hook 提供：
 *   - loadOlderMessages()：加载上一批并 prepend 到 session.messages
 *   - isLoading：加载进行中
 *
 * 调用方在滚动容器顶部挂一个 IntersectionObserver 哨兵，
 * 触发 loadOlderMessages()；本 hook 负责数据层逻辑。
 */
import { useCallback, useRef, useState } from 'react'
import type { ChatMessage } from '@shared/types'
import { MESSAGE_LOAD_CHUNK } from '@/hooks/chat/state/session/chatSessionState'
import type { ChatSession, ChatState } from '@/hooks/chat/runtime/models/chatTypes'

interface UseChatMessagePagingOptions {
  sessionId: string
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

interface UseChatMessagePagingReturn {
  isLoading: boolean
  loadOlderMessages: () => Promise<void>
}

export function useChatMessagePaging({
  sessionId,
  stateRef,
  updateSession,
}: UseChatMessagePagingOptions): UseChatMessagePagingReturn {
  const [isLoading, setIsLoading] = useState(false)
  const loadingRef = useRef(false)

  const loadOlderMessages = useCallback(async (): Promise<void> => {
    if (loadingRef.current) return

    const session = stateRef.current.sessions.find((s) => s.id === sessionId)
    if (!session?.messagePaging?.loadedFromIndex) return   // 0 = 已加载全部

    const { loadedFromIndex } = session.messagePaging

    loadingRef.current = true
    setIsLoading(true)

    try {
      const result = await window.api.loadOlderMessages({
        sessionId,
        beforeIndex: loadedFromIndex,
        count: MESSAGE_LOAD_CHUNK,
      })

      if (!result.ok) {
        Log.tag('chat-paging').error('loadOlderMessages failed', { error: result.error })
        return
      }

      const { messages: rawMessages, loadedFromIndex: newFrom, hasMore } = result.data

      // rawMessages 是从磁盘 JSON 解析出来的 ChatMessage[]（unknown[]）
      const olderMessages = rawMessages as ChatMessage[]

      updateSession(sessionId, (prev) => ({
        ...prev,
        messages: [...olderMessages, ...prev.messages],
        messagePaging:
          newFrom === 0 && !hasMore
            ? null   // 全部加载完毕，清除分页状态
            : {
                loadedFromIndex: newFrom,
                totalCount: prev.messagePaging?.totalCount ?? prev.messages.length + olderMessages.length,
              },
      }))
    } finally {
      loadingRef.current = false
      setIsLoading(false)
    }
  }, [sessionId, stateRef, updateSession])

  return { isLoading, loadOlderMessages }
}
