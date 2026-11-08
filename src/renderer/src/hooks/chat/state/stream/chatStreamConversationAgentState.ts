import { isArray, isPlainObject, toNullable } from '@velaros-ai/velaros/core'

import {
  type ConversationAgentProjection,
  isConversationAgentProjection,
} from '@shared/conversation/ConversationAgent'
import { createCommunicationMessage } from '@shared/conversation/ConversationCommunication'
import { ConversationTextNotice } from '@shared/conversation/ConversationText'
import {
  type ChatMessage,
  type ChatSession,
  type ChatWorkerThread,
} from '@/hooks/chat/runtime/models/chatTypes'
import { assignWorkerThreadNames } from '@/utils/chat/workerThreadIdentity.utils'

import { applyConversationContentToSession } from './chatStreamConversationContentState'
import {
  conversationRunMessageId,
  withoutConversationPreviews,
  withSettledScripts,
} from './chatStreamConversationMessages'

/**
 * 子 Agent 线程：父任务每次派发或续跑一个，按身份原位替换，恢复重放幂等。线程挂在派发它的脚本卡后面，
 * 卡上的标题是任务第一行，点开看任务与回答。
 */
type AgentActivity = ConversationAgentProjection['activity']

interface AgentActivityEntry {
  events: AgentActivity
  messages: ChatMessage[]
}

// 缓存只随消息数组存活；不持有会话索引，也不把 IPC 对象身份当作内容版本。
const agentActivityCache = new WeakMap<
  ChatMessage[],
  {
    context: unknown[]
    entries: Map<string, AgentActivityEntry>
  }
>()

/** 活动是已验证的可移植数据；逐字段比较，不序列化整份历史。 */
function sameActivityValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (isArray(left) && isArray(right))
    return (
      left.length === right.length &&
      left.every((value, index) => sameActivityValue(value, right[index]))
    )
  if (!isPlainObject(left) || !isPlainObject(right)) return false
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) && sameActivityValue(left[key], right[key])
    )
  )
}

