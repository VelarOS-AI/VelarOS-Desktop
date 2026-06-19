/**
 * 模块级单例，存放跨热重载仍需保持的流式状态。
 */

import { ChatStreamConsumer } from '@velaros/core/chat-stream'
import type { SerializedMessage, StreamDonePayload } from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { HtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'
import type { StreamingMarkdownBlockBuffer } from '@utils/markdown/streamingMarkdownFlush.utils'

interface ChatStreamingStore {
  pendingClientRequests: Map<string, SerializedMessage[]>
  /** 每个 session 的 IPC 消费侧状态（lifecycle + pending + applied sequence）。 */
  streamConsumers: Map<string, ChatStreamConsumer>
  streamSessions: Map<string, PendingStreamSessionState>
  timers: TimerScope
}

export interface PendingStreamSessionState {
  pendingTextDelta: string
  pendingMarkdownBlock: Nullable<StreamingMarkdownBlockBuffer>
  emittedTextTail: string
  htmlArtifactProtocolState: HtmlArtifactProtocolStreamState
  htmlArtifactProtocolEnabled: boolean
  pendingDonePayload: Nullable<StreamDonePayload>
  pendingStreamEnd: boolean
  textFlushFrame: Nullable<TimerLease>
}

function createChatStreamingStore(): ChatStreamingStore {
  return {
    pendingClientRequests: new Map(),
    streamConsumers: new Map(),
    streamSessions: new Map(),
    timers: new TimerScope({ name: 'chatStreamingStore' }),
  }
}

function migrateLegacyLocalInterrupts(
  nextStore: ChatStreamingStore,
  legacyInterrupted?: unknown
): void {
  if (!(legacyInterrupted instanceof Set)) return

  for (const sessionId of legacyInterrupted) {
    if (!isString(sessionId)) continue

    let consumer = nextStore.streamConsumers.get(sessionId)
    if (!consumer) {
      consumer = new ChatStreamConsumer(sessionId, { initialPhase: 'idle' })
      nextStore.streamConsumers.set(sessionId, consumer)
    }

    consumer.markUserAborted()
  }
}

function normalizeChatStreamingStore(candidate?: Partial<ChatStreamingStore>): ChatStreamingStore {
  if (!candidate) return createChatStreamingStore()

  const legacyConsumers =
    (candidate as { sessionKernels?: Map<string, ChatStreamConsumer> }).sessionKernels ??
    candidate.streamConsumers

  const nextStore: ChatStreamingStore = {
    pendingClientRequests:
      candidate.pendingClientRequests instanceof Map ? candidate.pendingClientRequests : new Map(),
    streamConsumers: legacyConsumers instanceof Map ? legacyConsumers : new Map(),
    streamSessions: candidate.streamSessions instanceof Map ? candidate.streamSessions : new Map(),
    timers:
      candidate.timers instanceof TimerScope
        ? candidate.timers
        : new TimerScope({ name: 'chatStreamingStore' }),
  }

  migrateLegacyLocalInterrupts(
    nextStore,
    (candidate as { locallyInterruptedSessionIds?: unknown }).locallyInterruptedSessionIds
  )

  return nextStore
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

export function wasChatStreamUserAborted(sessionId: string): boolean {
  return getChatStreamConsumer(sessionId).wasUserAborted
}

/** consumer lifecycle 为 SSOT：该 session IPC 流是否仍在进行。 */
export function isChatStreamActive(sessionId: string): boolean {
  return getChatStreamConsumer(sessionId).isActive
}

export { store as chatStreamingStore }
