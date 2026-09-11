import type {
  ChatStreamEvent,
  StreamToolResultEffects,
  ToolCallBlock,
  TurnContextDelta,
  UserActionCard,
  UserActionCardAction,
} from '@velaros-ai/agent/protocol'
import { isBlank, isString, toNullable } from '@velaros-ai/core'
import type { ChatProviderId as ModelChatProviderId } from '@velaros-ai/model/contracts'
import type {
  ConversationMessageRunMarker,
  ConversationRuntimeView,
  ConversationTurnContextView,
  ConversationWorkerThread,
} from '@velaros-ai/ui/conversation'
import type {
  ChatMessage as ConversationChatMessage,
  ChatPromptFeatureId as ConversationPromptFeatureId,
  ChatProviderId as ConversationChatProviderId,
  ChatStreamEvent as ConversationChatStreamEvent,
  ContentBlock as ConversationContentBlock,
  StreamToolResultEffects as ConversationToolResultEffects,
  TeamExecutionPhase as ConversationTeamExecutionPhase,
  ToolCallBlock as ConversationToolCallBlock,
  ToolCategoryId as ConversationToolCategoryId,
  ToolPermission as ConversationToolPermission,
  TurnContextDelta as ConversationTurnContextDelta,
  UserActionCard as ConversationUserActionCard,
  UserActionCardAction as ConversationUserActionCardAction,
  UserActionCardActionIcon as ConversationUserActionCardActionIcon,
  UserActionCardIcon as ConversationUserActionCardIcon,
} from '@velaros-ai/ui/conversation/contracts'

