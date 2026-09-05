import { useMemo } from 'react'
import type { ChatStreamSnapshot } from '@velaros-ai/agent/protocol'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  shouldDropLateStreamInput,
  shouldRecoverStreamSnapshot,
} from '@hooks/chat/runtime/models/chatStreamingEventModel'
import { replayAcceptedPendingLogEntries } from '@hooks/chat/runtime/models/chatStreamingPendingReplay'
import {
  getChatStreamConsumer,
  getChatStreamIngressOrder,
  getChatStreamProjectionCheckpoint,
  publishChatStreamProjectionCheckpoint,
  updateChatStreamScopeSession,
  wasChatStreamUserAborted,
} from '@hooks/chat/runtime/models/chatStreamingStore'

import { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'
import { getChatState } from '../../models/chatStore'
import type { ChatSession } from '../../models/chatTypes'
import type { ChatStreamProjectionCheckpoint } from '../../models/ChatStreamProjectionCheckpoint'

import type { ChatStreamingSessionRegistry, UseChatStreamingOptions } from './types'
import type { ChatStreamingTypingFlushApi } from './useChatStreamingTypingFlush'

interface UseChatStreamingEventApplicatorsParams extends Pick<
  UseChatStreamingOptions,
  'locale' | 'onPromptFeaturesEnabled'
> {
  registry: ChatStreamingSessionRegistry
  typing: ChatStreamingTypingFlushApi
}

interface ChatStreamingEventApplicatorsApi {
  applicator: ChatStreamEventApplicator
  /** 回放某会话积压的流日志（drain pending → 应用 → 提交 + 收尾）。 */
  flushSessionCache: (sessionId: string) => void
  applyStreamSnapshot: (snapshot: ChatStreamSnapshot) => void
}

/** 直播缺口、启动快照与后台积压共用相同的已投影前缀处理。 */
export function replayChatStreamProjectionItem({
  sessionId,
  original,
  checkpoint,
  session,
  apply,
  publish,
}: {
  sessionId: string
  original: ChatStreamSnapshot['items'][number]
  checkpoint: ChatStreamProjectionCheckpoint
  session?: ChatSession
  apply: (sessionId: string, item: ChatStreamSnapshot['items'][number]) => void
  publish: () => void
}): void {
  const item = checkpoint.remainingItem(original)
  if (!item) return
  if (original.kind === 'delta') checkpoint.registerText('text', original.sequence, original.text)
  if (
    item.kind === 'event' &&
    item.event.type === 'reasoning' &&
    checkpoint.offsetOf(item.sequence) > 0
  ) {
    const lastBlock = session?.messages.at(-1)?.blocks.at(-1)
    if (lastBlock?.type === 'thinking')
      item.event.payload.text = lastBlock.text + item.event.payload.text
  }
  apply(sessionId, item)
  if (item.kind === 'event') {
    checkpoint.complete(item.sequence)
    publish()
  }
}

/**
 * 域：把 stream 事件应用器**装配**到 renderer 环境（注入 registry/typing 的能力），并提供
 * 两条非直播入口：后台会话的积压回放与主进程快照恢复。
 *
 * ## 为什么两条入口都以 `flush + finalize` 收尾
 * 回放/恢复没有起搏节奏，事件是一次性灌入的。灌完必须强制 flush 正文并跑一次收尾判定，
 * 否则最后一段正文留在缓冲里、终态永不闭合——表现为「切回该会话才看到答案」或流永远转圈。
 *
 * ## 序号闸门在这里而不在应用器里
 * 快照与积压都可能与直播事件重叠；`acceptStreamSequence` 保证同一 sequence 只被应用一次，
 * 让「恢复」与「直播」可以并存而不双写。
 */
export function useChatStreamingEventApplicators({
  locale,
  onPromptFeaturesEnabled,
  registry,
  typing,
}: UseChatStreamingEventApplicatorsParams): ChatStreamingEventApplicatorsApi {
  const applicator = useMemo(
    () =>
      new ChatStreamEventApplicator({
        clearPendingStreamState: registry.clearPendingStreamState,
        finalizePendingStop: typing.finalizePendingStop,
        flushPendingTextDelta: typing.flushPendingTextDelta,
        getPendingClientRequest: registry.getPendingClientRequest,
        getPendingStreamState: registry.getPendingStreamState,
        isSessionStreaming: registry.isSessionStreaming,
        locale,
        markSessionStreaming: registry.markSessionStreaming,
        onPromptFeaturesEnabled: onPromptFeaturesEnabled
          ? (features, streamScopeId) => onPromptFeaturesEnabled(features, streamScopeId)
          : undefined,
        sealHtmlArtifactProtocol: typing.sealHtmlArtifactProtocol,
        setPendingClientRequest: registry.setPendingClientRequest,
        updateSession: updateChatStreamScopeSession,
      }),
    [
      locale,
      onPromptFeaturesEnabled,
      registry.clearPendingStreamState,
      registry.getPendingClientRequest,
      registry.getPendingStreamState,
      registry.isSessionStreaming,
      registry.markSessionStreaming,
      registry.setPendingClientRequest,
      typing.finalizePendingStop,
      typing.flushPendingTextDelta,
      typing.sealHtmlArtifactProtocol,
    ]
  )

  const replayProjectedItem = useMemoizedFn(
    (sessionId: string, original: ChatStreamSnapshot['items'][number]): void => {
      replayChatStreamProjectionItem({
        sessionId,
        original,
        checkpoint: getChatStreamProjectionCheckpoint(sessionId),
        session: getChatState().sessions.find((entry) => entry.id === sessionId),
        apply: (id, item) => applicator.replayLogEntry(id, item),
        publish: () => publishChatStreamProjectionCheckpoint(sessionId),
      })
    }
  )

  const replayPendingLog = useMemoizedFn((sessionId: string): void => {
    replayAcceptedPendingLogEntries({
      consumer: getChatStreamConsumer(sessionId),
      finalizePendingStop: typing.finalizePendingStop,
      flushPendingTextDelta: typing.flushPendingTextDelta,
      replayLogEntry: replayProjectedItem,
      sessionId,
    })
  })

  const applyStreamSnapshot = useMemoizedFn((snapshot: ChatStreamSnapshot): void => {
    const streamScopeId = snapshot.sourceSessionId
    const consumer = getChatStreamConsumer(streamScopeId)

    if (shouldDropLateStreamInput(consumer)) {
      for (const item of snapshot.items) {
        consumer.acceptAppliedSequence(item.sequence)
      }
      return
    }

    if (shouldRecoverStreamSnapshot(snapshot, wasChatStreamUserAborted(streamScopeId))) {
      registry.markSessionRecoveredStreaming(streamScopeId)
    }

    for (const incoming of snapshot.items) {
      for (const item of getChatStreamIngressOrder(streamScopeId).ingest(incoming)) {
        if (!registry.acceptStreamSequence(streamScopeId, item.sequence)) continue
        replayProjectedItem(streamScopeId, item)
      }
    }

    typing.flushPendingTextDelta(streamScopeId)
    typing.finalizePendingStop(streamScopeId)
  })

  return {
    applicator,
    flushSessionCache: replayPendingLog,
    applyStreamSnapshot,
  }
}
