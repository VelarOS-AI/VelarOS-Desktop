import { useMemo } from 'react'
import type {
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotItem,
} from '@velaros/ipc/protocol'
import { isTerminalChatStreamEvent } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { isUndefined, Log } from '@velaros-ai/velaros/core'

import { refreshTeamCatalog, teamCatalogStore } from '@/features/teams/teamCatalogStore'
import { useStreamListener } from '@/hooks/chat/runtime/hooks/useStreamListener'
import {
  isPostRunStreamEvent,
  shouldDropLateStreamInput,
  shouldRecoverStoppedSessionForStreamEvent,
  shouldRecoverStreamingAfterDisconnect,
} from '@/hooks/chat/runtime/models/chatStreamingEventModel'
import {
  getChatStreamConsumer,
  getChatStreamIngressOrder,
} from '@/hooks/chat/runtime/models/chatStreamingStore'
import { rendererIpc } from '@/ipc'

import { chatStore } from '../../models/chatStore'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamPacerApi } from './useChatStreamPacer'

interface UseChatStreamingListenOptions {
  registry: ChatStreamingSessionRegistry
  pacer: ChatStreamPacerApi
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
  /** 回放某会话积压的流日志（drain pending → 应用 → 收尾）。终止后台会话时用。 */
  replayPendingLog: (sessionId: string) => void
}

/**
 * 域：IPC 流事件的**入口分流器**——「这条事件属于哪种会话状态、该交给谁」的唯一判定点。
 * 它不改会话状态（那是应用器的事），也不排节奏（那是起搏器的事）。React 与回归测试走同一条分流。
 *
 * ## 四种去向（分类判据，不是流程）
 *  1. **没有任何 surface 在看的会话** → 只入 consumer 的积压日志；直到终止事件到达才
 *     `replayPendingLog` 就地 drain + 收尾落盘。**这是并发会话的答案不丢的唯一保证**：
 *     不在此收尾，答案只会在用户下次切回该会话时才回放，headless / 后台 run 永久丢失；
 *     主进程恢复日志会一直保留未确认部分，后台收尾让权威会话快照及时落盘并确认回收。
 *  2. **等待用户交互的会话** → 按序直写（`applyCachedInOrder`）。此时没有流式节奏可言，直写才能让
 *     确认卡与其后的内容保持顺序。回答交上后运行接着跑，应用器按那条状态重新开流（不管回答从哪来），
 *     后面的事件回到去向 4。
 *  3. **已停但可恢复的会话**（断连后重新有事件）→ 先 `markSessionRecoveredStreaming` 把
 *     UI 拉回流式，再走直播路径；不可恢复则只吃掉序号不落状态。
 *  4. **前台活跃流** → 交起搏器帧队列。**起搏器是唯一的顺序与写入权威**——这一层禁止自行写会话。
 */
export function createChatStreamEventRouter({
  registry: {
    isSessionActive,
    isSessionStreaming,
    isSessionAwaitingInteraction,
    markSessionRecoveredStreaming,
  },
  pacer,
  replayPendingLog,
}: Omit<UseChatStreamingListenOptions, 'applyStreamSnapshot'>): (
  envelope: ChatStreamEventEnvelope
) => void {
  return ({ sourceSessionId, event, sequence }) => {
    const streamScopeId = sourceSessionId
    const consumer = getChatStreamConsumer(streamScopeId)

    // 写盘失败通知没有日志序号：先落已有正文，再直接收尾，不能伪造序号放入恢复队列。
    if (isUndefined(sequence)) {
      if (shouldDropLateStreamInput(consumer)) return
      pacer.flushImmediate(sourceSessionId)
      replayPendingLog(sourceSessionId)
      pacer.applyCachedInOrder(sourceSessionId, event)
      return
    }

    if (!isSessionActive(sourceSessionId)) {
      if (!consumer.acceptSequence(sequence)) return
      consumer.enqueuePendingEvent(sequence, event)
      // 后台会话就地收尾（见文件头去向 1）——不在这里 drain，答案就永远等不到落盘。
      if (isTerminalChatStreamEvent(event) || isPostRunStreamEvent(event))
        replayPendingLog(sourceSessionId)
      return
    }

    // 切回会话的 React effect 可能晚于下一条 IPC。先应用后台积压，避免新事件推进检查点后
    // 旧卡片被当成已投影而跳过。
    if (consumer.hasPending) {
      pacer.flushImmediate(sourceSessionId)
      replayPendingLog(sourceSessionId)
    }

    if (isPostRunStreamEvent(event)) {
      if (consumer.acceptSequence(sequence))
        pacer.applyCachedInOrder(streamScopeId, event, sequence)
      return
    }

    if (shouldDropLateStreamInput(consumer)) {
      consumer.acceptSequence(sequence)
      return
    }

    if (!isSessionStreaming(streamScopeId)) {
      if (isSessionAwaitingInteraction(streamScopeId)) {
        if (!consumer.acceptSequence(sequence)) return

        pacer.applyCachedInOrder(streamScopeId, event, sequence)
        return
      }

      if (!shouldRecoverStoppedSessionForStreamEvent(event)) {
        if (!consumer.acceptSequence(sequence)) return

        pacer.applyCachedInOrder(streamScopeId, event, sequence)
        return
      }

      if (!shouldRecoverStreamingAfterDisconnect(consumer)) {
        consumer.acceptSequence(sequence)
        return
      }

      markSessionRecoveredStreaming(streamScopeId)
    }

    if (!consumer.acceptSequence(sequence)) return

    pacer.enqueueLiveEvent(streamScopeId, sequence, event)
  }
}

