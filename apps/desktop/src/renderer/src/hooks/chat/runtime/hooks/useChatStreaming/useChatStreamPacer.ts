import { useEffect, useMemo } from 'react'
import { ChatStreamPacer } from '@velaros-ai/conversation-ui'
import type { ChatStreamEvent } from '@velaros-ai/core/types'

import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import { getReasoningAppendText } from '@hooks/chat/state/stream/chatStreamTextState'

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
    () =>
      new ChatStreamPacer({
        timers: chatStreamingStore.timers,
        applyTextChunk: typing.applyTextChunk,
        applyDeferredLiveEvent: applicator.applyDeferredLive.bind(applicator),
        applyImmediateLiveEvent: applicator.applyLive.bind(applicator),
        applyCachedEvent: applicator.applyCached.bind(applicator),
        appendImmediateText: typing.appendPendingText,
        isSessionStreaming: registry.isSessionStreaming,
        getReasoningAppendText,
      }),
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
