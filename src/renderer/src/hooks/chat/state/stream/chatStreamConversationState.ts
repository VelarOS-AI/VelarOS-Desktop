import type {
  ChatStreamNoticeEvent,
  InteractionBlock,
  ScriptExecutionBlock,
  TextBlock,
  ThinkingBlock,
  WidgetBlock,
} from '@velaros/ipc/protocol'
import {
  isArray,
  isBoolean,
  isEmpty,
  isFiniteNumber,
  isPlainObject,
  isPresent,
  isString,
  isUndefined,
} from '@velaros-ai/core'
import {
  type ConversationAgentProjection,
  ConversationAgentNotice,
  ConversationAgentTextMaxChars,
} from '@shared/conversation/ConversationAgent'
import {
  type ConversationInteractionProjection,
  ConversationInteractionLimits,
  ConversationInteractionNotice,
} from '@shared/conversation/ConversationInteraction'
import { ConversationRequestNotice } from '@shared/conversation/ConversationRequest'
import {
  ConversationRunChangesNotice,
  isConversationRunChangesProjection,
} from '@shared/conversation/ConversationRunChanges'
import {
  type ConversationScriptProjection,
  ConversationScriptNotice,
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
  type ConversationWidgetProjection,
  ConversationWidgetLimits,
  ConversationWidgetNotice,
} from '@shared/conversation/ConversationWidget'
import type { ChatMessage, ChatSession, ChatWorkerThread } from '@hooks/chat'

import { applyConversationRequestToSession } from './chatStreamConversationContext'
import { appendAssistantMessage, createAssistantMessage } from './chatStreamMessage.shared'

type Block = ChatMessage['blocks'][number]

/** 恢复日志里升级前的脚本卡没有 kind（那时只有 execute 建卡）和耗时，其余字段与现在一样。 */
type ReplayedScriptProjection = Omit<ConversationScriptProjection, 'kind' | 'durationMs'> &
  Partial<Pick<ConversationScriptProjection, 'kind' | 'durationMs'>>

const ScriptStatuses = ['writing', 'running', 'succeeded', 'failed', 'cancelled', 'discarded']
const ScriptKinds = ['execute', 'observe']
const CallStatuses = ['pending', 'succeeded', 'failed', 'cancelled']
const CallEffects = ['none', 'committed', 'partial', 'unknown']
const AgentStatuses = ['running', 'awaiting_input', 'completed', 'failed', 'aborted']
const InteractionKinds = ['choice', 'form', 'input', 'confirm', 'danger', 'login', 'capability']
const InteractionStatuses = ['pending', 'answered', 'declined', 'expired']
const InteractionFieldKinds = ['text', 'number', 'boolean', 'choice']

/** 一次运行的全部回合思考、正文、脚本卡与小部件都在这一条助手消息里。 */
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
  const message = session?.messages.find((item) => item.id === conversationRunMessageId(runId))
  return message?.blocks.find(match) as LooseOptional<TextBlock | ThinkingBlock>
}

/** 预览与思考只会变长：比块里现有的字短、又是它前缀的快照已经过时（逐字揭示追上来之前的那一步），不回退。 */
function isStaleSnapshot(current: string, incoming: string): boolean {
  return incoming.length < current.length && current.startsWith(incoming)
}

