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
import { startTransition, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { restoreDesktopConversationMessageGroups } from '@shared/conversation/DesktopChatPersistenceAdapter'
import { getChatState, updateChatSession } from '@/hooks/chat/runtime/models/chatStore'
import { MESSAGE_LOAD_CHUNK } from '@/hooks/chat/state/session/chatSessionPersistence'
import { rendererIpc } from '@/ipc'

import { applyOlderMessagesToSession } from './chatMessagePaging.pure'

interface UseChatMessagePagingOptions {
  sessionId: string
}

interface UseChatMessagePagingReturn {
  isLoading: boolean
  loadOlderMessages: () => Promise<void>
}

interface MessagePagingScope {
  sessionId: string
}

interface MessagePagingRequest {
  scope: MessagePagingScope
  branchId: string
  beforeIndex: number
}

const log = Log.tag('chat-paging')

export function useChatMessagePaging({
  sessionId,
}: UseChatMessagePagingOptions): UseChatMessagePagingReturn {
  const inFlight = useRef<Nullable<MessagePagingRequest>>(null)
  const scope = useMemo<MessagePagingScope>(() => ({ sessionId }), [sessionId])
  const currentScope = useRef<Nullable<MessagePagingScope>>(null)
  // ref 同步封闭重入；state 只把同一个请求的加载事实投影给 React。
  const [loadingRequest, setLoadingRequest] = useState<Nullable<MessagePagingRequest>>(null)

  useLayoutEffect(() => {
    currentScope.current = scope
    return () => {
      if (currentScope.current === scope) currentScope.current = null
      const request = inFlight.current
      if (request?.scope === scope) {
        inFlight.current = null
        setLoadingRequest((current) => (current === request ? null : current))
      }
    }
  }, [scope])

  const loadOlderMessages = useCallback(async (): Promise<void> => {
    if (currentScope.current !== scope || inFlight.current) return
    const session = getChatState().sessions.find((s) => s.id === scope.sessionId)
    if (!session?.messagePaging?.loadedFromIndex) return // 0 = 已加载全部

    const { loadedFromIndex } = session.messagePaging
    const request: MessagePagingRequest = {
      scope,
      branchId: session.activeBranchId,
      beforeIndex: loadedFromIndex,
    }
    inFlight.current = request
    setLoadingRequest(request)

    try {
      const result = await rendererIpc.chat.loadOlderMessages({
        sessionId: scope.sessionId,
        branchId: request.branchId,
        beforeIndex: request.beforeIndex,
        count: MESSAGE_LOAD_CHUNK,
      })

      if (inFlight.current !== request || currentScope.current !== scope) return

      const {
        messages: rawMessages,
        loadedFromIndex: newFrom,
        hasMore,
        payloads,
      } = Result.unwrap(result)

      // rawMessages 是从磁盘 JSON 解析出来的 ChatMessage[]（动态数组）
      const [olderMessages] = restoreDesktopConversationMessageGroups([rawMessages], payloads)

      startTransition(() => {
        updateChatSession(scope.sessionId, (prev) =>
          applyOlderMessagesToSession(prev, {
            branchId: request.branchId,
            beforeIndex: request.beforeIndex,
            olderMessages,
            loadedFromIndex: newFrom,
            hasMore,
          })
        )
      })
    } catch (error) {
      log.caught('Failed to load older messages', error, { sessionId: scope.sessionId })
    } finally {
      if (inFlight.current === request) {
        inFlight.current = null
        setLoadingRequest((current) => (current === request ? null : current))
      }
    }
  }, [scope])

  return {
    isLoading: loadingRequest?.scope === scope,
    loadOlderMessages,
  }
}
