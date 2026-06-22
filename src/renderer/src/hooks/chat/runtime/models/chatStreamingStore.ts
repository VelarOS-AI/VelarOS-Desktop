/**
 * 模块级单例，存放跨热重载仍需保持的流式状态。
 */

import {
  ChatStreamConsumer,
  createChatStreamScopeKey,
  readChatStreamSourceSessionId,
} from '@velaros/core/chat-stream'
import type { SerializedMessage, StreamDonePayload } from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { HtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'
import type { StreamingMarkdownBlockBuffer } from '@utils/markdown/streamingMarkdownFlush.utils'

interface ChatStreamingStore {
  pendingClientRequests: Map<string, SerializedMessage[]>
  /** 每个 stream scope 的 IPC 消费侧状态（lifecycle + pending + applied sequence）。 */
  streamConsumers: Map<string, ChatStreamConsumer>
  streamSessions: Map<string, PendingStreamSessionState>
  /** 主流启动时所属 workspace context；key 为 stream scope。 */
  streamWorkspaceContextIds: Map<string, string>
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
    streamWorkspaceContextIds: new Map(),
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
    streamWorkspaceContextIds:
      candidate.streamWorkspaceContextIds instanceof Map
        ? candidate.streamWorkspaceContextIds
        : new Map(),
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

export function getChatStreamScopeId(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): string {
  return createChatStreamScopeKey(sessionId, workspaceContextId)
}

export function readChatStreamSourceSessionIdFromScope(streamScopeId: string): string {
  return readChatStreamSourceSessionId(streamScopeId)
}

export function listChatStreamScopeIdsForSourceSession(sessionId: string): string[] {
  const keys = new Set<string>()
  for (const key of store.streamConsumers.keys()) {
    if (readChatStreamSourceSessionId(key) === sessionId) keys.add(key)
  }
  for (const key of store.streamSessions.keys()) {
    if (readChatStreamSourceSessionId(key) === sessionId) keys.add(key)
  }
  for (const key of store.streamWorkspaceContextIds.keys()) {
    if (readChatStreamSourceSessionId(key) === sessionId) keys.add(key)
  }
  return [...keys]
}

export function getChatStreamConsumer(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): ChatStreamConsumer {
  const streamScopeId = getChatStreamScopeId(sessionId, workspaceContextId)
  let consumer = store.streamConsumers.get(streamScopeId)
  if (!consumer) {
    consumer = new ChatStreamConsumer(streamScopeId, { initialPhase: 'idle' })
    store.streamConsumers.set(streamScopeId, consumer)
  }
  return consumer
}

export function rememberChatStreamWorkspaceContext(
  streamScopeId: string,
  workspaceContextId?: LooseOptional<string>
): void {
  if (!isNonBlankString(workspaceContextId)) return

  store.streamWorkspaceContextIds.set(streamScopeId, workspaceContextId.trim())
}

export function wasChatStreamUserAborted(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): boolean {
  return getChatStreamConsumer(sessionId, workspaceContextId).wasUserAborted
}

/** consumer lifecycle 为 SSOT：该 session IPC 流是否仍在进行。 */
export function isChatStreamActive(
  sessionId: string,
  workspaceContextId?: LooseOptional<string>
): boolean {
  return getChatStreamConsumer(sessionId, workspaceContextId).isActive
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
