import { useEffect, useMemo } from 'react'
import type { ChatStreamEvent } from '@velaros-ai/agent/protocol'
import { ChatStreamPacer } from '@velaros-ai/ui/conversation'
import type { ChatStreamEvent as ConversationChatStreamEvent } from '@velaros-ai/ui/conversation/contracts'

import {
  chatStreamingStore,
  getChatStreamProjectionCheckpoint,
  publishChatStreamProjectionCheckpoint,
} from '@hooks/chat/runtime/models/chatStreamingStore'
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
  applyCachedInOrder: (sessionId: string, event: ChatStreamEvent, sequence?: number) => void
  /** 直写正文：排空积压后追加并释放 pending 文本（awaiting 用）。 */
  appendTextInOrder: (sessionId: string, text: string, sequence?: number) => void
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
export function createDesktopChatStreamPacer(
  { applicator, registry, typing }: UseChatStreamPacerOptions,
  ports: {
    checkpointFor?: typeof getChatStreamProjectionCheckpoint
    publishCheckpoint?: typeof publishChatStreamProjectionCheckpoint
    timers?: ConstructorParameters<typeof ChatStreamPacer>[0]['timers']
  } = {}
): ChatStreamPacerApi {
  const checkpointFor = ports.checkpointFor ?? getChatStreamProjectionCheckpoint
  const publishCheckpoint = ports.publishCheckpoint ?? publishChatStreamProjectionCheckpoint

  const sourceEvents = new WeakMap<object, ChatStreamEvent>()
  const sourceSequences = new WeakMap<object, number>()
  const pendingTerminals = new Map<string, ConversationChatStreamEvent[]>()
  let registeringReasoning: { sessionId: string; sequence: number; id: string } | null = null
  const applyProjectedEvent = (
    sessionId: string,
    event: ConversationChatStreamEvent,
    apply: (sessionId: string, event: ChatStreamEvent) => void
  ): void => {
    const source = restoreEvent(event)
    apply(sessionId, source)
    const terminals = pendingTerminals.get(sessionId)
    if (terminals) {
      const remaining = terminals.filter((entry) => entry !== event)
      if (remaining.length) pendingTerminals.set(sessionId, remaining)
      else pendingTerminals.delete(sessionId)
    }
    const checkpoint = checkpointFor(sessionId)
    const sequence = sourceSequences.get(event)
    if (sequence) checkpoint.complete(sequence)
    else if (event.type === 'reasoning')
      checkpoint.consumeText(`reasoning:${event.payload.id}`, event.payload.text.length)
    publishCheckpoint(sessionId)
  }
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
    timers: ports.timers ?? chatStreamingStore.timers,
    applyTextChunk: typing.applyTextChunk,
    applyDeferredLiveEvent: (sessionId, event) =>
      applyProjectedEvent(sessionId, event, applicator.applyDeferredLive.bind(applicator)),
    applyImmediateLiveEvent: (sessionId, event) =>
      applyProjectedEvent(sessionId, event, applicator.applyLive.bind(applicator)),
    applyCachedEvent: (sessionId, event) =>
      applyProjectedEvent(sessionId, event, applicator.applyCached.bind(applicator)),
    appendImmediateText: typing.appendPendingText,
    isSessionStreaming: registry.isSessionStreaming,
    getReasoningAppendText: (previous, incoming) => {
      const text = getReasoningAppendText(previous, incoming)
      if (registeringReasoning) {
        const { sessionId, sequence, id } = registeringReasoning
        checkpointFor(sessionId).registerText(
          `reasoning:${id}`,
          sequence,
          incoming,
          incoming.length - text.length
        )
      }
      return text
    },
  })

  const flushImmediate = (sessionId: string): void => {
    conversationPacer.flushImmediate(sessionId)
    // 包侧 flushImmediate 排空正文块；已接收的 done/end 仍须在新 turn 前实际投影。
    for (const event of [...(pendingTerminals.get(sessionId) ?? [])]) {
      applyProjectedEvent(sessionId, event, applicator.applyCached.bind(applicator))
    }
  }

  return {
    clearSession: (sessionId: string) => {
      conversationPacer.clearSession(sessionId)
      pendingTerminals.delete(sessionId)
      checkpointFor(sessionId).discardPendingFragments()
    },
    flushImmediate,
    enqueueText: (sessionId: string, sequence: number, text: string) => {
      checkpointFor(sessionId).registerText('text', sequence, text)
      conversationPacer.enqueueText(sessionId, sequence, text)
    },
    enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) => {
      const projected = projectEvent(event)
      sourceSequences.set(projected, sequence)
      if (event.type === 'end' || (event.type === 'state' && event.payload.kind === 'done')) {
        pendingTerminals.set(sessionId, [...(pendingTerminals.get(sessionId) ?? []), projected])
      }
      registeringReasoning =
        event.type === 'reasoning' ? { sessionId, sequence, id: event.payload.id } : null
      try {
        conversationPacer.enqueueLiveEvent(sessionId, sequence, projected)
      } finally {
        registeringReasoning = null
      }
    },
    applyCachedInOrder: (sessionId: string, event: ChatStreamEvent, sequence = 0) => {
      flushImmediate(sessionId)
      const projected = projectEvent(event)
      sourceSequences.set(projected, sequence)
      conversationPacer.applyCachedInOrder(sessionId, projected)
    },
    appendTextInOrder: (sessionId: string, text: string, sequence = 0) => {
      flushImmediate(sessionId)
      checkpointFor(sessionId).registerText('text', sequence, text)
      conversationPacer.appendTextInOrder(sessionId, text)
    },
  } satisfies ChatStreamPacerApi
}

export function useChatStreamPacer({
  applicator,
  registry,
  typing,
}: UseChatStreamPacerOptions): ChatStreamPacerApi {
  const pacer = useMemo(
    () => createDesktopChatStreamPacer({ applicator, registry, typing }),
    [applicator, registry.isSessionStreaming, typing.applyTextChunk, typing.appendPendingText]
  )

  // 挂载 / 热重载恢复：提交 await/replay 残留的 pending 文本，或为已收尾的 done/end 收口。
  // （流式状态跨 HMR 保留在模块级 store，组件重挂时缓冲可能停在半路，没有这一步就永不落地。）
  const { finalizePendingStop, flushPendingTextDelta } = typing
  useEffect(() => {
    for (const [sessionId, pending] of chatStreamingStore.streamSessions) {
      const hasPendingText = !!(pending.pendingTextDelta || pending.pendingMarkdownBlock)
      if (hasPendingText) {
        flushPendingTextDelta(sessionId)
      } else if (pending.pendingDonePayload || pending.pendingStreamEnd) {
        finalizePendingStop(sessionId)
      }
    }
  }, [finalizePendingStop, flushPendingTextDelta])

  return pacer
}
