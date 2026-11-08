import {
  type StreamToolResultEffects,
  type StreamUsageTelemetryPayload,
  type ToolCallBlock,
  type UserActionCard,
  type UserActionCardAction,
} from '@velaros/ipc/protocol'

import type {
  ConversationMessageRunMarker,
  ConversationRuntimeView,
  ConversationWorkerThread,
} from '@velaros-ai/ui/conversation'
import type {
  ChatMessage as ConversationChatMessage,
  ChatProviderId as ConversationChatProviderId,
  ContentBlock as ConversationContentBlock,
  StreamToolResultEffects as ConversationToolResultEffects,
  TeamExecutionPhase as ConversationTeamExecutionPhase,
  ToolCallBlock as ConversationToolCallBlock,
  UserActionCard as ConversationUserActionCard,
  UserActionCardAction as ConversationUserActionCardAction,
  UserActionCardActionIcon as ConversationUserActionCardActionIcon,
  UserActionCardIcon as ConversationUserActionCardIcon,
} from '@velaros-ai/ui/conversation/contracts'
import { isArray, isBlank, isString, toNullable } from '@velaros-ai/velaros/core'
import type { ChatProviderId as ModelChatProviderId } from '@velaros-ai/velaros/model/contracts'

import {
  type ConversationRunChanges,
  isConversationRunChanges,
} from '@shared/conversation/ConversationRunChanges'
import type {
  ProductConversationContentBlock,
  ProductConversationMessage,
} from '@shared/conversation/ProductConversation'
import type {
  ChatMessageRunMarker,
  ChatRuntimeState,
  ChatWorkerThread,
} from '@/hooks/chat/runtime/models/chatTypes'
import { type ChatUsageRecords, usageLedgerPage } from '@/hooks/chat/state/session/chatUsageLedger'

import { projectScriptExecutionBlockForUi } from './scriptExecutionProjection'

/**
 * 宿主会话到 UI 契约的单向展示投影。不变消息与线程按引用缓存。
 * 展示组件直接消费投影，不能用有损还原的数据重建领域状态。
 * 截图槽仍使用块级适配；流起搏器通过自己的来源索引找回原始事件。
 */

const ConversationTeamExecutionPhases = new Set<ConversationTeamExecutionPhase>([
  'creating-task',
  'collecting-context',
  'preparing-tools',
  'building-prompt',
  'requesting-model',
  'preparing',
  'understanding',
  'planning',
  'researching',
  'executing',
  'executing-tool',
  'waiting-user-browser',
  'capturing-browser-screenshot',
  'verifying',
  'synthesizing',
  'waiting-confirmation',
  'completed',
])

const ConversationMessageKinds = new Set<NonNullable<ConversationChatMessage['conversationKind']>>([
  'turn-input',
  'run-guidance',
  'interaction-reply',
  'system-notice',
  'assistant-output',
])

function projectConversationMessageKind(
  value: ProductConversationMessage['conversationKind']
): ConversationChatMessage['conversationKind'] {
  return value && ConversationMessageKinds.has(value) ? value : undefined
}

const ConversationRoleIds = new Set<NonNullable<ConversationWorkerThread['roleId']>>([
  'chat',
  'operator',
  'architect',
  'coder',
  'browser',
  'primary-agent',
])

const ConversationUserActionCardIcons = new Set<ConversationUserActionCardIcon>([
  'info',
  'warning',
  'success',
  'danger',
  'plugin',
  'plan',
  'target',
  'tool',
  'workspace',
  'memory',
])

const ConversationUserActionCardActionIcons = new Set<ConversationUserActionCardActionIcon>([
  'confirm',
  'plugin',
  'plan',
  'target',
  'open',
  'send',
  'reject',
  'input',
  'tool',
  'workspace',
  'memory',
])

function isConversationChatProviderId(value: unknown): value is ConversationChatProviderId {
  return isString(value) && !isBlank(value)
}

export function projectModelChatProviderId(value: unknown): Nullable<ModelChatProviderId> {
  if (!isString(value) || isBlank(value)) return null
  return value as ModelChatProviderId
}

function isConversationTeamExecutionPhase(value: string): value is ConversationTeamExecutionPhase {
  return ConversationTeamExecutionPhases.has(value as ConversationTeamExecutionPhase)
}

function isConversationRoleId(
  value: string
): value is NonNullable<ConversationWorkerThread['roleId']> {
  return ConversationRoleIds.has(value as NonNullable<ConversationWorkerThread['roleId']>)
}

