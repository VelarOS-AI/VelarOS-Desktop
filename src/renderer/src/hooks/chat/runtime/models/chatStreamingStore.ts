/**
 * 域：流式子系统的**可变状态本体**（模块级单例，跨热重载保留）。
 *
 * ## 为什么是模块级可变 Map，而不是 React state
 * 这里装的是「一条 IPC 流当前进行到哪」——序号、积压、收尾信号，必须在组件挂载之前/之后都存在：
 * 走 React state 会在 HMR / 组件重挂时丢掉半条流的状态，历史上表现为热更后消息半截定格。
 * 因此可变状态住模块级，**渲染态另有权威**（会话数据在 chatStore）。两者的分界是硬的：
 * 这里只放"传输中的中间物"，任何用户可见的最终内容都必须落进 chatStore 才算数。
 *
 * ## 成员的所有权
 *  - `streamConsumers`：每 scope 一个 `ChatStreamConsumer`——序号受理、积压日志、用户中止标记、
 *    lifecycle 的唯一持有者。**`isChatStreamActive` 是"IPC 流是否还在"的 SSOT**，会话上的
 *    `isStreaming` 只是渲染态，可能残留。
 *  - `streamSessions`：每 scope 已收到、还没配齐的收尾信号（done 与 end，见 useChatStreamingFinalize）。
 *  - `timers`：本模块所有定时器的作用域（禁裸 setTimeout，见 code-standard §4.4）。
 */

import type { StreamDonePayload } from '@velaros/ipc/protocol'
import { ChatStreamConsumer } from '@velaros/ipc/protocol'

import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { getChatState, updateChatSession } from './chatStore'
import { ChatStreamIngressOrder } from './ChatStreamIngressOrder'
import { ChatStreamProjectionCheckpoint } from './ChatStreamProjectionCheckpoint'
import type { ChatSession } from './chatTypes'

interface ChatStreamingStore {
  ingressOrders: Map<string, ChatStreamIngressOrder>
  projectionCheckpoints: Map<string, ChatStreamProjectionCheckpoint>
  /** 每个 stream scope 的 IPC 消费侧状态（lifecycle + pending + applied sequence）。 */
  streamConsumers: Map<string, ChatStreamConsumer>
  streamSessions: Map<string, PendingStreamSessionState>
  timers: TimerScope
}

/** 一条流已收到的收尾信号：`state:done` 带运行结果，`end` 是流关闭；两者齐了才收尾。 */
export interface PendingStreamSessionState {
  pendingDonePayload: Nullable<StreamDonePayload>
  pendingStreamEnd: boolean
}

function createChatStreamingStore(): ChatStreamingStore {
  return {
    ingressOrders: new Map(),
    projectionCheckpoints: new Map(),
    streamConsumers: new Map(),
    streamSessions: new Map(),
    timers: new TimerScope({ name: 'chatStreamingStore' }),
  }
}

function normalizeChatStreamingStore(candidate?: Partial<ChatStreamingStore>): ChatStreamingStore {
  if (!candidate) return createChatStreamingStore()

  const nextStore: ChatStreamingStore = {
    ingressOrders: candidate.ingressOrders instanceof Map ? candidate.ingressOrders : new Map(),
    projectionCheckpoints:
      candidate.projectionCheckpoints instanceof Map ? candidate.projectionCheckpoints : new Map(),
    streamConsumers:
      candidate.streamConsumers instanceof Map ? candidate.streamConsumers : new Map(),
    streamSessions: candidate.streamSessions instanceof Map ? candidate.streamSessions : new Map(),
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

export function getChatStreamProjectionCheckpoint(
  sessionId: string
): ChatStreamProjectionCheckpoint {
  let checkpoint = store.projectionCheckpoints.get(sessionId)
  if (!checkpoint) {
    checkpoint = new ChatStreamProjectionCheckpoint(
      getChatState().sessions.find((session) => session.id === sessionId)?.streamRecoveryCheckpoint
    )
    store.projectionCheckpoints.set(sessionId, checkpoint)
  }
  return checkpoint
}

/** 在真实投影步骤结束后更新游标；异步保存入口在当前 JS 步骤完成后取同一份最新会话。 */
export function publishChatStreamProjectionCheckpoint(sessionId: string): void {
  const checkpoint = getChatStreamProjectionCheckpoint(sessionId).snapshot()
  updateChatSession(sessionId, (session) => ({
    ...session,
    streamRecoveryCheckpoint: checkpoint,
    streamRecoveryPendingState: store.streamSessions.has(sessionId)
      ? session.streamRecoveryPendingState
      : null,
  }))
}

/** 保存快照时带上还没配齐的收尾信号，重启后按同一份状态收尾。 */
export function captureChatStreamRecoveryPendingState(
  sessionId: string
): Nullable<Record<string, unknown>> {
  const pending = store.streamSessions.get(sessionId)
  return pending ? structuredClone({ ...pending }) : null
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
