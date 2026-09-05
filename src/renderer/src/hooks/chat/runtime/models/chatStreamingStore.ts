/**
 * 域：流式子系统的**可变状态本体**（模块级单例，跨热重载保留）。
 *
 * ## 为什么是模块级可变 Map，而不是 React state
 * 这里装的是「一条 IPC 流当前进行到哪」——每秒几十次增量、且必须在组件挂载之前/之后都存在：
 *  - 走 React state 会让每个 delta 触发一次 setState 与提交，节奏权威（起搏器）就失效了；
 *  - 走 React state 还会在 HMR / 组件重挂时丢掉半条流的缓冲，历史上表现为热更后消息半截定格。
 * 因此可变状态住模块级，**渲染态另有权威**（会话数据在 chatStore）。两者的分界是硬的：
 * 这里只放"传输中的中间物"，任何用户可见的最终内容都必须落进 chatStore 才算数。
 *
 * ## 成员的所有权
 *  - `streamConsumers`：每 scope 一个 `ChatStreamConsumer`——序号受理、积压日志、用户中止标记、
 *    lifecycle 的唯一持有者。**`isChatStreamActive` 是"IPC 流是否还在"的 SSOT**，会话上的
 *    `isStreaming` 只是渲染态，可能残留。
 *  - `streamSessions`：每 scope 的正文/协议缓冲（未提交内容）。
 *  - `deferredTerminals`：因序号缺口暂缓的终止事件 + 其 grace 定时器（见 useChatStreamingListen）。
 *    **取消定时器与删表项必须同时发生**（`clearChatStreamDeferredTerminal`），漏一个就会有陈旧
 *    定时器给已收敛的会话再收一次尾。
 *  - `timers`：本模块所有定时器的作用域（禁裸 setTimeout，见 code-standard §4.4）。
 */

import { ChatStreamConsumer } from '@velaros-ai/agent/chat-stream'
import type {
  ChatStreamEventEnvelope,
  SerializedMessage,
  StreamDonePayload,
} from '@velaros-ai/agent/protocol'
import { type TimerLease, TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { StreamingMarkdownBlockBuffer } from '@velaros-ai/ui/conversation/markdown/streamingMarkdownFlush.utils'

import type { HtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'

import { getChatState, updateChatSession } from './chatStore'
import { ChatStreamProjectionCheckpoint } from './ChatStreamProjectionCheckpoint'
import { ChatStreamIngressOrder } from './ChatStreamIngressOrder'
import type { ChatSession } from './chatTypes'

interface ChatStreamingStore {
  ingressOrders: Map<string, ChatStreamIngressOrder>
  projectionCheckpoints: Map<string, ChatStreamProjectionCheckpoint>
  pendingClientRequests: Map<string, SerializedMessage[]>
  /** 每个 stream scope 的 IPC 消费侧状态（lifecycle + pending + applied sequence）。 */
  streamConsumers: Map<string, ChatStreamConsumer>
  streamSessions: Map<string, PendingStreamSessionState>
  /** 因序号缺口而暂缓收尾的终止事件（end/done）；待尾部 delta 补齐或 grace 超时再重放。 */
  deferredTerminals: Map<string, DeferredChatStreamTerminal>
  timers: TimerScope
}

interface DeferredChatStreamTerminal {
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
    ingressOrders: new Map(),
    projectionCheckpoints: new Map(),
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
    ingressOrders: candidate.ingressOrders instanceof Map ? candidate.ingressOrders : new Map(),
    projectionCheckpoints: candidate.projectionCheckpoints instanceof Map ? candidate.projectionCheckpoints : new Map(),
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

const hotData = import.meta.hot?.data as LooseOptional<{
  chatStreamingStore?: Partial<ChatStreamingStore>
}>

const store = normalizeChatStreamingStore(hotData?.chatStreamingStore)

export function getChatStreamIngressOrder(sessionId: string): ChatStreamIngressOrder {
  let order = store.ingressOrders.get(sessionId)
  if (!order) {
    order = new ChatStreamIngressOrder(getChatStreamProjectionCheckpoint(sessionId).snapshot())
    store.ingressOrders.set(sessionId, order)
  }
  return order
}

export function getChatStreamProjectionCheckpoint(sessionId: string): ChatStreamProjectionCheckpoint {
  let checkpoint = store.projectionCheckpoints.get(sessionId)
  if (!checkpoint) {
    checkpoint = new ChatStreamProjectionCheckpoint(getChatState().sessions.find((session) => session.id === sessionId)?.streamRecoveryCheckpoint)
    store.projectionCheckpoints.set(sessionId, checkpoint)
  }
  return checkpoint
}

/** 在真实投影步骤结束后更新游标；异步保存入口在当前 JS 步骤完成后取同一份最新会话。 */
export function publishChatStreamProjectionCheckpoint(sessionId: string): void {
  const checkpoint = getChatStreamProjectionCheckpoint(sessionId).snapshot()
  updateChatSession(sessionId, (session) => ({ ...session, streamRecoveryCheckpoint: checkpoint, streamRecoveryPendingState: store.streamSessions.has(sessionId) ? session.streamRecoveryPendingState : null }))
}

/** 只在实际保存快照时复制协议缓冲，逐帧推进游标不序列化整份 HTML 制品。 */
export function captureChatStreamRecoveryPendingState(sessionId: string): Record<string, unknown> | null {
  const pending = store.streamSessions.get(sessionId)
  return pending ? JSON.parse(JSON.stringify({
    htmlArtifactProtocolState: pending.htmlArtifactProtocolState,
    htmlArtifactProtocolEnabled: pending.htmlArtifactProtocolEnabled,
    emittedTextTail: pending.emittedTextTail,
    pendingDonePayload: pending.pendingDonePayload,
    pendingStreamEnd: pending.pendingStreamEnd,
  }, (_key, value: unknown) => value instanceof Set ? [...value] : value)) as Record<string, unknown> : null
}

if (import.meta.hot) {
  import.meta.hot.data.chatStreamingStore = store
}

/**
 * 按 stream scope 更新其 source 成员会话。
 *
 * member=session：stream scope key **就是** 该成员会话的 sessionId 本身（内核侧的
 * ChatStreamScope 恒等转发层已在 Platform P2 删除），因此这里直接按 id 写入。
 */
export function updateChatStreamScopeSession(
  streamScopeId: string,
  updater: (session: ChatSession) => ChatSession
): void {
  updateChatSession(streamScopeId, updater)
}

/** 取消并清除某 scope 暂缓的终止事件（重开流/丢弃/中断时调用，避免陈旧 grace 定时器触发）。 */
export function clearChatStreamDeferredTerminal(streamScopeId: string): void {
  const entry = store.deferredTerminals.get(streamScopeId)
  if (!entry) return
  entry.timer.cancel()
  store.deferredTerminals.delete(streamScopeId)
}

export function getChatStreamConsumer(sessionId: string): ChatStreamConsumer {
  // member=session：scope key 即 sessionId。
  const streamScopeId = sessionId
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

export { store as chatStreamingStore }