function isConversationUserActionCardIcon(value: string): value is ConversationUserActionCardIcon {
  return ConversationUserActionCardIcons.has(value as ConversationUserActionCardIcon)
}

function isConversationUserActionCardActionIcon(
  value: string
): value is ConversationUserActionCardActionIcon {
  return ConversationUserActionCardActionIcons.has(value as ConversationUserActionCardActionIcon)
}

function projectUserActionCardActionForUi(
  action: UserActionCardAction
): ConversationUserActionCardAction {
  const icon =
    action.icon && isConversationUserActionCardActionIcon(action.icon) ? action.icon : undefined
  const shared = {
    label: action.label,
    completedLabel: action.completedLabel,
    icon,
    completedDescription: action.completedDescription,
    disableAfterClick: action.disableAfterClick,
  }

  switch (action.kind) {
    case 'reject':
      return { ...shared, kind: action.kind, input: action.input }
    case 'submit_input':
      return { ...shared, kind: action.kind, input: action.input }
    case 'submit_form':
    case 'acknowledge':
      return { ...shared, kind: action.kind }
  }
}

export function projectUserActionCardForConversationUi(
  card: UserActionCard
): ConversationUserActionCard {
  return {
    id: card.id,
    title: card.title,
    description: card.description,
    tone: card.tone,
    icon: isConversationUserActionCardIcon(card.icon) ? card.icon : 'info',
    blocking: card.blocking,
    actions: card.actions.map(projectUserActionCardActionForUi),
    artifact: card.artifact,
    form: card.form,
    timeoutMs: card.timeoutMs,
    createdAt: card.createdAt,
  }
}

function projectToolResultEffectsForConversationUi(
  effects?: StreamToolResultEffects
): ConversationToolResultEffects | undefined {
  if (!effects) return undefined

  return {
    workspaceRefresh: effects.contextInvalidated,
    fileChanged: effects.resourceChanged,
    workspaceMutated: effects.resourceChanged,
    changedRoot: effects.changedResourceId,
  }
}

function projectToolCallBlockForConversationUi(block: ToolCallBlock): ConversationToolCallBlock {
  return {
    type: block.type,
    toolCallId: block.toolCallId,
    toolName: block.toolName,
    args: block.args,
    result: block.result,
    serializedResult: block.serializedResult,
    resultStoredInWorkspace: block.resultStoredExternally,
    error: block.error,
    isRunning: block.isRunning,
    startedAt: block.startedAt,
    finishedAt: block.finishedAt,
    progress: block.progress,
    title: block.title,
    metadata: block.metadata,
    effects: projectToolResultEffectsForConversationUi(block.effects),
    modelImage: block.modelImage,
  }
}

// 会话块不可变更新：正文逐字变化时复用历史执行卡，避免重复解析源码和调用结果。
const ProjectedConversationBlocks = new WeakMap<
  ProductConversationContentBlock,
  ConversationContentBlock
>()

function projectProductConversationBlockForUi(
  block: ProductConversationContentBlock
): ConversationContentBlock {
  const cached = ProjectedConversationBlocks.get(block)
  if (cached) return cached
  const projected = buildProductConversationBlockForUi(block)
  ProjectedConversationBlocks.set(block, projected)
  return projected
}

function buildProductConversationBlockForUi(
  block: ProductConversationContentBlock
): ConversationContentBlock {
  switch (block.type) {
    case 'tool-call':
      return projectToolCallBlockForConversationUi(block)
    case 'assistant-generated-file':
      return {
        ...block,
        storedInWorkspace: block.storedExternally,
      }
    case 'script-execution':
      return projectScriptExecutionBlockForUi(block)
    case 'text':
    case 'thinking':
    case 'interaction':
    case 'widget':
    case 'assistant-source':
      return block
  }

  throw new TypeError(
    `Unsupported conversation block: ${String((block as { type?: unknown }).type)}`
  )
}

/**
 * 投影按源消息对象缓存：会话状态按不可变方式更新，没变的消息沿用同一个投影对象。消息气泡按
 * 引用判等——每次重建会话视图都新建投影，会让整段对话随每个 token 重画一遍。
 */
const ProjectedConversationMessages = new WeakMap<
  ProductConversationMessage,
  ConversationChatMessage
>()

/**
 * 界面消息投影自的那条产品消息上记的本轮改动。改动卡由会话 UI 的宿主槽位画，槽位只拿得到界面消息，而本轮改动
 * 不进界面契约：投影时按界面消息记下（随盘读回的外来数据先过校验），卡片按引用取，不用再回会话仓库里找。
 */
