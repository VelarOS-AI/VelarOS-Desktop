import {
  type ChatStreamNoticeEvent,
  type InteractionBlock,
  isRunGuidanceMessage,
  type ScriptExecutionBlock,
  type TextBlock,
  type ThinkingBlock,
  type WidgetBlock,
} from '@velaros/ipc/protocol'

import {
  isArray,
  isBoolean,
  isEmpty,
  isFiniteNumber,
  isNull,
  isPlainObject,
  isPresent,
  isString,
  isUndefined,
  toNullable,
} from '@velaros-ai/velaros/core'

import {
  ConversationAgentNotice,
  type ConversationAgentProjection,
  ConversationAgentTextMaxChars,
} from '@shared/conversation/ConversationAgent'
import { createCommunicationMessage } from '@shared/conversation/ConversationCommunication'
import {
  ConversationInteractionLimits,
  ConversationInteractionNotice,
  type ConversationInteractionProjection,
} from '@shared/conversation/ConversationInteraction'
import { ConversationRequestNotice } from '@shared/conversation/ConversationRequest'
import {
  ConversationRunChangesNotice,
  isConversationRunChangesProjection,
} from '@shared/conversation/ConversationRunChanges'
import {
  ConversationScriptNotice,
  ConversationScriptPreviewLimits,
  type ConversationScriptProjection,
  ConversationScriptSourceMaxChars,
} from '@shared/conversation/ConversationScript'
import {
  ConversationTextNotice,
  isConversationTextProjection,
} from '@shared/conversation/ConversationText'
import {
  ConversationThinkingNotice,
  isConversationThinkingProjection,
} from '@shared/conversation/ConversationThinking'
import {
  ConversationTransactionChangesNotice,
  isConversationTransactionProjection,
  transactionChangeKey,
} from '@shared/conversation/ConversationTransactionChanges'
import {
  ConversationWidgetLimits,
  ConversationWidgetNotice,
  type ConversationWidgetProjection,
} from '@shared/conversation/ConversationWidget'
import { type ChatSession } from '@/hooks/chat/runtime/hooks/useChat/index'
import { type ChatMessage, type ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { assignWorkerThreadNames } from '@/utils/chat/workerThreadIdentity.utils'

import { applyConversationRequestToSession } from './chatStreamConversationContext'
import { appendAssistantMessage, createAssistantMessage } from './chatStreamMessage.shared'

type Block = ChatMessage['blocks'][number]

/** 恢复日志里升级前的脚本卡没有 kind（那时只有 execute 建卡）和耗时，其余字段与现在一样。 */
type ReplayedScriptProjection = Omit<ConversationScriptProjection, 'kind' | 'durationMs'> &
  Partial<Pick<ConversationScriptProjection, 'kind' | 'durationMs'>>

const ScriptStatuses = [
  'writing',
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
  'discarded',
]
const ScriptKinds = ['execute', 'observe', 'blobs']
const CallStatuses = ['pending', 'succeeded', 'failed', 'cancelled']
const CallEffects = ['none', 'committed', 'partial', 'unknown']
const AgentStatuses = ['running', 'awaiting_input', 'completed', 'failed', 'aborted']
const InteractionKinds = ['choice', 'form', 'input', 'confirm', 'danger', 'login', 'capability']
const InteractionStatuses = ['pending', 'answered', 'declined', 'expired']
const InteractionFieldKinds = ['text', 'number', 'boolean', 'choice']

/**
 * 一次运行的全部回合思考、正文、脚本卡与小部件都在这一条助手消息里；运行中补充的话被纳入之后另起一段（见
 * runSegmentIndexes）。
 */
function conversationRunMessageId(runId: string): string {
  return `conversation:run:${runId}`
}

/**
 * 产品消息写进会话：脚本卡、交互卡、小部件、子 Agent 线程、回合思考与正文、封存请求、本轮改动。别的种类只会
 * 出现在升级前留下的恢复日志里，当前运行时不再产生，重放时忽略。
 */
export function applyNoticeToSession(
  session: ChatSession,
  event: ChatStreamNoticeEvent
): ChatSession {
  switch (event.kind) {
    case ConversationScriptNotice:
      return applyConversationScriptToSession(session, event.payload)
    case ConversationAgentNotice:
      return applyConversationAgentToSession(session, event.payload)
    case ConversationWidgetNotice:
      return applyConversationWidgetToSession(session, event.payload)
    case ConversationInteractionNotice:
      return applyConversationInteractionToSession(session, event.payload)
    case ConversationTextNotice:
      return applyConversationTextToSession(session, event.payload)
    case ConversationThinkingNotice:
      return applyConversationThinkingToSession(session, event.payload)
    case ConversationRequestNotice:
      return applyConversationRequestToSession(session, event.payload)
    case ConversationTransactionChangesNotice:
      return applyConversationTransactionToSession(session, event.payload)
    case ConversationRunChangesNotice:
      return applyConversationRunChangesToSession(session, event.payload)
    default:
      return session
  }
}

/**
 * 这条正文或思考通知对应的块此刻在会话里的字；块还没有时返回 undefined。起搏器逐字揭示时从这里
 * 接着吐，不把界面上已有的字再吐一遍。
 */
export function conversationNoticeText(
  session: LooseOptional<ChatSession>,
  event: ChatStreamNoticeEvent
): LooseOptional<string> {
  const payload = event.payload
  if (event.kind === ConversationTextNotice && isConversationTextProjection(payload))
    return findRunBlock(
      session,
      payload.runId,
      (block) => block.type === 'text' && block.segmentId === payload.id
    )?.text
  if (event.kind === ConversationThinkingNotice && isConversationThinkingProjection(payload))
    return findRunBlock(
      session,
      payload.runId,
      (block) => block.type === 'thinking' && block.streamId === payload.id
    )?.text
  return undefined
}

function findRunBlock(
  session: LooseOptional<ChatSession>,
  runId: string,
  match: (block: Block) => boolean
): LooseOptional<TextBlock | ThinkingBlock> {
  const messages = session?.messages ?? []
  return runSegmentIndexes(messages, runId)
    .flatMap((index) => messages[index]?.blocks ?? [])
    .find(match) as LooseOptional<TextBlock | ThinkingBlock>
}

/** 预览与思考只会变长：比块里现有的字短、又是它前缀的快照已经过时（逐字揭示追上来之前的那一步），不回退。 */
function isStaleSnapshot(current: string, incoming: string): boolean {
  return incoming.length < current.length && current.startsWith(incoming)
}

/** 回合正文独立于工具接纳：preview 原位更新，结束或工具拒绝时均保留已生成正文。 */
function applyConversationTextToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationTextProjection(payload)) return session
  return updateRunMessage(session, payload.runId, (blocks) => {
    const current = blocks.find(
      (block): block is TextBlock => block.type === 'text' && block.segmentId === payload.id
    )
    const index = current ? blocks.indexOf(current) : -1
    if (payload.phase === 'preview' && current && !current.preview) return blocks
    if (payload.phase === 'preview' && current && isStaleSnapshot(current.text, payload.text))
      return blocks
    if (payload.phase === 'rejected') {
      if (current && !current.preview) return blocks
      const rejectedText = payload.text || current?.text
      if (!rejectedText) return blocks
      const rejected: TextBlock = {
        type: 'text',
        text: rejectedText,
        segmentId: payload.id,
        turnId: payload.turnId,
      }
      return current ? replaceAt(blocks, index, rejected) : [...blocks, rejected]
    }
    if (!payload.text)
      return current?.preview ? blocks.filter((_, position) => position !== index) : blocks
    const next: TextBlock = {
      type: 'text',
      text: payload.text,
      segmentId: payload.id,
      turnId: payload.turnId,
    }
    if (payload.phase === 'preview') next.preview = true
    return current ? replaceAt(blocks, index, next) : [...blocks, next]
  })
}