/**
 * 把主进程推来的流事件接进 {@link createChatStreamEventRouter}。带序号的事件先经
 * {@link getChatStreamIngressOrder} 合流：实时事件与恢复快照按原始序号排好、去重后才往下分流；
 * 出现缺口时向主进程要一次快照补齐。
 */
export function useChatStreamingListen({
  registry,
  pacer,
  applyStreamSnapshot,
  replayPendingLog,
}: UseChatStreamingListenOptions): void {
  const processStreamEvent = useMemoizedFn(
    createChatStreamEventRouter({ registry, pacer, replayPendingLog })
  )

  const recoveringGaps = useMemo(() => new Set<string>(), [])
  const admittingSessions = useMemo(() => new Set<string>(), [])
  const admitUnknownSession = useMemoizedFn((sessionId: string): void => {
    if (admittingSessions.has(sessionId)) return
    admittingSessions.add(sessionId)
    const epoch = teamCatalogStore.getState().epoch
    void refreshTeamCatalog()
      .then(async () => {
        if (
          teamCatalogStore.getState().epoch !== epoch ||
          !chatStore.getState().chat.sessions.some((session) => session.id === sessionId)
        )
          return
        const order = getChatStreamIngressOrder(sessionId)
        const snapshots = await rendererIpc.chat.getChatStreamSnapshots({
          cursors: [{ sessionId, afterSequence: order.latestContiguousSequence }],
        })
        if (teamCatalogStore.getState().epoch !== epoch) return
        for (const snapshot of snapshots) applyStreamSnapshot(snapshot)
      })
      .catch((error: unknown) =>
        Log.tag('chat-stream-recovery').caught('新团队会话准入失败，保留主进程恢复日志', error, {
          sessionId,
        })
      )
      .finally(() => admittingSessions.delete(sessionId))
  })
  const acceptIncomingItem = useMemoizedFn(
    (sessionId: string, item: ChatStreamSnapshotItem): void => {
      const order = getChatStreamIngressOrder(sessionId)
      for (const ready of order.ingest(item)) {
        processStreamEvent({
          sourceSessionId: sessionId,
          event: ready.event,
          sequence: ready.sequence,
        })
      }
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
  const handleStreamEvent = useMemoizedFn((envelope: ChatStreamEventEnvelope): void => {
    if (!chatStore.getState().diskSessionHydrated) return
    // 未知会话不能先推进 consumer 游标；先认领规范描述，再从持久日志恢复全部输入。
    if (
      !chatStore.getState().chat.sessions.some((session) => session.id === envelope.sourceSessionId)
    ) {
      admitUnknownSession(envelope.sourceSessionId)
      return
    }
    // 写盘失败时主进程直接补一条不带序号的错误事件，它不进恢复日志，也不参与合流。
    if (isUndefined(envelope.sequence)) return processStreamEvent(envelope)
    acceptIncomingItem(envelope.sourceSessionId, {
      kind: 'event',
      event: envelope.event,
      sequence: envelope.sequence,
    })
  })

  useStreamListener(handleStreamEvent)
}
