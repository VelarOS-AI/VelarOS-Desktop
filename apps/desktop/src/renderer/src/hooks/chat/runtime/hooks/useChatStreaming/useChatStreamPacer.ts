import { useEffect, useMemo } from 'react'
import type { ChatStreamEvent } from '@velaros-ai/agent/protocol'
import { ChatStreamPacer } from '@velaros-ai/ui/conversation'
import type { ChatStreamEvent as ConversationChatStreamEvent } from '@velaros-ai/ui/conversation/contracts'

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

/**
 * 域：把包侧 `ChatStreamPacer`（屏显节奏的**唯一权威**）接到 desktop 的事件应用器上。
 *
 * ## 铁律：这一层之外不许有第二个揭示层
 * 逐字揭示只有起搏器一个时钟（`docs/frontend/chat-stream-serial-rendering.md`）。组件里再加
 * 影子 `visibleText` / 打字机，两层节奏追不上就会出现「思考和正文并行打字」（跨服务商复现，
 * 根因全在 renderer）。手感只调 `DefaultStreamPaceTuning`，不在这里加节流。
 *
 * ## 投影往返用 WeakMap 而不是重新构造（非显然的妥协）
 * 起搏器泛型参数是**会话 UI 契约**的事件类型，而应用器要的是 desktop 全型事件。投影是有损的
 * （窄化枚举、丢宿主字段），逆投影无法凭空补回，所以入队时用 WeakMap 记住「投影件 → 源事件」，
 * 出队时取回源事件应用。取不回就抛错而不是降级：静默用投影件应用会让宿主专属字段悄悄消失，
 * 这类丢失在真机上只表现为「某些卡片偶尔缺内容」，极难定位。
 * （`reasoning` 是唯一免登记项：两侧形状逐字相同，且它在快照恢复路径上会绕过入队直接出现。）
 */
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
  // （流式状态跨 HMR 保留在模块级 store，组件重挂时缓冲可能停在半路，没有这一步就永不落地。）
  useEffect(() => {
    for (const [sessionId, pending] of chatStreamingStore.streamSessions) {
      const hasPendingText = !!(pending.pendingTextDelta || pending.pendingMarkdownBlock)
      if (hasPendingText) {
        typing.flushPendingTextDelta(sessionId)
      } else if (pending.pendingDonePayload || pending.pendingStreamEnd) {
        typing.finalizePendingStop(sessionId)
      }
    }
  }, [typing.finalizePendingStop, typing.flushPendingTextDelta])

  return pacer
}
