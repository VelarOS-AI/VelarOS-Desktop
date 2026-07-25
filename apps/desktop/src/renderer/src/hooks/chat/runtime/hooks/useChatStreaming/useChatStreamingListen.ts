import type { ChatStreamConsumer } from '@velaros-ai/core/chat-stream'
import type {
  ChatPromptFeatureId,
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
} from '@velaros-ai/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import { useStreamListener } from '@hooks/chat/runtime/hooks/useStreamListener'
import {
  isTerminalStreamEvent,
  readDisabledPromptFeatures,
  readEnabledPromptFeatures,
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

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingListenOptions {
  registry: ChatStreamingSessionRegistry
  pacer: ChatStreamPacerApi
  /** 回放某会话积压的流日志（drain pending → 应用 → 提交 + 收尾）。终止后台会话时用。 */
  replayPendingLog: (sessionId: string) => void
  /** 宿主开启 prompt features（tool-result 副作用，到达即应用，不随帧队列节流）。 */
  onPromptFeaturesEnabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
  /** 宿主关停 prompt features（同上；如方案批准自动退出方案模式）。 */
  onPromptFeaturesDisabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
}

/**
 * 暂缓终止事件的兜底超时：若缺口 delta 始终未到（真正丢包，而非通道抖动），
 * 到点也强制收尾，避免流永不结束。正常通道抖动在毫秒级，远小于此。
 */
const DeferredTerminalGraceMs = 1_500

export function useChatStreamingListen({
  registry,
  pacer,
  replayPendingLog,
  onPromptFeaturesEnabled,
  onPromptFeaturesDisabled,
}: UseChatStreamingListenOptions): void {
  const {
    isSessionActiveInAnySurface,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    markSessionRecoveredStreaming,
  } = registry

  // listen 只负责「按会话状态分类」，一律把执行交给起搏器：streaming 走帧队列（enqueue*），
  // awaiting / 已停会话走按序直写（*InOrder）。起搏器是唯一的顺序 + 写入权威。

  // prompt-feature 副作用（如方案批准 → 自动退出方案模式）到达即应用，不随帧队列节流：
  // 帧队列按阅读速度放帧，main 侧 run 已结束时 renderer 可能还在放前面的帧——紧随其后的
  // hook send 会读到未剥除的会话模式并复活它。副作用幂等，提早应用无害；帧内的第二次
  // 应用（ChatStreamEventApplicator，兼顾快照恢复路径）是无害重放。
  const applyPromptFeatureSideEffectsEagerly = (envelope: ChatStreamEventEnvelope): void => {
    const { sourceSessionId, event } = envelope
    if (event.type !== 'tool-result') return
    onPromptFeaturesEnabled?.(readEnabledPromptFeatures(event.payload.result), sourceSessionId)
    onPromptFeaturesDisabled?.(readDisabledPromptFeatures(event.payload.result), sourceSessionId)
  }

  // 真正处理一个 stream 事件（不含暂缓逻辑）。终止事件的暂缓在 handleStreamEvent 里把关。
  const processStreamEvent = useMemoizedFn((envelope: ChatStreamEventEnvelope): void => {
    const { sourceSessionId, event, sequence } = envelope
    const streamScopeId = getChatStreamScopeId(sourceSessionId)
    const consumer = getChatStreamConsumer(streamScopeId)
    applyPromptFeatureSideEffectsEagerly(envelope)

    if (!isSessionActiveInAnySurface(sourceSessionId)) {
      if (!consumer.acceptAppliedSequence(sequence)) return
      consumer.enqueuePendingEvent(sequence ?? 0, event)
      // 后台会话（当前没有任何 surface 在看）跑完时，仍须把最终回答提交进会话并落盘：
      // 否则积压的流日志只会在下次切到该会话时才回放，headless / 并发会话的答案会永久丢失
      // （只临时驻留在主进程 2 分钟 TTL 的快照里）。终止事件到达即 drain + 回放，就地收尾。
      if (isTerminalStreamEvent(event)) replayPendingLog(sourceSessionId)
      return
    }

    if (shouldDropLateStreamInput(consumer)) {
      consumer.acceptAppliedSequence(sequence)
      return
    }

    if (!isSessionStreaming(streamScopeId)) {
      if (isSessionAwaitingInteraction(streamScopeId)) {
        if (!consumer.acceptAppliedSequence(sequence)) return

        pacer.applyCachedInOrder(streamScopeId, event)
        return
      }

      if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
        if (!consumer.acceptAppliedSequence(sequence)) return

        pacer.applyCachedInOrder(streamScopeId, event)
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
    const { sourceSessionId, text, sequence } = envelope
    const streamScopeId = getChatStreamScopeId(sourceSessionId)
    const consumer = getChatStreamConsumer(streamScopeId)

    if (!isSessionActiveInAnySurface(sourceSessionId)) {
      if (!consumer.acceptAppliedSequence(sequence)) return
      consumer.enqueuePendingDelta(sequence ?? 0, text)
      // 后台会话的尾部 delta 若补齐了此前提前到达、被暂缓的终止事件缺口，立即收尾落盘。
      flushDeferredTerminalIfReady(streamScopeId, consumer)
      return
    }

    if (shouldDropLateStreamInput(consumer)) {
      consumer.acceptAppliedSequence(sequence)
      return
    }

    if (!isSessionStreaming(streamScopeId)) {
      if (isSessionAwaitingInteraction(streamScopeId)) {
        if (!consumer.acceptAppliedSequence(sequence)) return

        pacer.appendTextInOrder(streamScopeId, text)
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
    const streamScopeId = getChatStreamScopeId(sourceSessionId)
    const consumer = getChatStreamConsumer(streamScopeId)

    // 终止事件（end/done）抢先于尾部 delta 到达时（两条 IPC 通道抖动），暂缓收尾，
    // 等缺口 delta 补齐或 grace 超时再重放；否则尾部 delta 会被当作非 streaming 迟到输入丢弃。
    // 前台/后台会话一视同仁：后台会话同样要在缺口补齐后才 drain 回放，避免截断最终回答。
    if (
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