/**
 * 回合思考：同一回合的思考整段原位替换，恢复重放幂等；这一回合的响应作废时撤掉。思考变长后旧的译文
 * 对不上，一并去掉，结束后按需重新翻译。
 */
function applyConversationThinkingToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationThinkingProjection(payload)) return session
  return updateRunMessage(session, payload.runId, (blocks) => {
    const index = blocks.findIndex(
      (block) => block.type === 'thinking' && block.streamId === payload.id
    )
    if (payload.phase === 'rejected' || !payload.text)
      return index < 0 ? blocks : blocks.filter((_, position) => position !== index)
    const current = index >= 0 ? (blocks[index] as ThinkingBlock).text : undefined
    if (current === payload.text || (current && isStaleSnapshot(current, payload.text)))
      return blocks
    const next: ThinkingBlock = { type: 'thinking', text: payload.text, streamId: payload.id }
    return index >= 0 ? replaceAt(blocks, index, next) : [...blocks, next]
  })
}

/** 脚本卡：同一张卡的编写、执行与结果按 id 原位替换，恢复重放幂等；被撤回的卡移除。 */
function applyConversationScriptToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationScriptProjection(payload)) return session
  if (payload.status === 'discarded')
    return updateRunMessage(session, payload.runId, (blocks) => {
      const index = blocks.findIndex(
        (item) => item.type === 'script-execution' && item.id === payload.id
      )
      return index < 0 ? blocks : blocks.filter((_, position) => position !== index)
    })
  const {
    id,
    turnId,
    status,
    source,
    sourceTruncated,
    processOutput,
    processOutputTruncated,
    error,
  } = payload
  const block: ScriptExecutionBlock = {
    type: 'script-execution',
    id,
    kind: payload.kind ?? 'execute',
    language: payload.language,
    blobName: payload.blobName,
    startedAt: payload.startedAt,
    turnId,
    status,
    source,
    sourceTruncated,
    processOutput,
    processOutputTruncated,
    calls: payload.calls.map((call) => ({
      module: call.moduleId,
      operation: call.operation,
      status: call.status,
      effect: call.effect,
      input: call.input,
      output: call.output,
      inputTruncated: call.inputTruncated,
      outputTruncated: call.outputTruncated,
    })),
    error,
    durationMs: toNullable(payload.durationMs),
  }
  return updateRunMessage(session, payload.runId, (blocks) => {
    const index = blocks.findIndex(
      (item) => item.type === 'script-execution' && item.id === payload.id
    )
    return index >= 0 ? replaceAt(blocks, index, block) : [...blocks, block]
  })
}

