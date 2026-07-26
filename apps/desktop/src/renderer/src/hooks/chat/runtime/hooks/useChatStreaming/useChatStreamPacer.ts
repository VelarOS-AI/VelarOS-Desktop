import { useEffect, useMemo } from 'react'
import { ChatStreamPacer } from '@velaros-ai/conversation-ui'
import type { ChatStreamEvent as ConversationChatStreamEvent } from '@velaros-ai/conversation-ui/contracts'
import type { ChatStreamEvent } from '@velaros-ai/core/types'

import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import { getReasoningAppendText } from '@hooks/chat/state/stream/chatStreamTextState'
import { projectChatStreamEventForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import type { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamPacerOptions {
  applicator: ChatStreamEventApplicator
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
}

export interface ChatStreamPacerApi {
  clearSession: (sessionId: string) => void
  flushImmediate: (sessionId: string) => void
  enqueueText: (sessionId: string, sequence: number, text: string) => void
  enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) => void
  /** 直写事件：排空积压后以 cached 应用（awaiting / 已停会话用）。 */
  applyCachedInOrder: (sessionId: string, event: ChatStreamEvent) => void
  /** 直写正文：排空积压后追加并释放 pending 文本（awaiting 用）。 */
  appendTextInOrder: (sessionId: string, text: string) => void
}

export function useChatStreamPacer({
  applicator,
  registry,
  typing,
}: UseChatStreamPacerOptions): ChatStreamPacerApi {
  const pacer = useMemo(
    () => {
      const sourceEvents = new WeakMap<object, ChatStreamEvent>()
      const projectEvent = (event: ChatStreamEvent): ConversationChatStreamEvent => {
        const projected = projectChatStreamEventForConversationUi(event)
        sourceEvents.set(projected, event)
        return projected
      }
      const restoreEvent = (event: ConversationChatStreamEvent): ChatStreamEvent => {
        const source = sourceEvents.get(event)
        if (source) return source
        if (event.type === 'reasoning') return event
        throw new TypeError(`Conversation stream event lost its Desktop source: ${event.type}`)
      }
      const conversationPacer = new ChatStreamPacer<ConversationChatStreamEvent>({
        timers: chatStreamingStore.timers,
        applyTextChunk: typing.applyTextChunk,
        applyDeferredLiveEvent: (sessionId, event) =>
          applicator.applyDeferredLive(sessionId, restoreEvent(event)),
        applyImmediateLiveEvent: (sessionId, event) =>
          applicator.applyLive(sessionId, restoreEvent(event)),
        applyCachedEvent: (sessionId, event) =>
          applicator.applyCached(sessionId, restoreEvent(event)),
        appendImmediateText: typing.appendPendingText,
        isSessionStreaming: registry.isSessionStreaming,
        getReasoningAppendText,
      })

      return {
        clearSession: conversationPacer.clearSession.bind(conversationPacer),
        flushImmediate: conversationPacer.flushImmediate.bind(conversationPacer),
        enqueueText: conversationPacer.enqueueText.bind(conversationPacer),
        enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) =>
          conversationPacer.enqueueLiveEvent(sessionId, sequence, projectEvent(event)),
        applyCachedInOrder: (sessionId: string, event: ChatStreamEvent) =>
          conversationPacer.applyCachedInOrder(sessionId, projectEvent(event)),
        appendTextInOrder: conversationPacer.appendTextInOrder.bind(conversationPacer),
      } satisfies ChatStreamPacerApi
    },
    [applicator, registry.isSessionStreaming, typing.applyTextChunk, typing.appendPendingText]
  )

  // 挂载 / 热重载恢复：提交 await/replay 残留的 pending 文本，或为已收尾的 done/end 收口。
  useEffect(() => {
    for (const [sessionId, pending] of chatStreamingStore.streamSessions) {
      const hasPendingText = !!(pending.pendingTextDelta || pending.pendingMarkdownBlock)
      if (hasPendingText) {
        typing.flushPendingTextDelta(sessionId, true)
      } else if (pending.pendingDonePayload || pending.pendingStreamEnd) {
        typing.finalizePendingStop(sessionId)
      }
    }
  }, [typing.finalizePendingStop, typing.flushPendingTextDelta])

  return pacer
}
