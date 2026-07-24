/**
 * 模块级单例，存放跨热重载仍需保持的流式状态。
 */

import type { StreamingMarkdownBlockBuffer } from '@velaros/conversation-ui/markdown/streamingMarkdownFlush.utils'
import {
  ChatStreamConsumer,
  createChatStreamScopeKey,
  readChatStreamSourceSessionId,
} from '@velaros/core/chat-stream'
import type {
  ChatStreamEventEnvelope,
  SerializedMessage,
  StreamDonePayload,
} from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { HtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'

import { updateChatSession } from './chatStore'
import type { ChatSession } from './chatTypes'

interface ChatStreamingStore {
  pendingClientRequests: Map<string, SerializedMessage[]>
  /** 每个 stream scope 的 IPC 消费侧状态（lifecycle + pending + applied sequence）。 */
  streamConsumers: Map<string, ChatStreamConsumer>
  streamSessions: Map<string, PendingStreamSessionState>
  /** 因序号缺口而暂缓收尾的终止事件（end/done）；待尾部 delta 补齐或 grace 超时再重放。 */
  deferredTerminals: Map<string, DeferredChatStreamTerminal>
  timers: TimerScope
}

export interface DeferredChatStreamTerminal {
  envelope: ChatStreamEventEnvelope
  timer: TimerLease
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
    deferredTerminals: new Map(),
    timers: new TimerScope({ name: 'chatStreamingStore' }),
  }
}

function normalizeChatStreamingStore(candidate?: Partial<ChatStreamingStore>): ChatStreamingStore {
  if (!candidate) return createChatStreamingStore()

  const nextStore: ChatStreamingStore = {
    pendingClientRequests:
      candidate.pendingClientRequests instanceof Map ? candidate.pendingClientRequests : new Map(),
    streamConsumers:
      candidate.streamConsumers instanceof Map ? candidate.streamConsumers : new Map(),
    streamSessions: candidate.streamSessions instanceof Map ? candidate.streamSessions : new Map(),
    deferredTerminals:
      candidate.deferredTerminals instanceof Map ? candidate.deferredTerminals : new Map(),
    timers:
      candidate.timers instanceof TimerScope
        ? candidate.timers
        : new TimerScope({ name: 'chatStreamingStore' }),
  }

  return nextStore
}

const hotData = import.meta.hot?.data as
  LooseOptional<{ chatStreamingStore?: Partial<ChatStreamingStore> }>

const store = normalizeChatStreamingStore(hotData?.chatStreamingStore)

if (import.meta.hot) {
  import.meta.hot.data.chatStreamingStore = store
}

// member=session：scope key 就是 sessionId 本身。
export function getChatStreamScopeId(sessionId: string): string {
  return createChatStreamScopeKey(sessionId)
}

export function readChatStreamSourceSessionIdFromScope(streamScopeId: string): string {
  return readChatStreamSourceSessionId(streamScopeId)
}

/** 按 stream scope 更新其 source 成员会话（member=session：scope key 即会话 id）。 */
export function updateChatStreamScopeSession(
  streamScopeId: string,
  updater: (session: ChatSession) => ChatSession
): void {
  updateChatSession(readChatStreamSourceSessionId(streamScopeId), updater)
}

/** 取消并清除某 scope 暂缓的终止事件（重开流/丢弃/中断时调用，避免陈旧 grace 定时器触发）。 */
export function clearChatStreamDeferredTerminal(streamScopeId: string): void {
  const entry = store.deferredTerminals.get(streamScopeId)
  if (!entry) return
  entry.timer.cancel()
  store.deferredTerminals.delete(streamScopeId)
}

export function listChatStreamScopeIdsForSourceSession(sessionId: string): string[] {
  const keys = new Set<string>()
  for (const key of store.streamConsumers.keys()) {
    if (readChatStreamSourceSessionId(key) === sessionId) keys.add(key)
  }
  for (const key of store.streamSessions.keys()) {
    if (readChatStreamSourceSessionId(key) === sessionId) keys.add(key)
  }
  return [...keys]
}

export function getChatStreamConsumer(sessionId: string): ChatStreamConsumer {
  const streamScopeId = getChatStreamScopeId(sessionId)
  let consumer = store.streamConsumers.get(streamScopeId)
  if (!consumer) {
    consumer = new ChatStreamConsumer(streamScopeId, { initialPhase: 'idle' })
    store.streamConsumers.set(streamScopeId, consumer)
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

export function isAnyChatStreamActiveForSourceSession(sessionId: string): boolean {
  const normalizedSessionId = sessionId.trim()
  if (!normalizedSessionId) return false

  for (const [streamScopeId, consumer] of store.streamConsumers) {
    if (readChatStreamSourceSessionId(streamScopeId) !== normalizedSessionId) continue
    if (consumer.isActive) return true
  }

  return false
}

export { store as chatStreamingStore }