/**
 * 子 Agent 线程：父任务每次派发或续跑一个，按身份原位替换，恢复重放幂等。线程挂在派发它的脚本卡后面，
 * 卡上的标题是任务第一行，点开看任务与回答。
 */
type AgentActivity = NonNullable<ConversationAgentProjection['activity']>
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

function applyConversationAgentToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationAgentProjection(payload)) return session
  const previous = session.workerThreads.find((item) => item.threadId === payload.id)
  const agentId = payload.agentId ?? previous?.agentId
  const history = session.workerThreads.filter((item) =>
    agentId ? item.agentId === agentId : item === previous
  )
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
  const groups: Array<NonNullable<ConversationAgentProjection['activity']>> = [[], []]
  for (const event of payload.activity ?? []) {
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
              title: fromParent ? session.title : payload.task.split('\n')[0] || payload.profile,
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
          segment = applyNoticeToSession(segment, { type: 'notice', ...event })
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
    phase: toNullable(payload.phase),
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

/** 小部件：按交来的先后接在运行消息后面，同一个小部件的重放原位替换。 */
function applyConversationWidgetToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationWidgetProjection(payload)) return session
  const block: WidgetBlock = {
    type: 'widget',
    id: payload.id,
    title: payload.title,
    code: payload.code,
    height: payload.height,
  }
  return updateRunMessage(session, payload.runId, (blocks) => {
    const index = blocks.findIndex((item) => item.type === 'widget' && item.id === payload.id)
    return index >= 0 ? replaceAt(blocks, index, block) : [...blocks, block]
  })
}

/** 交互卡：请求到达时接在运行消息后面；回答、跳过或失效时按请求身份原位替换，恢复重放幂等。 */
function applyConversationInteractionToSession(
  session: ChatSession,
  payload: unknown
): ChatSession {
  if (!isConversationInteractionProjection(payload)) return session
  const { runId, ...card } = payload
  const block: InteractionBlock = { type: 'interaction', ...card }
  return updateRunMessage(session, runId, (blocks) => {
    const index = blocks.findIndex((item) => item.type === 'interaction' && item.id === card.id)
    return index >= 0 ? replaceAt(blocks, index, block) : [...blocks, block]
  })
}

