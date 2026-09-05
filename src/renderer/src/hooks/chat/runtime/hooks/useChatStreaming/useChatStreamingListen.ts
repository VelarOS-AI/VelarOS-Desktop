import type { ChatStreamConsumer } from '@velaros-ai/agent/chat-stream'
import type {
  ChatPromptFeatureId,
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotItem,
} from '@velaros-ai/agent/protocol'

import { useMemoizedFn } from '@hooks/ahooks'
import { useStreamListener } from '@hooks/chat/runtime/hooks/useStreamListener'
import {
  isTerminalStreamEvent,
  readEnabledPromptFeatures,
  shouldDropLateStreamInput,
  shouldRecoverStoppedSessionForStreamEvent,
  shouldRecoverStreamingAfterDisconnect,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import {
  chatStreamingStore,
  clearChatStreamDeferredTerminal,
  getChatStreamConsumer,
  getChatStreamIngressOrder,
  getChatStreamProjectionCheckpoint,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import { rendererIpc } from '@/ipc'
import { Log } from '@velaros-ai/core'
import { useMemo } from 'react'
import { chatStore } from '../../models/chatStore'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingListenOptions {
  registry: ChatStreamingSessionRegistry
  pacer: ChatStreamPacerApi
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
  /** 回放某会话积压的流日志（drain pending → 应用 → 提交 + 收尾）。终止后台会话时用。 */
  replayPendingLog: (sessionId: string) => void
  /** 宿主开启 prompt features（tool-result 副作用，到达即应用，不随帧队列节流）。 */
  onPromptFeaturesEnabled?: (features: ChatPromptFeatureId[], sessionId: string) => void
}

/**
 * 暂缓终止事件的兜底超时：若缺口 delta 始终未到（真正丢包，而非通道抖动），
 * 到点也强制收尾，避免流永不结束。正常通道抖动在毫秒级，远小于此。
 */
const DeferredTerminalGraceMs = 1_500

/**
 * 域：IPC 流事件的**入口分流器**——「这条事件属于哪种会话状态、该交给谁」的唯一判定点。
 * 它不改会话状态（那是应用器的事），也不排节奏（那是起搏器的事）。
 *
 * ## 四种去向（分类判据，不是流程）
 *  1. **没有任何 surface 在看的会话** → 只入 consumer 的积压日志；直到终止事件到达才
 *     `replayPendingLog` 就地 drain + 收尾落盘。**这是并发会话的答案不丢的唯一保证**：
 *     不在此收尾，答案只会在用户下次切回该会话时才回放，headless / 后台 run 永久丢失
 *     主进程恢复日志会一直保留未确认部分，后台收尾让权威会话快照及时落盘并确认回收。
 *  2. **等待用户交互的会话** → 按序直写（`*InOrder`）。此时没有流式节奏可言，直写才能让
 *     确认卡与其后的内容保持顺序。
 *  3. **已停但可恢复的会话**（断连后重新有事件）→ 先 `markSessionRecoveredStreaming` 把
 *     UI 拉回流式，再走直播路径；不可恢复则只吃掉序号不落状态。
 *  4. **前台活跃流** → 交起搏器帧队列。**起搏器是唯一的顺序与写入权威**（揭示层唯一权威，
 *     见 docs/frontend/chat-stream-serial-rendering.md）——这一层禁止自行写会话。
 *
 * ## 两个必须理解的时序设计
 *  - **终止事件暂缓（deferred terminal）**：`delta` 与 `event` 是两条 IPC 通道，终止事件可能
 *    先于尾部 delta 到达。此时若直接收尾，随后的尾部 delta 会被判为「非流式的迟到输入」丢弃，
 *    用户看到的最后一句被截断。因此有序号缺口时先把终止事件挂起，等缺口补齐或 grace 超时再放。
 *    前台/后台一视同仁——后台同样要等缺口补齐才 drain，否则回放出的答案本身就是截断的。
 *    **用户主动中止不暂缓**：那种情况下缺口是预期的（尾包不会再来），暂缓只会平添 1.5s 卡顿。
 *  - **prompt-feature 副作用到达即应用，不进帧队列**：帧队列按阅读速度放帧，main 侧 run 结束时
 *    renderer 可能还在放前面的帧；紧随其后的 hook send 会读到尚未更新的会话模式。
 *    副作用幂等，提早应用无害；帧内的第二次应用是无害重放。
 */
export function useChatStreamingListen({
  registry,
  pacer,
  applyStreamSnapshot,
  replayPendingLog,
  onPromptFeaturesEnabled,
}: UseChatStreamingListenOptions): void {
  const {
    isSessionActive,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    markSessionRecoveredStreaming,
  } = registry

  // 见文件头「prompt-feature 副作用到达即应用」。
  const applyPromptFeatureSideEffectsEagerly = (envelope: ChatStreamEventEnvelope): void => {
    const { sourceSessionId, event } = envelope
    if (event.type !== 'tool-result') return
    onPromptFeaturesEnabled?.(readEnabledPromptFeatures(event.payload.result), sourceSessionId)
  }

  // 真正处理一个 stream 事件（不含暂缓逻辑）。终止事件的暂缓在 handleStreamEvent 里把关。
  const processStreamEvent = useMemoizedFn((envelope: ChatStreamEventEnvelope): void => {
    const { sourceSessionId, event, sequence } = envelope
    const streamScopeId = sourceSessionId
    const consumer = getChatStreamConsumer(streamScopeId)
    applyPromptFeatureSideEffectsEagerly(envelope)

    if (!isSessionActive(sourceSessionId)) {
      if (!consumer.acceptAppliedSequence(sequence)) return
      consumer.enqueuePendingEvent(sequence ?? 0, event)
      // 后台会话就地收尾（见文件头去向 1）——不在这里 drain，答案就永远等不到落盘。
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

        pacer.applyCachedInOrder(streamScopeId, event, sequence)
        return
      }

      if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
        if (!consumer.acceptAppliedSequence(sequence)) return

        pacer.applyCachedInOrder(streamScopeId, event, sequence)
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

  const processOrderedDelta = useMemoizedFn((envelope: ChatStreamDeltaEnvelope): void => {
    const { sourceSessionId, text, sequence } = envelope
    const streamScopeId = sourceSessionId
    const consumer = getChatStreamConsumer(streamScopeId)

    if (!isSessionActive(sourceSessionId)) {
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

        pacer.appendTextInOrder(streamScopeId, text, sequence)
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

  const processOrderedEvent = useMemoizedFn((envelope: ChatStreamEventEnvelope): void => {
    const { sourceSessionId, event, sequence } = envelope
    const streamScopeId = sourceSessionId
    const consumer = getChatStreamConsumer(streamScopeId)

    // 终止事件暂缓（见文件头「时序设计」第一条）；用户已中止时不暂缓——缺口是预期的。
    if (
      isTerminalStreamEvent(event) &&
      !consumer.wasUserAborted &&
      typeof sequence === 'number' &&
      getChatStreamIngressOrder(streamScopeId).latestContiguousSequence < sequence - 1
    ) {
      deferActiveTerminal(streamScopeId, envelope)
      return
    }

    processStreamEvent(envelope)
  })

  const dispatchOrderedItems = useMemoizedFn(
    (sessionId: string, items: ChatStreamSnapshotItem[]): void => {
      for (const item of items) {
        if (item.kind === 'delta')
          processOrderedDelta({
            sourceSessionId: sessionId,
            text: item.text,
            sequence: item.sequence,
          })
        else
          processOrderedEvent({
            sourceSessionId: sessionId,
            event: item.event,
            sequence: item.sequence,
          })
      }
    }
  )
  const recoveringGaps = useMemo(() => new Set<string>(), [])
  const acceptIncomingItem = useMemoizedFn(
    (sessionId: string, item: ChatStreamSnapshotItem): void => {
      const order = getChatStreamIngressOrder(sessionId)
      if (getChatStreamProjectionCheckpoint(sessionId).offsetOf(item.sequence) > 0) {
        applyStreamSnapshot({
          sourceSessionId: sessionId,
          latestSequence: item.sequence,
          isStreaming: item.kind === 'delta' || !isTerminalStreamEvent(item.event),
          items: [item],
        })
      } else dispatchOrderedItems(sessionId, order.ingest(item))
      if (item.sequence <= order.latestContiguousSequence || recoveringGaps.has(sessionId)) return
      recoveringGaps.add(sessionId)
      void rendererIpc.chat
        .getChatStreamSnapshots({
          cursors: [{ sessionId, afterSequence: order.latestContiguousSequence }],
        })
        .then((snapshots) => {
          for (const snapshot of snapshots) applyStreamSnapshot(snapshot)
        })
        .catch((error) =>
          Log.tag('chat-stream-recovery').error('聊天流缺口恢复失败', { error, sessionId })
        )
        .finally(() => recoveringGaps.delete(sessionId))
    }
  )
  const handleStreamDelta = useMemoizedFn((envelope: ChatStreamDeltaEnvelope): void => {
    if (!chatStore.getState().diskSessionHydrated) return
    if (typeof envelope.sequence !== 'number') return processOrderedDelta(envelope)
    acceptIncomingItem(envelope.sourceSessionId, {
      kind: 'delta',
      text: envelope.text,
      sequence: envelope.sequence,
    })
  })
  const handleStreamEvent = useMemoizedFn((envelope: ChatStreamEventEnvelope): void => {
    if (!chatStore.getState().diskSessionHydrated) return
    if (typeof envelope.sequence !== 'number') return processOrderedEvent(envelope)
    acceptIncomingItem(envelope.sourceSessionId, {
      kind: 'event',
      event: envelope.event,
      sequence: envelope.sequence,
    })
  })

  useStreamListener({
    onDelta: handleStreamDelta,
    onEvent: handleStreamEvent,
  })
}
