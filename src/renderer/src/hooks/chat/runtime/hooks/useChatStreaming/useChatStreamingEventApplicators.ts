import { useMemo } from 'react'
import type { ChatStreamSnapshot } from '@velaros/ipc/protocol'
import { useLatest, useMemoizedFn } from 'ahooks'

import { updateChatSession } from '@/hooks/chat/runtime/models/chatStore'
import {
  isPostRunStreamEvent,
  shouldDropLateStreamInput,
  shouldRecoverStreamSnapshot,
} from '@/hooks/chat/runtime/models/chatStreamingEventModel'
import {
  getChatStreamConsumer,
  getChatStreamIngressOrder,
  getChatStreamProjectionCheckpoint,
  publishChatStreamProjectionCheckpoint,
  wasChatStreamUserAborted,
} from '@/hooks/chat/runtime/models/chatStreamingStore'

import { ChatStreamEventApplicator } from '../../ChatStreamEventApplicator'
import type { ChatStreamProjectionCheckpoint } from '../../models/ChatStreamProjectionCheckpoint'

import type { ChatStreamingSessionRegistry, UseChatStreamingOptions } from './types'
import type { ChatStreamingFinalizeApi } from './useChatStreamingFinalize'

interface UseChatStreamingEventApplicatorsParams extends Pick<UseChatStreamingOptions, 'locale'> {
  registry: ChatStreamingSessionRegistry
  finalize: ChatStreamingFinalizeApi
}

interface ChatStreamingEventApplicatorsApi {
  applicator: ChatStreamEventApplicator
  /** 回放某会话积压的流日志（drain pending → 应用 → 提交 + 收尾）。 */
  flushSessionCache: (sessionId: string) => void
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
}

/**
 * 直播缺口、启动快照与后台积压共用同一套已投影处理：已经写进会话的项跳过，其余按序应用并推进
 * 游标。
 */
export function replayChatStreamProjectionItem({
  sessionId,
  original,
  checkpoint,
  apply,
  publish,
}: {
  sessionId: string
  original: ChatStreamSnapshot['items'][number]
  checkpoint: ChatStreamProjectionCheckpoint
  apply: (sessionId: string, item: ChatStreamSnapshot['items'][number]) => void
  publish: () => void
}): void {
  const item = checkpoint.remainingItem(original)
  if (!item) return
  const latest = checkpoint.snapshot()
  const supersededPhase =
    item.event.type === 'state' &&
    ['phase', 'turn-start', 'turn-end', 'reconnecting'].includes(item.event.payload.kind) &&
    latest.appliedSequences.some((sequence) => sequence > item.sequence)
  // 已持久化终态之后补齐较早缺口时，正文仍补齐，旧阶段不能把已结束的运行改回执行中。
  if (!supersededPhase) apply(sessionId, item)
  checkpoint.complete(item.sequence)
  publish()
}

/**
 * 域：把 stream 事件应用器**装配**到 renderer 环境（注入 registry 与收尾的能力），并提供
 * 两条非直播入口：后台会话的积压回放与主进程快照恢复。
 *
 * ## 为什么两条入口都以 `finalize` 收尾
 * 回放/恢复没有起搏节奏，事件是一次性灌入的。灌完必须跑一次收尾判定，否则终态永不闭合——
 * 表现为「切回该会话才看到答案」或流永远转圈。
 *
 * ## 序号闸门在这里而不在应用器里
 * 入口游标去重已接收事件；投影检查点跳过已写入会话的事件。两者不能互作磁盘确认。
 */
export function useChatStreamingEventApplicators({
  locale,
  registry,
  finalize,
}: UseChatStreamingEventApplicatorsParams): ChatStreamingEventApplicatorsApi {
  const localeLatest = useLatest(locale)
  const applicator = useMemo(
    () =>
      new ChatStreamEventApplicator({
        clearPendingStreamState: registry.clearPendingStreamState,
        finalizePendingStop: finalize.finalizePendingStop,
        getPendingStreamState: registry.getPendingStreamState,
        isSessionStreaming: registry.isSessionStreaming,
        // 文案在应用时读取；切语言不能更换仍持有积压的应用器和起搏器。
        get locale(): UseChatStreamingOptions['locale'] {
          return localeLatest.current
        },
        markSessionStreaming: registry.markSessionStreaming,
        updateSession: updateChatSession,
      }),
    [
      localeLatest,
      registry.clearPendingStreamState,
      registry.getPendingStreamState,
      registry.isSessionStreaming,
      registry.markSessionStreaming,
      finalize.finalizePendingStop,
    ]
  )

  const replayProjectedItem = useMemoizedFn(
    (sessionId: string, original: ChatStreamSnapshot['items'][number]): void => {
      replayChatStreamProjectionItem({
        sessionId,
        original,
        checkpoint: getChatStreamProjectionCheckpoint(sessionId),
        apply: (id, item) => {
          // 用户中止后，后台积压和恢复快照都只补写运行后的展示结果；序号仍照常确认。
          if (
            !shouldDropLateStreamInput(getChatStreamConsumer(id)) ||
            isPostRunStreamEvent(item.event)
          )
            applicator.replayLogEntry(id, item)
        },
        publish: () => publishChatStreamProjectionCheckpoint(sessionId),
      })
    }
  )

  const replayPendingLog = useMemoizedFn((sessionId: string): void => {
    for (const entry of getChatStreamConsumer(sessionId).drainPending())
      replayProjectedItem(sessionId, entry)
    finalize.finalizePendingStop(sessionId)
  })

  const applyStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    const streamScopeId = snapshot.sourceSessionId
    const consumer = getChatStreamConsumer(streamScopeId)

    // 入口游标已接收的后台正文仍可能在队列里；先投影它，再应用快照里的后续终态。
    if (consumer.hasPending) replayPendingLog(streamScopeId)
    if (shouldRecoverStreamSnapshot(snapshot, wasChatStreamUserAborted(streamScopeId))) {
      registry.markSessionRecoveredStreaming(streamScopeId)
    }

    for (const incoming of snapshot.items) {
      for (const item of getChatStreamIngressOrder(streamScopeId).ingest(incoming)) {
        if (!consumer.acceptSequence(item.sequence)) continue
        replayProjectedItem(streamScopeId, item)
      }
    }

    finalize.finalizePendingStop(streamScopeId)
  })

  return {
    applicator,
    flushSessionCache: replayPendingLog,
    applyStreamSnapshot,
  }
}
