import { useEffect, useMemo } from 'react'
import type { ChatStreamEvent } from '@velaros/ipc/protocol'

import {
  ChatStreamPacer,
  type ChatStreamPacerEventClass,
  classifyChatStreamStateKind,
} from '@velaros-ai/ui/conversation'
import { isEmpty, isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { getChatState } from '@/hooks/chat/runtime/models/chatStore'
import {
  chatStreamingStore,
  getChatStreamProjectionCheckpoint,
  publishChatStreamProjectionCheckpoint,
} from '@/hooks/chat/runtime/models/chatStreamingStore'
import {
  ChatStreamRevealLedger,
  type ChatStreamShownText,
} from '@/hooks/chat/runtime/models/ChatStreamRevealLedger'
import { conversationNoticeText } from '@/hooks/chat/state/stream/chatStreamConversationContentState'

import type { ChatStreamEventApplicator } from '../../ChatStreamEventApplicator'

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

/** 思考和正文一样整段快照到达、经揭示账走正文通道，起搏器的思考通道不用。 */
function rejectReasoningAppend(): never {
  throw new AppError('INTERNAL', 'Desktop 聊天流的思考走正文通道逐字揭示')
}

/** 会话里某条正文或思考通知对应的块此刻的字。 */
const readShownText: ChatStreamShownText = (sessionId, event) =>
  conversationNoticeText(
    getChatState().sessions.find((session) => session.id === sessionId),
    event
  )

/**
 * 域：把包侧 `ChatStreamPacer`（屏显节奏的**唯一权威**）接到 desktop 的事件应用器上。
 *
 * 实时事件逐帧放出，同一帧里只应用一个结构事件；正文与思考的快照经揭示账（`ChatStreamRevealLedger`）
 * 把长出来的字交给正文通道，按字符预算逐帧写进会话。收尾事件等前面的积压放完再应用，已收到的
 * done / end 在下一轮开始前由 {@link ChatStreamPacerApi.flushImmediate} 补齐。每应用一项就推进投影
 * 游标（快照揭示完整才算应用），会话快照落盘时带上它，主进程据此裁剪恢复日志。
 */
export function createDesktopChatStreamPacer(
  { applicator, registry }: Pick<UseChatStreamPacerOptions, 'applicator' | 'registry'>,
  ports: {
    checkpointFor?: typeof getChatStreamProjectionCheckpoint
    publishCheckpoint?: typeof publishChatStreamProjectionCheckpoint
    shownText?: ChatStreamShownText
    timers?: ConstructorParameters<typeof ChatStreamPacer>[0]['timers']
  } = {}
): ChatStreamPacerApi {
  const checkpointFor = ports.checkpointFor ?? getChatStreamProjectionCheckpoint
  const publishCheckpoint = ports.publishCheckpoint ?? publishChatStreamProjectionCheckpoint
  const ledger = new ChatStreamRevealLedger(ports.shownText ?? readShownText)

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
  // 起搏器吐出一段字：换成整段快照写进会话；流已停时（排空积压）按直写落。
  const applyRevealed = (sessionId: string, text: string): void => {
    const apply = registry.isSessionStreaming(sessionId) ? applyLive : applyCached
    let completed = false
    for (const step of ledger.take(sessionId, text.length)) {
      apply(sessionId, step.event)
      if (!isPresent(step.completedSequence)) continue
      checkpointFor(sessionId).complete(step.completedSequence)
      completed = true
    }
    if (completed) publishCheckpoint(sessionId)
  }
  const pacer = new ChatStreamPacer<PacedStreamEvent>({
    timers: ports.timers ?? chatStreamingStore.timers,
    classifyEvent: classifyPacedEvent,
    applyDeferredLiveEvent: (sessionId, paced) => applyPaced(sessionId, paced, applyLive),
    applyImmediateLiveEvent: (sessionId, paced) => applyPaced(sessionId, paced, applyLive),
    applyCachedEvent: (sessionId, paced) => applyPaced(sessionId, paced, applyCached),
    isSessionStreaming: registry.isSessionStreaming,
    applyTextChunk: applyRevealed,
    appendImmediateText: applyRevealed,
    getReasoningAppendText: rejectReasoningAppend,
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
      ledger.clear(sessionId)
      pendingTerminals.delete(sessionId)
    },
    flushImmediate,
    enqueueLiveEvent: (sessionId: string, sequence: number, event: ChatStreamEvent) => {
      const revealed = ledger.admit(sessionId, sequence, event)
      if (revealed) {
        pacer.enqueueText(sessionId, sequence, revealed)
        return
      }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registry 每次渲染都是新对象，跟着它重建会丢掉起搏器里排着的流；它的方法是稳定的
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