export function applyConversationAgentToSession(
  session: ChatSession,
  payload: unknown
): ChatSession {
  if (!isConversationAgentProjection(payload)) return session
  const previous = session.workerThreads.find((item) => item.threadId === payload.id)
  const agentId = payload.agentId
  const history = session.workerThreads.filter((item) => item.agentId === agentId)
  // 续跑会重放同一子会话的旧 run；消息时间属于 run，不属于新建的执行卡。
  const timestamps = new Map<string, number>()
  let prior: Nullable<ChatWorkerThread> = null
  for (const item of history) {
    for (const message of item.messages)
      timestamps.set(
        message.id,
        Math.min(timestamps.get(message.id) ?? Infinity, message.timestamp)
      )
    if (
      item.threadId !== payload.id &&
      item.startedAt < payload.startedAt &&
      (!prior || item.startedAt > prior.startedAt)
    )
      prior = item
  }
  // 按本次激活切开活动，而非只看 run：同一 run 回答追问后仍可产生本次的新回合。
  // 时间来自持久请求；冷水合没有旧 messages 时也不能把旧全文盖成本次派发时间。
  const groups: Array<ConversationAgentProjection['activity']> = [[], []]
  for (const event of payload.activity) {
    const timestamp =
      event.timestamp ??
      timestamps.get(conversationRunMessageId(event.payload.runId)) ??
      payload.startedAt
    groups[timestamp < payload.startedAt ? 0 : 1]!.push({ ...event, timestamp })
  }
  let messages: ChatMessage[] = []
  const cached = previous && agentActivityCache.get(previous.messages)
  const context = [session.id, session.title, session.folderId, payload.startedAt, payload.id]
  const reusable = cached && sameActivityValue(cached.context, context) ? cached : undefined
  const entries = new Map<string, AgentActivityEntry>()
  const historicalIds = new Set<string>()
  for (const [index, events] of groups.entries()) {
    // 父通信和交错运行会改变段的位置，保持原顺序整体归约；连续独立 run 分片复用。
    const buckets = new Map<string, AgentActivity>()
    const seenRuns = new Set<string>()
    let lastRun: string | undefined
    const hasCommunication = events.some((event) => {
      const run = event.payload.runId
      const interleaved = run !== lastRun && seenRuns.has(run)
      seenRuns.add(run)
      lastRun = run
      return interleaved || event.payload.id.startsWith('conversation:communication:')
    })
    for (const event of events) {
      const key = hasCommunication ? 'ordered' : event.payload.runId
      const batch = buckets.get(key)
      if (batch) batch.push(event)
      else buckets.set(key, [event])
    }
    for (const [run, batch] of buckets) {
      const historyKey =
        index === 0
          ? ''
          : hasCommunication
            ? JSON.stringify([...historicalIds])
            : String(historicalIds.has(conversationRunMessageId(run)))
      const key = JSON.stringify([index, hasCommunication, run, historyKey])
      const entry = reusable?.entries.get(key)
      if (entry && sameActivityValue(entry.events, batch)) {
        entries.set(key, entry)
        messages.push(...entry.messages)
        if (index === 0) for (const message of entry.messages) historicalIds.add(message.id)
        continue
      }
      let segment = { ...session, messages: [], workerThreads: [] } as ChatSession
      const times = new Map<string, number>()
      for (const event of batch) {
        const id = conversationRunMessageId(event.payload.runId)
        times.set(id, Math.min(times.get(id) ?? Infinity, event.timestamp!))
        if (
          event.kind === ConversationTextNotice &&
          event.payload.id.startsWith('conversation:communication:')
        ) {
          const fromParent =
            event.payload.id.startsWith('conversation:communication:reply:') ||
            event.payload.id.startsWith('conversation:communication:send:')
          if (!fromParent) continue
          const communication = createCommunicationMessage({
            id: event.payload.id,
            runId: event.payload.runId,
            turnId: event.payload.turnId,
            peerOrigin: {
              relation: 'parent',
              sessionId: session.id,
              title: session.title,
              folderId: session.folderId,
            },
            text: event.payload.text,
            timestamp: event.timestamp!,
          })
          if (event.payload.parentInput?.appliedTurnId) communication.guidanceStatus = 'applied'
          times.set(communication.id, communication.timestamp)
          segment = { ...segment, messages: [...segment.messages, communication] }
        } else {
          // 后续回合已产生内容：父消息位于该回合之前，不再并回旧助手段。
          segment = {
            ...segment,
            messages: segment.messages.map((message) =>
              message.conversationKind === 'run-guidance' &&
              message.id.startsWith('conversation:communication:reply:') &&
              message.runId === event.payload.runId &&
              message.turnId !== event.payload.turnId
                ? { ...message, guidanceStatus: 'applied' as const }
                : message
            ),
          }
          segment = applyConversationContentToSession(segment, { type: 'notice', ...event })
        }
      }
      const projected: ChatMessage[] = []
      for (const message of segment.messages) {
        if (index === 0) historicalIds.add(message.id)
        projected.push({
          ...message,
          id:
            index === 1 && historicalIds.has(message.id)
              ? `${message.id}:activation:${payload.id}`
              : message.id,
          timestamp: times.get(message.id) ?? 0,
        })
      }
      entries.set(key, { events: structuredClone(batch), messages: projected })
      messages.push(...projected)
    }
  }
  // 修正、删除和重排按新序列输出；未变化消息仍保持引用，冷恢复也可安全重建。
  const previousMessages = new Map(previous?.messages.map((message) => [message.id, message]))
  messages = messages.map((message) => {
    const old = previousMessages.get(message.id)
    return old && sameActivityValue(old, message) ? old : message
  })
  if (
    previous &&
    messages.length === previous.messages.length &&
    messages.every((message, index) => message === previous.messages[index])
  )
    messages = previous.messages
  agentActivityCache.set(messages, { context, entries })
  // 只在中断执行的历史确实被续上时沿用标题；已完成后复用 Agent 做新目标仍取新任务标题。
  const resumesInterrupted =
    prior &&
    (prior.status === 'aborted' || prior.status === 'failed') &&
    prior.messages.some((message) => messages.some((item) => item.id === message.id))
  const thread: ChatWorkerThread = {
    threadId: payload.id,
    activationId: payload.id,
    taskId: null,
    nodeId: null,
    title:
      (resumesInterrupted && prior?.title) ||
      previous?.title ||
      payload.task
        .split('\n')
        .find((line) => line.trim())
        ?.trim() ||
      '',
    agentId,
    agentName: toNullable(previous?.agentName),
    roleId: null,
    phase: payload.phase,
    status: payload.status,
    workspaceTarget: null,
    dag: null,
    subagentType: payload.profile,
    mode: null,
    model: toNullable(payload.model ?? previous?.model),
    startedAt: payload.startedAt,
    updatedAt: payload.updatedAt,
    input: payload.task,
    output: payload.answer || null,
    summary: null,
    error: payload.error,
    messages,
  }
  if (payload.anchorId) thread.anchorId = payload.anchorId
  const index = session.workerThreads.findIndex((item) => item.threadId === payload.id)
  return {
    ...session,
    workerThreads: assignWorkerThreadNames(
      index >= 0
        ? session.workerThreads.map((item, position) => (position === index ? thread : item))
        : [...session.workerThreads, thread]
    ),
    updatedAt: Date.now(),
  }
}

/** 同样的恢复：还在跑或等回答的子 Agent 线程不会再有消息，按中断收掉。 */
export function withSettledWorkerThreads(threads: ChatWorkerThread[]): ChatWorkerThread[] {
  return threads.map((thread) => ({
    ...thread,
    status:
      thread.status === 'running' || thread.status === 'awaiting_input' ? 'aborted' : thread.status,
    messages: withoutConversationPreviews(thread.messages).map(withSettledScripts),
  }))
}
