import { useEffect, useMemo } from 'react'
import type { ChatStreamEvent } from '@velaros/ipc/protocol'
import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  ChatStreamPacer,
  type ChatStreamPacerEventClass,
  classifyChatStreamStateKind,
} from '@velaros-ai/ui/conversation'

import {
  chatStreamingStore,
  getChatStreamProjectionCheckpoint,
  publishChatStreamProjectionCheckpoint,
} from '@hooks/chat/runtime/models/chatStreamingStore'

import type { ChatStreamEventApplicator } from '../../effects/ChatStreamEventApplicator'

import type { ChatStreamingSessionRegistry } from './types'
import type { ChatStreamingFinalizeApi } from './useChatStreamingFinalize'

interface UseChatStreamPacerOptions {
  applicator: ChatStreamEventApplicator
  registry: ChatStreamingSessionRegistry
  finalize: ChatStreamingFinalizeApi
}

export interface ChatStreamPacerApi {
  clearSession: (sessionId: string) => void
  flushImmediate: (sessionId: string) => void
  enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) => void
  /** 直写事件：排空积压后以 cached 应用（awaiting / 已停会话用）。 */
  applyCachedInOrder: (sessionId: string, event: ChatStreamEvent, sequence?: number) => void
}

/** 起搏器里的一项：事件和它的流序号，应用后按序号推进投影游标。 */
interface PacedStreamEvent {
  sequence: number
  event: ChatStreamEvent
}

/** done / end 等积压放完再收尾；错误、中止、等待交互先排空再立即应用；其余按到达顺序逐帧放。 */
function classifyPacedEvent({ event }: PacedStreamEvent): ChatStreamPacerEventClass {
  switch (event.type) {
    case 'end':
      return { kind: 'terminal' }
    case 'error':
      return { kind: 'immediate' }
    case 'state':
      return { kind: classifyChatStreamStateKind(event.payload.kind) }
    default:
      return { kind: 'structural' }
  }
}

/** Desktop 的流里没有正文与思考增量：正文随 conversation-text 整段到达，起搏器只排结构事件。 */
function rejectStreamedText(): never {
  throw new AppError('INTERNAL', 'Desktop 聊天流不传正文增量')
}

/**
 * 域：把包侧 `ChatStreamPacer`（屏显节奏的**唯一权威**）接到 desktop 的事件应用器上。
 *
 * 实时事件逐帧放出，同一帧里只应用一个结构事件；收尾事件等前面的积压放完再应用，
 * 已收到的 done / end 在下一轮开始前由 {@link ChatStreamPacerApi.flushImmediate} 补齐。
 * 每应用一项就推进投影游标，会话快照落盘时带上它，主进程据此裁剪恢复日志。
 */
export function createDesktopChatStreamPacer(
  { applicator, registry }: Pick<UseChatStreamPacerOptions, 'applicator' | 'registry'>,
  ports: {
    checkpointFor?: typeof getChatStreamProjectionCheckpoint
    publishCheckpoint?: typeof publishChatStreamProjectionCheckpoint
    timers?: ConstructorParameters<typeof ChatStreamPacer>[0]['timers']
  } = {}
): ChatStreamPacerApi {
  const checkpointFor = ports.checkpointFor ?? getChatStreamProjectionCheckpoint
  const publishCheckpoint = ports.publishCheckpoint ?? publishChatStreamProjectionCheckpoint

  const pendingTerminals = new Map<string, PacedStreamEvent[]>()
  const applyPaced = (
    sessionId: string,
    paced: PacedStreamEvent,
    apply: (sessionId: string, event: ChatStreamEvent) => void
  ): void => {
    apply(sessionId, paced.event)
    const terminals = pendingTerminals.get(sessionId)
    if (terminals) {
      const remaining = terminals.filter((entry) => entry !== paced)
      if (!isEmpty(remaining)) pendingTerminals.set(sessionId, remaining)
      else pendingTerminals.delete(sessionId)
    }
    checkpointFor(sessionId).complete(paced.sequence)
    publishCheckpoint(sessionId)
  }
  const applyLive = applicator.applyLive.bind(applicator)
  const applyCached = applicator.applyCached.bind(applicator)
  const pacer = new ChatStreamPacer<PacedStreamEvent>({
    timers: ports.timers ?? chatStreamingStore.timers,
    classifyEvent: classifyPacedEvent,
    applyDeferredLiveEvent: (sessionId, paced) => applyPaced(sessionId, paced, applyLive),
    applyImmediateLiveEvent: (sessionId, paced) => applyPaced(sessionId, paced, applyLive),
    applyCachedEvent: (sessionId, paced) => applyPaced(sessionId, paced, applyCached),
    isSessionStreaming: registry.isSessionStreaming,
    applyTextChunk: rejectStreamedText,
    appendImmediateText: rejectStreamedText,
    getReasoningAppendText: rejectStreamedText,
  })

  const flushImmediate = (sessionId: string): void => {
    pacer.flushImmediate(sessionId)
    // 包侧 flushImmediate 排空积压；已接收的 done/end 仍须在新一轮前实际投影。
    for (const paced of [...(pendingTerminals.get(sessionId) ?? [])])
      applyPaced(sessionId, paced, applyCached)
  }

  return {
    clearSession: (sessionId: string) => {
      pacer.clearSession(sessionId)
      pendingTerminals.delete(sessionId)
    },
    flushImmediate,
    enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) => {
      const paced = { sequence, event }
      if (event.type === 'end' || (event.type === 'state' && event.payload.kind === 'done'))
        pendingTerminals.set(sessionId, [...(pendingTerminals.get(sessionId) ?? []), paced])
      pacer.enqueueLiveEvent(sessionId, sequence, paced)
    },
    applyCachedInOrder: (sessionId: string, event: ChatStreamEvent, sequence = 0) => {
      flushImmediate(sessionId)
      pacer.applyCachedInOrder(sessionId, { sequence, event })
    },
  } satisfies ChatStreamPacerApi
}

export function useChatStreamPacer({
  applicator,
  registry,
  finalize,
}: UseChatStreamPacerOptions): ChatStreamPacerApi {
  const pacer = useMemo(
    () => createDesktopChatStreamPacer({ applicator, registry }),
    [applicator, registry.isSessionStreaming]
  )

  // 挂载 / 热重载恢复：为已收到的 done/end 收口。（流式状态跨 HMR 保留在模块级 store，
  // 组件重挂时可能停在半路，没有这一步就永不落地。）
  const { finalizePendingStop } = finalize
  useEffect(() => {
    for (const [sessionId, pending] of chatStreamingStore.streamSessions) {
      if (pending.pendingDonePayload || pending.pendingStreamEnd) finalizePendingStop(sessionId)
    }
  }, [finalizePendingStop])

  return pacer
}
