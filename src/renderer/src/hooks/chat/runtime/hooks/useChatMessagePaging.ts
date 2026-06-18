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
import { startTransition, useCallback, useEffect, useState } from 'react'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { MESSAGE_LOAD_CHUNK } from '@hooks/chat/state/session/chatSessionState'
import { useLatest, useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

interface UseChatMessagePagingOptions {
  sessionId: string
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export interface UseChatMessagePagingReturn {
  isLoading: boolean
  loadOlderMessages: () => Promise<void>
}

export function useChatMessagePaging({
  sessionId,
  stateRef,
  updateSession,
}: UseChatMessagePagingOptions): UseChatMessagePagingReturn {
  const [isLoading, setIsLoading] = useState(false)
  const mono = useMonotonicAsyncRequest()
  const updateSessionLatest = useLatest(updateSession)

  useEffect(() => {
    mono.abandonInFlightRequests()
    setIsLoading(false)

    return () => {
      mono.abandonInFlightRequests()
    }
  }, [mono.abandonInFlightRequests, sessionId])

  const loadOlderMessages = useCallback(async (): Promise<void> => {
    if (mono.inFlightRef.current) return

    const session = stateRef.current.sessions.find((s) => s.id === sessionId)
    if (!session?.messagePaging?.loadedFromIndex) return   // 0 = 已加载全部

    const { loadedFromIndex } = session.messagePaging

    const generation = mono.start()
    setIsLoading(true)

    try {
      const result = await rendererIpc.chat.loadOlderMessages({
        sessionId,
        branchId: session.activeBranchId,
        beforeIndex: loadedFromIndex,
        count: MESSAGE_LOAD_CHUNK,
      })

      if (!mono.isActive(generation)) return

      if (!result.ok) {
        Log.tag('chat-paging').error('loadOlderMessages failed', { error: result.error })
        return
      }

      const { messages: rawMessages, loadedFromIndex: newFrom, hasMore } = result.data

      // rawMessages 是从磁盘 JSON 解析出来的 ChatMessage[]（动态数组）
      const olderMessages = rawMessages

      startTransition(() => {
        updateSessionLatest.current(sessionId, (prev) => ({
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
      })
    } finally {
      mono.completeIfActive(generation, () => {
        setIsLoading(false)
      })
    }
  }, [mono.completeIfActive, mono.inFlightRef, mono.isActive, mono.start, sessionId, stateRef, updateSessionLatest])

  return { isLoading, loadOlderMessages }
}