/** 回合正文：preview 原位更新，accepted 转为正式正文，rejected 撤回还没接纳的预览。 */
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
    if (payload.phase === 'rejected' || !payload.text)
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
  const block: ScriptExecutionBlock = {
    type: 'script-execution',
    id: payload.id,
    kind: payload.kind ?? 'execute',
    turnId: payload.turnId,
    status: payload.status,
    source: payload.source,
    sourceTruncated: payload.sourceTruncated,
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
    error: payload.error,
    durationMs: payload.durationMs ?? null,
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
function applyConversationAgentToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationAgentProjection(payload)) return session
  const thread: ChatWorkerThread = {
    threadId: payload.id,
    activationId: payload.id,
    taskId: null,
    nodeId: null,
    title: payload.task.split('\n').find((line) => line.trim())?.trim() ?? '',
    agentName: null,
    roleId: null,
    phase: null,
    status: payload.status,
    workspaceTarget: null,
    dag: null,
    subagentType: payload.profile,
    mode: null,
    model: null,
    startedAt: payload.startedAt,
    updatedAt: payload.updatedAt,
    input: payload.task,
    output: payload.answer || null,
    summary: null,
    error: payload.error,
    messages: [],
  }
  if (payload.anchorId) thread.anchorId = payload.anchorId
  const index = session.workerThreads.findIndex((item) => item.threadId === payload.id)
  return {
    ...session,
    workerThreads:
      index >= 0
        ? session.workerThreads.map((item, position) => (position === index ? thread : item))
        : [...session.workerThreads, thread],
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

/**
 * 本轮改动：记在这次运行的助手消息上，回答末尾画成改动卡；同一次采集的重放不再改写消息。运行消息不在（这一轮
 * 什么都没画出来）就不记。
 */
function applyConversationRunChangesToSession(session: ChatSession, payload: unknown): ChatSession {
  if (!isConversationRunChangesProjection(payload)) return session
  const { runId, ...runChanges } = payload
  const id = conversationRunMessageId(runId)
  const message = session.messages.find((item) => item.id === id)
  if (!message || message.runChanges?.capturedAt === runChanges.capturedAt) return session
  return {
    ...session,
    messages: session.messages.map((item) => (item.id === id ? { ...item, runChanges } : item)),
    updatedAt: Date.now(),
  }
}

/**
 * 去掉还没被协议接纳的预览：运行消息里标了 preview 的正文块，以及旧版单独成条的预览消息；
 * 块清空的消息整条去掉。运行收尾与重启恢复都经这里。
 */
export function withoutConversationPreviews(messages: ChatMessage[]): ChatMessage[] {
  return messages.flatMap((message) => {
    if (message.id.startsWith('conversation:') && message.id.endsWith(':preview')) return []
    if (!message.blocks.some(isPreviewBlock)) return [message]
    const blocks = message.blocks.filter((block) => !isPreviewBlock(block))
    return isEmpty(blocks) ? [] : [{ ...message, blocks }]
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
  return block.type === 'script-execution' && ['writing', 'running'].includes(block.status)
}

/** 同样的恢复：还在跑或等回答的子 Agent 线程不会再有消息，按中断收掉。 */
export function withSettledWorkerThreads(threads: ChatWorkerThread[]): ChatWorkerThread[] {
  return threads.map((thread) =>
    thread.status === 'running' || thread.status === 'awaiting_input'
      ? { ...thread, status: 'aborted' }
      : thread
  )
}

function isPreviewBlock(block: Block): boolean {
  return block.type === 'text' && !!block.preview
}

function updateRunMessage(
  session: ChatSession,
  runId: string,
  update: (blocks: Block[]) => Block[]
): ChatSession {
  const id = conversationRunMessageId(runId)
  const existing = session.messages.find((message) => message.id === id)
  const blocks = update(existing?.blocks ?? [])
  if (existing?.blocks === blocks) return session
  if (existing && isEmpty(blocks))
    return {
      ...session,
      messages: session.messages.filter((message) => message.id !== id),
      updatedAt: Date.now(),
    }
  if (existing)
    return {
      ...session,
      messages: session.messages.map((message) =>
        message.id === id ? { ...message, blocks } : message
      ),
      updatedAt: Date.now(),
    }
  if (isEmpty(blocks)) return session
  return appendAssistantMessage(session, { ...createAssistantMessage(blocks), id })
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
    !(isUndefined(value.kind) || ScriptKinds.includes(String(value.kind))) ||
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
    !(value.error === null || isString(value.error)) ||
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
      call.input.length <= 2000 &&
      isString(call.output) &&
      call.output.length <= 6000 &&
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
    (value.anchorId === null || isString(value.anchorId)) &&
    isString(value.task) &&
    value.task.length <= ConversationAgentTextMaxChars &&
    isString(value.profile) &&
    AgentStatuses.includes(String(value.status)) &&
    isString(value.answer) &&
    value.answer.length <= ConversationAgentTextMaxChars &&
    (value.error === null || isString(value.error)) &&
    isFiniteNumber(value.startedAt) &&
    isFiniteNumber(value.updatedAt)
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