const RunChangesByConversationMessage = new WeakMap<
  ConversationChatMessage,
  ConversationRunChanges
>()

export function projectProductConversationMessageForUi(
  message: ProductConversationMessage
): ConversationChatMessage {
  const cached = ProjectedConversationMessages.get(message)
  if (cached) return cached
  const projected = buildConversationMessageForUi(message)
  ProjectedConversationMessages.set(message, projected)
  if (isConversationRunChanges(message.runChanges))
    RunChangesByConversationMessage.set(projected, message.runChanges)
  return projected
}

/** 这条界面消息所在运行的本轮改动；不是运行消息、这一轮没有改动或记录读不懂时为 null。 */
export function conversationMessageRunChanges(
  message: ConversationChatMessage
): Nullable<ConversationRunChanges> {
  return toNullable(RunChangesByConversationMessage.get(message))
}

const PeerMessageFooters = [
  '（这是同一个对话里的另一个会话交来的活，不是用户本人说的。它在等你这一轮的回答：你这一轮说的话会原样交回给它，做完把结果说清楚。）',
  '（这条消息来自同一个对话里的另一个会话，不是用户本人。要回话用 velaros:sessions 的 tell 回给它。）',
]
function peerMessageDisplayText(text: string): string {
  for (const footer of PeerMessageFooters) {
    if (text.endsWith(footer)) return text.slice(0, -footer.length).trimEnd()
  }
  return text
}

function buildConversationMessageForUi(
  message: ProductConversationMessage
): ConversationChatMessage {
  return {
    id: message.id,
    role: message.role,
    conversationKind: projectConversationMessageKind(message.conversationKind),
    runId: message.runId,
    turnId: message.turnId,
    blocks: message.blocks.map((block) =>
      projectProductConversationBlockForUi(
        message.peerOrigin && block.type === 'text'
          ? { ...block, text: peerMessageDisplayText(block.text) }
          : block
      )
    ),
    attachments: message.attachments,
    browserElementSelections: message.browserElementSelections,
    serialized: message.serialized,
    serializedStoredInWorkspace: message.serializedStoredExternally,
    guidanceStatus: message.guidanceStatus,
    // 同伴归属随投影出门：UI 靠它显示「这条不是用户说的，是同组另一条会话投来的」署名。
    // 本投影是逐字段的，漏一格就等于该字段在界面上根本不存在。
    peerOrigin: message.peerOrigin,
    timestamp: message.timestamp,
  }
}

export function projectProductConversationMessagesForUi(
  messages: readonly ProductConversationMessage[]
): ConversationChatMessage[] {
  return messages.map(projectProductConversationMessageForUi)
}

function restoreConversationToolCallBlockForProduct(
  block: ConversationToolCallBlock
): ToolCallBlock {
  return {
    type: block.type,
    toolCallId: block.toolCallId,
    toolName: block.toolName,
    args: block.args,
    categoryId: block.categoryId,
    result: block.result,
    serializedResult: block.serializedResult,
    resultStoredExternally: block.resultStoredInWorkspace,
    error: block.error,
    isRunning: block.isRunning,
    startedAt: block.startedAt,
    finishedAt: block.finishedAt,
    progress: block.progress,
    title: block.title,
    metadata: block.metadata,
    effects: block.effects
      ? {
          contextInvalidated: block.effects.workspaceRefresh,
          resourceChanged: block.effects.fileChanged ?? block.effects.workspaceMutated,
          changedResourceId: block.effects.changedRoot,
        }
      : undefined,
    modelImage: block.modelImage,
  }
}

export function restoreConversationBlockForProduct(
  block: ConversationContentBlock
): ProductConversationContentBlock {
  switch (block.type) {
    case 'tool-call':
      return restoreConversationToolCallBlockForProduct(block)
    case 'assistant-generated-file':
      return {
        ...block,
        storedExternally: block.storedInWorkspace,
      }
    // 回合身份在投影时已经丢了；逆投影只给宿主件渲染用。
    case 'script-execution':
      return {
        type: block.type,
        id: block.id,
        kind: block.kind,
        turnId: '',
        status: block.status,
        startedAt: block.startedAt,
        source: block.source,
        sourceTruncated: block.sourceTruncated,
        calls: block.calls,
        error: toNullable(block.error),
        durationMs: block.durationMs,
      }
    case 'text':
    case 'thinking':
    case 'interaction':
    case 'widget':
    case 'assistant-source':
      return block
  }

  throw new TypeError(
    `Unsupported conversation block: ${String((block as { type?: unknown }).type)}`
  )
}

