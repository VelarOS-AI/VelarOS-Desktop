/**
 * 模块级单例，存放跨热重载仍需保持的流式状态。
 */

import { ChatStreamConsumer } from '@shared/chat-stream'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { SerializedMessage, StreamDonePayload } from '@shared/types'
import type { StreamingMarkdownBlockBuffer } from '@utils/markdown/streamingMarkdownFlush.utils'

interface ChatStreamingStore {
  pendingClientRequests: Map<string, SerializedMessage[]>
  /** 每个 session 的 IPC 消费侧状态（lifecycle + pending + applied sequence）。 */
  streamConsumers: Map<string, ChatStreamConsumer>
  streamSessions: Map<string, PendingStreamSessionState>
  locallyInterruptedSessionIds: Set<string>
  timers: TimerScope
}

export interface PendingStreamSessionState {
  pendingTextDelta: string
  pendingMarkdownBlock: Nullable<StreamingMarkdownBlockBuffer>
  emittedTextTail: string
  pendingDonePayload: Nullable<StreamDonePayload>
  pendingStreamEnd: boolean
  textFlushFrame: Nullable<TimerLease>
}

function createChatStreamingStore(): ChatStreamingStore {
  return {
    pendingClientRequests: new Map(),
    streamConsumers: new Map(),
    streamSessions: new Map(),
    locallyInterruptedSessionIds: new Set(),
    timers: new TimerScope({ name: 'chatStreamingStore' }),
  }
}

function normalizeChatStreamingStore(candidate?: Partial<ChatStreamingStore>): ChatStreamingStore {
  if (!candidate) {
    return createChatStreamingStore()
  }

  const legacyConsumers =
    (candidate as { sessionKernels?: Map<string, ChatStreamConsumer> }).sessionKernels ??
    candidate.streamConsumers

  return {
    pendingClientRequests:
      candidate.pendingClientRequests instanceof Map ? candidate.pendingClientRequests : new Map(),
    streamConsumers: legacyConsumers instanceof Map ? legacyConsumers : new Map(),
    streamSessions: candidate.streamSessions instanceof Map ? candidate.streamSessions : new Map(),
    locallyInterruptedSessionIds:
      candidate.locallyInterruptedSessionIds instanceof Set
        ? candidate.locallyInterruptedSessionIds
        : new Set(),
    timers:
      candidate.timers instanceof TimerScope
        ? candidate.timers
        : new TimerScope({ name: 'chatStreamingStore' }),
  }
}

const hotData = import.meta.hot?.data as
  LooseOptional<{ chatStreamingStore?: Partial<ChatStreamingStore> }>

const store = normalizeChatStreamingStore(hotData?.chatStreamingStore)

if (import.meta.hot) {
  import.meta.hot.data.chatStreamingStore = store
}

export function getChatStreamConsumer(sessionId: string): ChatStreamConsumer {
  let consumer = store.streamConsumers.get(sessionId)
  if (!consumer) {
    consumer = new ChatStreamConsumer(sessionId, { initialPhase: 'idle' })
    store.streamConsumers.set(sessionId, consumer)
  }
  return consumer
}

/** consumer lifecycle 为 SSOT：该 session IPC 流是否仍在进行。 */
export function isChatStreamActive(sessionId: string): boolean {
  return (
    !store.locallyInterruptedSessionIds.has(sessionId) &&
    getChatStreamConsumer(sessionId).isActive
  )
}

export { store as chatStreamingStore }