/** 独立提交事实：没有正文也建消息，按运行、根、事务及生命周期去重。 */
function applyConversationTransactionToSession(
  session: ChatSession,
  payload: unknown
): ChatSession {
  if (!isConversationTransactionProjection(payload)) return session
  const { runId, ...change } = payload
  const indexes = runSegmentIndexes(session.messages, runId)
  const last = indexes.at(-1)
  if (isUndefined(last))
    return appendAssistantMessage(session, {
      ...createAssistantMessage([]),
      id: conversationRunMessageId(runId),
      transactionChanges: [change],
    })
  if (
    indexes.some((index) =>
      session.messages[index]?.transactionChanges?.some(
        (item) => transactionChangeKey(item) === transactionChangeKey(change)
      )
    )
  )
    return session
  return {
    ...session,
    messages: session.messages.map((item, index) =>
      index === last
        ? { ...item, transactionChanges: [...(item.transactionChanges ?? []), change] }
        : item
    ),
    updatedAt: Date.now(),
  }
}

/**
 * 本轮改动：记在这次运行的最后一段上，回答末尾画成改动卡；同一次采集的重放不再改写消息。运行消息不在（这一轮
 * 什么都没画出来）就不记。
 */
function applyConversationRunChangesToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationRunChangesProjection(payload)) return session
  const { runId, ...runChanges } = payload
  const last = runSegmentIndexes(session.messages, runId).at(-1)
  if (isUndefined(last) || session.messages[last]?.runChanges?.capturedAt === runChanges.capturedAt)
    return session
  return {
    ...session,
    messages: session.messages.map((item, index) =>
      index === last ? { ...item, runChanges } : item
    ),
    updatedAt: Date.now(),
  }
}

/**
 * 去掉还没被协议接纳的预览：运行消息里标了 preview 的正文块，以及旧版单独成条的预览消息；
 * 块清空的消息整条去掉。运行收尾与重启恢复都经这里。
 */
export function withoutConversationPreviews(messages: ChatMessage[]): ChatMessage[] {
  return messages.flatMap((message) => {
    if (
      message.id.startsWith('conversation:') &&
      message.id.endsWith(':preview') &&
      !message.transactionChanges?.length
    )
      return []
    if (!message.blocks.some(isPreviewBlock)) return [message]
    const blocks = message.blocks.filter((block) => !isPreviewBlock(block))
    return isEmpty(blocks) && !message.transactionChanges?.length ? [] : [{ ...message, blocks }]
  })
}

/** 上次停在运行中的会话恢复时，编写中或执行中的脚本卡不会再有消息，按取消收掉。 */
export function withSettledScripts(message: ChatMessage): ChatMessage {
  if (!message.blocks.some(isUnsettledScript)) return message
  return {
    ...message,
    blocks: message.blocks.map((block) =>
      isUnsettledScript(block) ? { ...block, status: 'cancelled' } : block
    ),
  }
}