export function projectConversationMessageRunMarkerForUi(
  marker: ChatMessageRunMarker
): ConversationMessageRunMarker {
  return {
    messageId: marker.messageId,
    status: marker.status,
    detail: marker.detail,
    turnCount: marker.turnCount,
    turnKind: marker.turnKind,
    startedAt: marker.startedAt,
    durationMs: marker.durationMs,
    goalMode: marker.goalMode,
    goalStatus: marker.goalStatus,
    timestamp: marker.timestamp,
  }
}

/** 不变线程共享投影，单个子任务更新不重建其他线程的消息数组。 */
const ProjectedWorkerThreads = new WeakMap<ChatWorkerThread, ConversationWorkerThread>()

export function projectConversationWorkerThreadForUi(
  thread: ChatWorkerThread
): ConversationWorkerThread {
  const cached = ProjectedWorkerThreads.get(thread)
  if (cached) return cached
  const projected: ConversationWorkerThread = {
    threadId: thread.threadId,
    activationId: thread.activationId,
    anchorId: thread.anchorId,
    taskId: thread.taskId,
    nodeId: thread.nodeId,
    title: thread.title,
    agentName: thread.agentName,
    customAgentName: null,
    roleId: thread.roleId && isConversationRoleId(thread.roleId) ? thread.roleId : null,
    phase: thread.phase && isConversationTeamExecutionPhase(thread.phase) ? thread.phase : null,
    status: thread.status,
    workspaceTarget: thread.workspaceTarget,
    dag: thread.dag,
    subagentType: thread.subagentType,
    mode: thread.mode,
    model: thread.model,
    startedAt: thread.startedAt,
    updatedAt: thread.updatedAt,
    input: thread.input,
    output: thread.output,
    summary: thread.summary,
    error: thread.error,
    messages: projectProductConversationMessagesForUi(thread.messages),
  }
  ProjectedWorkerThreads.set(thread, projected)
  return projected
}

const ProjectedUsageLedgers = new WeakMap<
  ChatUsageRecords,
  ConversationRuntimeView['usageTelemetry']
>()

/** 不可变账本不变时复用投影，正文流式增量不再反复扫描全部历史用量。 */
function projectUsageLedger(records: ChatUsageRecords): ConversationRuntimeView['usageTelemetry'] {
  const cached = ProjectedUsageLedgers.get(records)
  if (cached) return cached
  const projected = usageLedgerPage(records).map(projectUsageTelemetryForConversationUi)
  // 旧数组允许原地写入；只缓存具有不可变更新契约的新账本。
  if (!isArray(records)) ProjectedUsageLedgers.set(records, projected)
  return projected
}

export function projectConversationRuntimeForUi(
  runtime: ChatRuntimeState
): ConversationRuntimeView {
  const runtimeView = {
    status: runtime.status,
    goalStatus: runtime.goalStatus,
    teamPhase:
      runtime.teamPhase && isConversationTeamExecutionPhase(runtime.teamPhase)
        ? runtime.teamPhase
        : null,
    activeTurn: runtime.activeTurn,
    completedTurns: runtime.completedTurns,
    lastError: runtime.lastError,
    connectionRetryAttempt: runtime.connectionRetryAttempt,
    connectionRetryMaxAttempts: runtime.connectionRetryMaxAttempts,
    lastRunStartedAt: runtime.lastRunStartedAt,
    awaitingConfirmationMessage: runtime.awaitingConfirmationMessage,
    awaitingInputQuestion: runtime.awaitingInputQuestion,
    // Desktop 没有正文里的宿主卡；等回答的请求是运行消息里的交互卡。
    conversationCards: [],
    awaitingConfirmationId: runtime.awaitingConfirmationId,
    awaitingConfirmationExecutionId: runtime.awaitingConfirmationExecutionId,
    lastRunFinishedAt: runtime.lastRunFinishedAt,
    usageTelemetry: projectUsageLedger(runtime.usageTelemetry),
  }

  return runtimeView
}

export function projectUsageTelemetryForConversationUi(
  telemetry: StreamUsageTelemetryPayload
): ConversationRuntimeView['usageTelemetry'][number] {
  return {
    ...telemetry,
    provider:
      telemetry.provider && isConversationChatProviderId(telemetry.provider)
        ? telemetry.provider
        : undefined,
  }
}
