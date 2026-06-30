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
import { startTransition, useCallback, useEffect, useRef, useState } from 'react'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { MESSAGE_LOAD_CHUNK } from '@hooks/chat/state/session/chatSessionState'
import { useLatest } from '@hooks/generic'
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

// member=session：分页 scope key 即 sessionId。
export function createMessagePagingScopeKey(sessionId: string): string {
  return sessionId
}

export function isMessagePagingScopeLoading(
  loadingScopeIds: ReadonlySet<string>,
  sessionId: string
): boolean {
  return loadingScopeIds.has(createMessagePagingScopeKey(sessionId))
}

export function shouldStartMessagePagingRequest(
  inFlightScopeIds: ReadonlySet<string>,
  sessionId: string
): boolean {
  return !inFlightScopeIds.has(createMessagePagingScopeKey(sessionId))
}

export function applyOlderMessagesToSession(
  session: ChatSession,
  input: {
    olderMessages: ChatSession['messages']
    loadedFromIndex: number
    hasMore: boolean
  }
): ChatSession {
  const nextMessages = [...input.olderMessages, ...session.messages]
  return {
    ...session,
    messages: nextMessages,
    messagePaging:
      input.loadedFromIndex === 0 && !input.hasMore
        ? null
        : {
            loadedFromIndex: input.loadedFromIndex,
            totalCount: session.messagePaging?.totalCount ?? nextMessages.length,
          },
  }
}

export function useChatMessagePaging({
  sessionId,
  stateRef,
  updateSession,
}: UseChatMessagePagingOptions): UseChatMessagePagingReturn {
  const [loadingScopeIds, setLoadingScopeIds] = useState<Set<string>>(() => new Set())
  const inFlightScopeIdsRef = useRef<Set<string>>(new Set())
  const sessionGenerationRef = useRef(0)
  const updateSessionLatest = useLatest(updateSession)

  useEffect(() => {
    sessionGenerationRef.current += 1
    inFlightScopeIdsRef.current.clear()
    setLoadingScopeIds(new Set())

    return () => {
      sessionGenerationRef.current += 1
      inFlightScopeIdsRef.current.clear()
    }
  }, [sessionId])

  const loadOlderMessages = useCallback(async (): Promise<void> => {
    const session = stateRef.current.sessions.find((s) => s.id === sessionId)
    if (!session?.messagePaging?.loadedFromIndex) return   // 0 = 已加载全部

    const { loadedFromIndex } = session.messagePaging
    const scopeKey = createMessagePagingScopeKey(sessionId)
    if (!shouldStartMessagePagingRequest(inFlightScopeIdsRef.current, sessionId))
      return

    const generation = sessionGenerationRef.current
    inFlightScopeIdsRef.current.add(scopeKey)
    setLoadingScopeIds((current) => new Set([...current, scopeKey]))

    try {
      const result = await rendererIpc.chat.loadOlderMessages({
        sessionId,
        branchId: session.activeBranchId,
        beforeIndex: loadedFromIndex,
        count: MESSAGE_LOAD_CHUNK,
      })

      if (sessionGenerationRef.current !== generation) return

      if (!result.ok) {
        Log.tag('chat-paging').error('loadOlderMessages failed', { error: result.error })
        return
      }

      const { messages: rawMessages, loadedFromIndex: newFrom, hasMore } = result.data

      // rawMessages 是从磁盘 JSON 解析出来的 ChatMessage[]（动态数组）
      const olderMessages = rawMessages

      startTransition(() => {
        updateSessionLatest.current(sessionId, (prev) =>
          applyOlderMessagesToSession(prev, {
            olderMessages,
            loadedFromIndex: newFrom,
            hasMore,
          })
        )
      })
    } finally {
      // 仅当本次加载仍是该 session 的最新代时才清理；过期代留给新代自行收尾。
      if (sessionGenerationRef.current === generation) {
        inFlightScopeIdsRef.current.delete(scopeKey)
        setLoadingScopeIds((current) => {
          const next = new Set(current)
          next.delete(scopeKey)
          return next
        })
      }
    }
  }, [sessionId, stateRef, updateSessionLatest])

  return {
    isLoading: isMessagePagingScopeLoading(loadingScopeIds, sessionId),
    loadOlderMessages,
  }
}