function isUnsettledScript(block: Block): block is ScriptExecutionBlock {
  return (
    block.type === 'script-execution' && ['writing', 'queued', 'running'].includes(block.status)
  )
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

function isPreviewBlock(block: Block): boolean {
  return block.type === 'text' && !!block.preview
}

/**
 * 一次运行在会话里的各段：头一段的 id 是 conversation:run:<runId>；运行中补充的话被纳入之后，模型接着写的
 * 另起一段排在那句话下面，id 后面接那句话的 id。
 */
function runSegmentIndexes(messages: readonly ChatMessage[], runId: string): number[] {
  const id = conversationRunMessageId(runId)
  return messages.flatMap((message, index) =>
    message.id === id || message.id.startsWith(`${id}:`) ? [index] : []
  )
}

/**
 * 新块接在哪：运行最后一段下面紧跟的补充消息里有已纳入的，模型是看过那句话才接着写的，新块另起一段排在最后一条
 * 已纳入的下面；还没纳入的留在底下等。否则接进最后一段。
 */
function resolveRunTail(
  messages: readonly ChatMessage[],
  last: number
): { segment: number } | { after: ChatMessage; position: number } {
  let tail: { segment: number } | { after: ChatMessage; position: number } = { segment: last }
  for (let position = last + 1; position < messages.length; position += 1) {
    const message = messages[position]
    if (!message || (!isRunGuidanceMessage(message) && !message.peerOrigin)) break
    if (
      (message.peerOrigin && message.peerOrigin.relation !== 'parent') ||
      message.guidanceStatus === 'applied'
    )
      tail = { after: message, position }
  }
  return tail
}

function sameBlocks(current: readonly Block[], next: readonly Block[]): boolean {
  return current.length === next.length && current.every((block, index) => block === next[index])
}

/**
 * 按运行改块：各段的块连成一串交给 update。原有的块（原样的、原位替换的）回到它原来那一段，删掉的从那一段里去掉，
 * 新块接到运行的尾巴上（见 resolveRunTail）；块清空的段整条去掉。
 */
function updateRunMessage(
  session: ChatSession,
  runId: string,
  update: (blocks: Block[]) => Block[]
): ChatSession {
  const segments = runSegmentIndexes(session.messages, runId)
  const current = segments.flatMap((index) => session.messages[index]?.blocks ?? [])
  const blocks = update(current)
  if (blocks === current) return session
  const last = segments.at(-1)
  if (isUndefined(last)) {
    if (isEmpty(blocks)) return session
    return appendAssistantMessage(session, {
      ...createAssistantMessage(blocks),
      id: conversationRunMessageId(runId),
    })
  }

  const owner = new Map<Block, number>()
  for (const index of segments)
    for (const block of session.messages[index]?.blocks ?? []) owner.set(block, index)
  const placed = new Map<number, Block[]>(segments.map((index) => [index, []]))
  const added: Block[] = []
  const sameLength = blocks.length === current.length
  blocks.forEach((block, position) => {
    const replaced = current[position]
    // 原位替换：串长不变，新块归到被它换掉的那一块所在的段
    const index = owner.get(block) ?? (sameLength && replaced ? owner.get(replaced) : undefined)
    if (isUndefined(index)) added.push(block)
    else placed.get(index)?.push(block)
  })

  const tail = isEmpty(added) ? null : resolveRunTail(session.messages, last)
  const messages: ChatMessage[] = []
  session.messages.forEach((message, index) => {
    const kept = placed.get(index)
    let next = kept && !sameBlocks(message.blocks, kept) ? { ...message, blocks: kept } : message
    if (tail && 'segment' in tail && tail.segment === index)
      next = { ...next, blocks: [...next.blocks, ...added] }
    if (!kept || !isEmpty(next.blocks) || next.transactionChanges?.length) messages.push(next)
    if (tail && 'after' in tail && tail.position === index) {
      const scope = session.messages[last]
      messages.push({
        ...createAssistantMessage(added, { runId: scope?.runId, turnId: scope?.turnId }),
        id: `${conversationRunMessageId(runId)}:${tail.after.id}`,
      })
    }
  })
  return { ...session, messages, updatedAt: Date.now() }
}

function replaceAt(blocks: Block[], index: number, block: Block): Block[] {
  return blocks.map((item, position) => (position === index ? block : item))
}

/** 只接受形状完整、正文有界的脚本卡投影，未知内容不能修改消息。 */
function isConversationScriptProjection(value: unknown): value is ReplayedScriptProjection {
  if (
    !isPlainObject(value) ||
    !isString(value.id) ||
    !value.id.startsWith('conversation:script:') ||
    !(isUndefined(value.language) || value.language === 'node' || value.language === 'shell') ||
    !(isUndefined(value.kind) || ScriptKinds.includes(String(value.kind))) ||
    !(isUndefined(value.startedAt) || (isFiniteNumber(value.startedAt) && value.startedAt >= 0)) ||
    !(
      !isPresent(value.durationMs) ||
      (isFiniteNumber(value.durationMs) && value.durationMs >= 0)
    ) ||
    !isString(value.runId) ||
    !isString(value.turnId) ||
    !ScriptStatuses.includes(String(value.status)) ||
    !isString(value.source) ||
    value.source.length > ConversationScriptSourceMaxChars ||
    !isBoolean(value.sourceTruncated) ||
    !(
      isUndefined(value.processOutput) ||
      (isString(value.processOutput) &&
        value.processOutput.length <= ConversationScriptPreviewLimits.output)
    ) ||
    !(isUndefined(value.processOutputTruncated) || isBoolean(value.processOutputTruncated)) ||
    !(isNull(value.error) || isString(value.error)) ||
    !isArray(value.calls)
  )
    return false
  return value.calls.every(
    (call) =>
      isPlainObject(call) &&
      isString(call.moduleId) &&
      isString(call.operation) &&
      CallStatuses.includes(String(call.status)) &&
      CallEffects.includes(String(call.effect)) &&
      isString(call.input) &&
      call.input.length <= ConversationScriptPreviewLimits.input &&
      isString(call.output) &&
      call.output.length <= ConversationScriptPreviewLimits.output &&
      isBoolean(call.inputTruncated) &&
      isBoolean(call.outputTruncated)
  )
}

/** 只接受形状完整、正文有界的子 Agent 线程投影。 */
function isConversationAgentProjection(value: unknown): value is ConversationAgentProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    value.id.startsWith('conversation:agent:') &&
    (isUndefined(value.agentId) || isString(value.agentId)) &&
    (isNull(value.anchorId) || isString(value.anchorId)) &&
    isString(value.task) &&
    value.task.length <= ConversationAgentTextMaxChars &&
    isString(value.profile) &&
    (isUndefined(value.model) || isString(value.model)) &&
    (isUndefined(value.phase) ||
      ['researching', 'executing', 'synthesizing', 'verifying', 'requesting-model'].includes(
        String(value.phase)
      )) &&
    AgentStatuses.includes(String(value.status)) &&
    isString(value.answer) &&
    value.answer.length <= ConversationAgentTextMaxChars &&
    (isNull(value.error) || isString(value.error)) &&
    isFiniteNumber(value.startedAt) &&
    isFiniteNumber(value.updatedAt) &&
    (isUndefined(value.activity) ||
      (isArray(value.activity) &&
        value.activity.every(
          (event) =>
            isPlainObject(event) &&
            (isUndefined(event.timestamp) ||
              (isFiniteNumber(event.timestamp) && event.timestamp >= 0)) &&
            ((event.kind === ConversationScriptNotice &&
              isConversationScriptProjection(event.payload)) ||
              (event.kind === ConversationTextNotice &&
                isConversationTextProjection(event.payload)) ||
              (event.kind === ConversationThinkingNotice &&
                isConversationThinkingProjection(event.payload)))
        )))
  )
}