import type {
  ProductConversationContentBlock,
  ProductConversationMessage,
} from '@shared/conversation/ProductConversation'
import type {
  ChatMessageRunMarker,
  ChatRuntimeState,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat/runtime/models/chatTypes'

/**
 * 域：**宿主会话模型 ⇄ 会话 UI 包契约**的唯一转换层（跨层接缝）。
 *
 * ## 谁拥有什么
 *  - 宿主（desktop）拥有会话数据的全型：字段更多、枚举更宽（可能来自新版主进程或插件）。
 *  - `@velaros-ai/ui/conversation` 拥有渲染契约：闭集枚举 + 只包含渲染需要的字段。
 * 两侧**独立演进**，所以边界必须有一层显式投影；组件里直接消费宿主类型 = 把包锁死在宿主版本上。
 *
 * ## 投影方向：白名单过滤，不是断言
 * 每个闭集（工具分类 / 执行阶段 / 角色 / 权限 / 卡片图标 / turn-context 来源）都配一张 `Set` +
 * 谓词：**不认识的值一律丢弃或回落**（图标回落 `info`，未知来源的 chip 整条剔除），而不是 cast
 * 进去。判据是失败方向：包侧对未知枚举没有兜底分支，混进去会在渲染期抛错炸整条消息；丢弃只损失
 * 一个装饰。**新增枚举值时必须同时更新这里的 Set**，否则新值会静默消失（这是本文件唯一的定期维护点）。
 *
 * ## 逆投影（`restore*`）为什么存在
 * 包内分发器把块/消息交回宿主槽位件渲染时，宿主件要的是全型。逆投影只做**字段改名的回搬**
 * （如 `resultStoredInWorkspace` ⇄ `resultStoredExternally`），**不重建被过滤掉的枚举值**——
 * 那些信息在投影时已经丢了。因此逆投影件只能用于渲染，不能拿去写回会话状态。
 *
 * ## 与起搏器的配合（易踩）
 * 起搏器排队的是**投影后**的事件，应用时却要宿主全型。那条路径靠 `useChatStreamPacer` 的
 * WeakMap 记住来源，不走这里的逆投影——不要在那里改用 `restore*`，会静默丢字段。
 */

const ConversationPromptFeatureIds = new Set<ConversationPromptFeatureId>([
  'plan',
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'computer-use',
  'html-artifact',
  'workbench-editor',
  'widget',
])

const ConversationToolCategoryIds = new Set<ConversationToolCategoryId>([
  'agent-control',
  'context',
  'planning',
  'interaction',
  'web',
  'browser',
  'browser-core',
  'browser-session',
  'browser-observe',
  'browser-network',
  'browser-events',
  'browser-files',
  'browser-advanced',
  'memory',
  'knowledge',
  'office',
  'system',
  'system-files',
  'system-execution',
  'system-processes',
  'system-desktop',
  'computer-control',
  'scheduling',
  'project',
  'project-files',
  'project-changes',
  'project-execution',
  'development-code',
])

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

const ConversationToolPermissions = new Set<ConversationToolPermission>([
  'fs:read',
  'fs:write',
  'process:exec',
  'process:exec:unsafe',
  'system:open',
  'system:app',
  'project:root',
  'screen:capture',
  'window:track',
  'input:control',
  'network',
  'memory:read',
  'memory:write',
])

const ConversationRoleIds = new Set<NonNullable<ConversationWorkerThread['roleId']>>([
  'chat',
  'operator',
  'architect',
  'coder',
  'browser',
  'primary-agent',
])

const ConversationTurnContextSourceIds = new Set<
  NonNullable<ConversationChatMessage['turnContext']>['chips'][number]['sourceId']
>([
  'workspace.filesystem-touches',
  'workspace.project-roots',
  'task.lifecycle',
  'browser.manual-activity',
  'browser.current-page',
  'memory.recall',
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

type ConversationFlaggedTaskSpace = NonNullable<
  Extract<ConversationContentBlock, { type: 'flagged-task' }>['suggestion']['space']
>

const ConversationFlaggedTaskSpaces = new Set<ConversationFlaggedTaskSpace>([
  'system',
  'project',
  'browser',
])

function isConversationPromptFeatureId(value: string): value is ConversationPromptFeatureId {
  return ConversationPromptFeatureIds.has(value as ConversationPromptFeatureId)
}

function isConversationChatProviderId(value: unknown): value is ConversationChatProviderId {
  return isString(value) && !isBlank(value)
}

export function projectModelChatProviderId(value: unknown): Nullable<ModelChatProviderId> {
  if (!isString(value) || isBlank(value)) return null
  return value as ModelChatProviderId
}

function isConversationToolCategoryId(value: string): value is ConversationToolCategoryId {
  return ConversationToolCategoryIds.has(value as ConversationToolCategoryId)
}

function isConversationTeamExecutionPhase(value: string): value is ConversationTeamExecutionPhase {
  return ConversationTeamExecutionPhases.has(value as ConversationTeamExecutionPhase)
}

function isConversationRoleId(
  value: string
): value is NonNullable<ConversationWorkerThread['roleId']> {
  return ConversationRoleIds.has(value as NonNullable<ConversationWorkerThread['roleId']>)
}

function isConversationTurnContextSourceId(
  value: string
): value is NonNullable<ConversationChatMessage['turnContext']>['chips'][number]['sourceId'] {
  return ConversationTurnContextSourceIds.has(
    value as NonNullable<ConversationChatMessage['turnContext']>['chips'][number]['sourceId']
  )
}

/**
 * flagged task 卡片上的来源空间：组件库自持一份**三值闭集**（project/browser/system），宿主的
 * 空间全集比它宽（受启用门控的 engine 空间等）。闭集外的值回落 `null`——卡片少一个来源标签，
 * 好过把包侧没有兜底分支的枚举值送进渲染期炸掉整条消息（本文件「白名单过滤不是断言」同一判据）。
 * 组件库扩闭集后本函数自然收窄回直通。
 */
function projectFlaggedTaskSpaceForConversationUi(
  space: Nullable<string>
): Nullable<ConversationFlaggedTaskSpace> {
  if (!space) return null
  return ConversationFlaggedTaskSpaces.has(space as ConversationFlaggedTaskSpace)
    ? (space as ConversationFlaggedTaskSpace)
    : null
}

function isConversationUserActionCardIcon(value: string): value is ConversationUserActionCardIcon {
  return ConversationUserActionCardIcons.has(value as ConversationUserActionCardIcon)
}

function isConversationUserActionCardActionIcon(
  value: string
): value is ConversationUserActionCardActionIcon {
  return ConversationUserActionCardActionIcons.has(value as ConversationUserActionCardActionIcon)
}

export function projectPromptFeaturesForConversationUi(
  features: readonly string[]
): ConversationPromptFeatureId[] {
  return features.filter(isConversationPromptFeatureId)
}

export function projectToolCategoriesForConversationUi(
  categories: readonly string[]
): ConversationToolCategoryId[] {
  return categories.filter(isConversationToolCategoryId)
}

export function projectToolPermissionsForConversationUi(
  permissions: readonly string[]
): ConversationToolPermission[] {
  return permissions.filter((permission): permission is ConversationToolPermission =>
    ConversationToolPermissions.has(permission as ConversationToolPermission)
  )
}

export function projectTurnContextDeltasForConversationUi(
  deltas: readonly TurnContextDelta[]
): ConversationTurnContextDelta[] {
  const projected: ConversationTurnContextDelta[] = []
  for (const delta of deltas) {
    if (!isConversationTurnContextSourceId(delta.sourceId)) continue
    projected.push({ ...delta, sourceId: delta.sourceId })
  }
  return projected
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
    case 'enable_prompt_features':
      return {
        ...shared,
        kind: action.kind,
        promptFeatures: action.promptFeatures,
      }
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

export function projectChatStreamEventForConversationUi(
  event: ChatStreamEvent
): ConversationChatStreamEvent {
  switch (event.type) {
    case 'reasoning':
    case 'tool-progress':
    case 'tool-metadata':
    case 'notice':
    case 'end':
    case 'error':
      return event
    case 'tool-call':
      return {
        ...event,
        payload: {
          ...event.payload,
          categoryId:
            event.payload.categoryId && isConversationToolCategoryId(event.payload.categoryId)
              ? event.payload.categoryId
              : undefined,
        },
      }
    case 'tool-result':
      return {
        ...event,
        payload: {
          ...event.payload,
          effects: projectToolResultEffectsForConversationUi(event.payload.effects),
        },
      }
    case 'state':
    case 'debug':
      return { type: event.type, payload: { kind: event.payload.kind } }
    case 'worker-thread': {
      const target = event.payload.capabilityTarget
      const resourceId = target?.resourceId?.trim() || undefined
      const workspaceTarget = !target
        ? undefined
        : target.scopeId === 'project'
          ? { kind: 'project' as const, rootPath: resourceId }
          : target.scopeId === 'browser'
            ? {
                kind: 'browser-site' as const,
                browserUrl: resourceId,
                browserSessionId: isString(target.metadata?.browserSessionId)
                  ? target.metadata.browserSessionId
                  : undefined,
              }
            : target.scopeId === 'system'
              ? { kind: 'system' as const }
              : { kind: 'session' as const, rootPath: resourceId }

      return {
        type: event.type,
        payload: {
          ...event.payload,
          roleId:
            event.payload.roleId && isConversationRoleId(event.payload.roleId)
              ? event.payload.roleId
              : undefined,
          phase:
            event.payload.phase && isConversationTeamExecutionPhase(event.payload.phase)
              ? event.payload.phase
              : undefined,
          workspaceTarget,
        },
      }
    }
  }
}

export function projectToolCallBlockForConversationUi(
  block: ToolCallBlock
): ConversationToolCallBlock {
  return {
    type: block.type,
    toolCallId: block.toolCallId,
    toolName: block.toolName,
    args: block.args,
    categoryId:
      block.categoryId && isConversationToolCategoryId(block.categoryId)
        ? block.categoryId
        : undefined,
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
    widgetArtifact: block.widgetArtifact,
    widgetArtifactSnapshot: block.widgetArtifactSnapshot,
    modelImage: block.modelImage,
  }
}

function projectProductConversationBlockForUi(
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
    case 'capability-auto-approval':
      return {
        ...block,
        notice: {
          ...block.notice,
          categories: projectToolCategoriesForConversationUi(block.notice.categories),
        },
      }
    case 'user-action-card':
      return {
        type: block.type,
        card: projectUserActionCardForConversationUi(block.card),
        // 结算记录必须随卡一起过界：它是「已作答」的唯一判据，丢了就等于卡片整片复活。
        resolution: block.resolution,
      }
    case 'flagged-task':
      return {
        ...block,
        suggestion: {
          ...block.suggestion,
          space: projectFlaggedTaskSpaceForConversationUi(block.suggestion.space),
        },
      }
    case 'text':
    case 'thinking':
    case 'html-artifact':
    case 'assistant-source':
    case 'project-auto-approval':
    case 'system-tool-install-suggestion':
    case 'scheduled-task-proposal':
      return block
  }

  throw new TypeError(`Unsupported conversation block: ${String(block)}`)
}

function projectTurnContextForUi(
  turnContext: NonNullable<ProductConversationMessage['turnContext']>
): NonNullable<ConversationChatMessage['turnContext']> {
  const observedThrough: NonNullable<
    ConversationChatMessage['turnContext']
  >['receipt']['observedThrough'] = {}

  for (const [sourceId, cursor] of Object.entries(turnContext.receipt.observedThrough)) {
    if (cursor && isConversationTurnContextSourceId(sourceId)) observedThrough[sourceId] = cursor
  }

  return {
    receipt: {
      ...turnContext.receipt,
      observedThrough,
    },
    chips: turnContext.chips.flatMap((chip) =>
      isConversationTurnContextSourceId(chip.sourceId)
        ? [{ sourceId: chip.sourceId, label: chip.label }]
        : []
    ),
  }
}

/**
 * 投影按源消息对象缓存：会话状态按不可变方式更新，没变的消息沿用同一个投影对象。消息气泡按
 * 引用判等——每次重建会话视图都新建投影，会让整段对话随每个 token 重画一遍。
 */
const ProjectedConversationMessages = new WeakMap<ProductConversationMessage, ConversationChatMessage>()

export function projectProductConversationMessageForUi(
  message: ProductConversationMessage
): ConversationChatMessage {
  const cached = ProjectedConversationMessages.get(message)
  if (cached) return cached
  const projected = buildConversationMessageForUi(message)
  ProjectedConversationMessages.set(message, projected)
  return projected
}

function buildConversationMessageForUi(message: ProductConversationMessage): ConversationChatMessage {
  return {
    id: message.id,
    role: message.role,
    conversationKind: projectConversationMessageKind(message.conversationKind),
    runId: message.runId,
    turnId: message.turnId,
    blocks: message.blocks.map(projectProductConversationBlockForUi),
    attachments: message.attachments,
    browserElementSelections: message.browserElementSelections,
    turnContext: message.turnContext ? projectTurnContextForUi(message.turnContext) : undefined,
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
    widgetArtifact: block.widgetArtifact,
    widgetArtifactSnapshot: block.widgetArtifactSnapshot,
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
    case 'text':
    case 'thinking':
    case 'html-artifact':
    case 'assistant-source':
    case 'capability-auto-approval':
    case 'user-action-card':
    case 'project-auto-approval':
    case 'system-tool-install-suggestion':
    case 'scheduled-task-proposal':
    case 'flagged-task':
      return block
  }

  throw new TypeError(`Unsupported conversation block: ${String(block)}`)
}

export function restoreConversationMessageForProduct(
  message: ConversationChatMessage
): ProductConversationMessage {
  return {
    id: message.id,
    role: message.role,
    conversationKind: message.conversationKind,
    runId: message.runId,
    turnId: message.turnId,
    blocks: message.blocks.map(restoreConversationBlockForProduct),
    attachments: message.attachments,
    browserElementSelections: message.browserElementSelections,
    turnContext: message.turnContext
      ? {
          receipt: message.turnContext.receipt,
          chips: message.turnContext.chips,
        }
      : undefined,
    serialized: message.serialized,
    serializedStoredExternally: message.serializedStoredInWorkspace,
    guidanceStatus: message.guidanceStatus,
    timestamp: message.timestamp,
  }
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
    verification: marker.verification,
    workspaceCheckpointDiff: marker.workspaceCheckpointDiff,
    timestamp: marker.timestamp,
  }
}

export function projectConversationTurnContextForUi(
  snapshot: ChatTurnContextSnapshot
): ConversationTurnContextView {
  const roleRuntimeModel = snapshot.roleRuntimeModel

  return {
    turn: snapshot.turn,
    timestamp: snapshot.timestamp,
    roleRuntimeModel: roleRuntimeModel
      ? {
          provider: roleRuntimeModel.provider,
          model: roleRuntimeModel.model,
          providerModel: roleRuntimeModel.providerModel,
          contextWindow: roleRuntimeModel.contextWindow,
          resolutionSource:
            roleRuntimeModel.resolutionSource === 'chat-config' ? 'chat-config' : 'provider-pool',
          resolutionTrace: [],
          fallbackReason: roleRuntimeModel.fallbackReason,
        }
      : null,
  }
}

export function projectConversationWorkerThreadForUi(
  thread: ChatWorkerThread
): ConversationWorkerThread {
  return {
    threadId: thread.threadId,
    activationId: thread.activationId,
    taskId: thread.taskId,
    nodeId: thread.nodeId,
    title: thread.title,
    agentName: thread.agentName,
    roleId: thread.roleId && isConversationRoleId(thread.roleId) ? thread.roleId : null,
    phase: thread.phase && isConversationTeamExecutionPhase(thread.phase) ? thread.phase : null,
    status: thread.status,
    workspaceTarget: thread.workspaceTarget,
    dag: thread.dag,
    subagentType: thread.subagentType,
    customAgentName: thread.customAgentName,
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
}

export function restoreConversationWorkerThreadForProduct(
  thread: ConversationWorkerThread
): ChatWorkerThread {
  return {
    ...thread,
    workspaceTarget: toNullable(thread.workspaceTarget),
    messages: thread.messages.map(restoreConversationMessageForProduct),
  }
}

export function projectConversationRuntimeForUi(
  runtime: ChatRuntimeState
): ConversationRuntimeView {
  const conversationCards = runtime.conversationCards.map((item) =>
    item.kind === 'handoff-suggestion'
      ? { ...item, card: projectUserActionCardForConversationUi(item.card) }
      : item
  )
  const runtimeView = {
    status: runtime.status,
    verification: runtime.verification,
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
    conversationCards,
    // 已发布的 UI 0.2.8 启动时仍读取此字段；内容只镜像正文卡数据，不恢复位置所有权。
    stickyDockItems: conversationCards,
    awaitingConfirmationUserActionCards: runtime.awaitingConfirmationUserActionCards.map(
      projectUserActionCardForConversationUi
    ),
    awaitingConfirmationId: runtime.awaitingConfirmationId,
    awaitingConfirmationExecutionId: runtime.awaitingConfirmationExecutionId,
    // 结构化信封是闭集判别联合，包侧契约与 agent 协议同形，直接透传（未知 kind 由卡片回落散文）。
    awaitingConfirmationDetail: runtime.awaitingConfirmationDetail,
    lastRunFinishedAt: runtime.lastRunFinishedAt,
    usageTelemetry: runtime.usageTelemetry.map(projectUsageTelemetryForConversationUi),
  }

  return runtimeView
}

export function projectUsageTelemetryForConversationUi(
  telemetry: ChatRuntimeState['usageTelemetry'][number]
): ConversationRuntimeView['usageTelemetry'][number] {
  return {
    ...telemetry,
    provider:
      telemetry.provider && isConversationChatProviderId(telemetry.provider)
        ? telemetry.provider
        : undefined,
  }
}
