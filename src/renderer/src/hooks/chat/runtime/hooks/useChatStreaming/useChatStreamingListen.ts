import type { ChatStreamConsumer } from '@velaros/core/chat-stream'
import type { ChatStreamDeltaEnvelope, ChatStreamEventEnvelope } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import { useStreamListener } from '@hooks/chat/runtime/hooks/useStreamListener'
import {
  isTerminalStreamEvent,
  shouldDropLateStreamInput,
  shouldRecoverStoppedSessionForStreamEvent,
  shouldRecoverStreamingAfterDisconnect,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import {
  chatStreamingStore,
  clearChatStreamDeferredTerminal,
  getChatStreamConsumer,
  getChatStreamScopeId,
} from '@hooks/chat/runtime/models/chatStreamingStore'

import type { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingListenOptions {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
  applicator: ChatStreamEventApplicator
  pacer: ChatStreamPacerApi
}

/**
 * 暂缓终止事件的兜底超时：若缺口 delta 始终未到（真正丢包，而非通道抖动），
 * 到点也强制收尾，避免流永不结束。正常通道抖动在毫秒级，远小于此。
 */
const DeferredTerminalGraceMs = 1_500

export function useChatStreamingListen({
  registry,
  typing,
  applicator,
  pacer,
}: UseChatStreamingListenOptions): void {
  const {
    getActiveSessionId,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    getPendingStreamState,
    markSessionRecoveredStreaming,
  } = registry

  const { flushPendingTextDelta } = typing

  // 真正处理一个 stream 事件（不含暂缓逻辑）。终止事件的暂缓在 handleStreamEvent 里把关。
  const processStreamEvent = useMemoizedFn((envelope: ChatStreamEventEnvelope): void => {
    const { sourceSessionId, sourceWorkspaceContextId, event, sequence } = envelope
    const streamScopeId = getChatStreamScopeId(sourceSessionId, sourceWorkspaceContextId)
    const consumer = getChatStreamConsumer(streamScopeId)
    const activeSessionId = getActiveSessionId()

    if (sourceSessionId !== activeSessionId) {
      if (!consumer.acceptAppliedSequence(sequence)) return
      consumer.enqueuePendingEvent(sequence ?? 0, event)
      return
    }

    if (shouldDropLateStreamInput(consumer)) {
      consumer.acceptAppliedSequence(sequence)
      return
    }

    if (!isSessionStreaming(streamScopeId)) {
      if (isSessionAwaitingInteraction(streamScopeId)) {
        if (!consumer.acceptAppliedSequence(sequence)) return

        applicator.applyCached(streamScopeId, event)
        return
      }

      if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
        if (!consumer.acceptAppliedSequence(sequence)) return

        applicator.applyCached(streamScopeId, event)
        return
      }

      if (!shouldRecoverStreamingAfterDisconnect(consumer)) {
        consumer.acceptAppliedSequence(sequence)
        return
      }

      markSessionRecoveredStreaming(streamScopeId)
    }

    if (!consumer.acceptAppliedSequence(sequence)) return

    pacer.enqueueLiveEvent(streamScopeId, sequence ?? 0, event)
  })

  // 立即重放暂缓的终止事件（缺口补齐 / grace 超时触发）。不再二次暂缓。
  const forceFlushDeferredTerminal = useMemoizedFn((streamScopeId: string): void => {
    const entry = chatStreamingStore.deferredTerminals.get(streamScopeId)
    if (!entry) return

    clearChatStreamDeferredTerminal(streamScopeId)
    processStreamEvent(entry.envelope)
  })

  const deferActiveTerminal = useMemoizedFn(
    (streamScopeId: string, envelope: ChatStreamEventEnvelope): void => {
      clearChatStreamDeferredTerminal(streamScopeId)
      const timer = chatStreamingStore.timers.after(
        DeferredTerminalGraceMs,
        () => forceFlushDeferredTerminal(streamScopeId),
        { label: 'deferred-stream-terminal' }
      )
      chatStreamingStore.deferredTerminals.set(streamScopeId, { envelope, timer })
    }
  )

  // 尾部 delta 把序号缺口补齐后，立刻重放暂缓的终止事件。
  const flushDeferredTerminalIfReady = useMemoizedFn(
    (streamScopeId: string, consumer: ChatStreamConsumer): void => {
      const entry = chatStreamingStore.deferredTerminals.get(streamScopeId)
      if (!entry) return
      if (consumer.hasSequenceGapBefore(entry.envelope.sequence)) return

      forceFlushDeferredTerminal(streamScopeId)
    }
  )

  const handleStreamDelta = useMemoizedFn((envelope: ChatStreamDeltaEnvelope): void => {
    const { sourceSessionId, sourceWorkspaceContextId, text, sequence } = envelope
    const streamScopeId = getChatStreamScopeId(sourceSessionId, sourceWorkspaceContextId)
    const consumer = getChatStreamConsumer(streamScopeId)
    const activeSessionId = getActiveSessionId()

    if (sourceSessionId !== activeSessionId) {
      if (!consumer.acceptAppliedSequence(sequence)) return
      consumer.enqueuePendingDelta(sequence ?? 0, text)
      return
    }

    if (shouldDropLateStreamInput(consumer)) {
      consumer.acceptAppliedSequence(sequence)
      return
    }

    if (!isSessionStreaming(streamScopeId)) {
      if (isSessionAwaitingInteraction(streamScopeId)) {
        if (!consumer.acceptAppliedSequence(sequence)) return

        getPendingStreamState(streamScopeId).pendingTextDelta += text
        flushPendingTextDelta(streamScopeId, true)
        return
      }

      if (!shouldRecoverStreamingAfterDisconnect(consumer)) {
        consumer.acceptAppliedSequence(sequence)
        return
      }

      markSessionRecoveredStreaming(streamScopeId)
    }

    if (!consumer.acceptAppliedSequence(sequence)) return

    pacer.enqueueText(streamScopeId, sequence ?? 0, text)
    // 尾部 delta 到达后，若它正是暂缓终止事件在等的缺口，立刻补齐并收尾。
    flushDeferredTerminalIfReady(streamScopeId, consumer)
  })

  const handleStreamEvent = useMemoizedFn((envelope: ChatStreamEventEnvelope): void => {
    const { sourceSessionId, event, sequence } = envelope
    const streamScopeId = getChatStreamScopeId(sourceSessionId, envelope.sourceWorkspaceContextId)
    const consumer = getChatStreamConsumer(streamScopeId)

    // 终止事件（end/done）抢先于尾部 delta 到达时（两条 IPC 通道抖动），暂缓收尾，
    // 等缺口 delta 补齐或 grace 超时再重放；否则尾部 delta 会被当作非 streaming 迟到输入丢弃。
    if (
      sourceSessionId === getActiveSessionId() &&
      isTerminalStreamEvent(event) &&
      !consumer.wasUserAborted &&
      consumer.hasSequenceGapBefore(sequence)
    ) {
      deferActiveTerminal(streamScopeId, envelope)
      return
    }

    processStreamEvent(envelope)
  })

  useStreamListener({
    onDelta: handleStreamDelta,
    onEvent: handleStreamEvent,
  })
}