/** 只接受形状完整、长度与高度都在约定里的小部件。 */
function isConversationWidgetProjection(value: unknown): value is ConversationWidgetProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.runId) &&
    isString(value.title) &&
    value.title.length <= ConversationWidgetLimits.titleChars &&
    isString(value.code) &&
    value.code.length <= ConversationWidgetLimits.codeChars &&
    isFiniteNumber(value.height) &&
    value.height >= ConversationWidgetLimits.minHeight &&
    value.height <= ConversationWidgetLimits.maxHeight
  )
}

/** 只接受种类、状态已知，说明与回答都在约定长度里的交互卡。 */
function isConversationInteractionProjection(
  value: unknown
): value is ConversationInteractionProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    isString(value.runId) &&
    InteractionKinds.includes(String(value.kind)) &&
    InteractionStatuses.includes(String(value.status)) &&
    isString(value.message) &&
    value.message.length <= ConversationInteractionLimits.messageChars &&
    (isUndefined(value.options) || isInteractionOptions(value.options)) &&
    (isUndefined(value.fields) ||
      (isArray(value.fields) &&
        value.fields.every(
          (field) =>
            isPlainObject(field) &&
            isString(field.id) &&
            isString(field.label) &&
            InteractionFieldKinds.includes(String(field.kind)) &&
            (isUndefined(field.options) || isInteractionOptions(field.options))
        ))) &&
    (isUndefined(value.operation) ||
      (isPlainObject(value.operation) && isString(value.operation.label))) &&
    (isUndefined(value.answer) || isPlainObject(value.answer))
  )
}

function isInteractionOptions(value: unknown): boolean {
  return (
    isArray(value) &&
    value.every((option) => isPlainObject(option) && isString(option.id) && isString(option.label))
  )
}
