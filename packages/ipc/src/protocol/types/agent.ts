import type { StreamReconnectingPayload } from './chatRuntime'
import type {
  ExecutionTaskStatus,
} from './execution'
import type { RunProfileId } from './runProfile'
import type { SubAgentTaskResult } from './subAgentTask'
import type {
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  WorkflowType,
} from './system'
import type {
  CapabilityTaskTarget,
  PlanTaskDagContract,
  TeamExecutionPhase,
} from './team'
import type { ToolCategoryId, ToolSurfaceProfileId } from './tool'

export type { RunProfileId } from './runProfile'

export interface DebugModelMessage {
  role: string
  content: unknown
}

/**
 * 执行模式轴（封闭集）。
 *
 * 与 prompt feature 正交：feature 回答「哪些能力开着」，模式回答「这一轮按什么执行姿态跑」。
 * 官方预制两档，descriptor 单源见 `execution-modes/ExecutionModeRegistry`。
 */
export type ExecutionModeId = 'goal' | 'plan'

/** Opaque product surface id. */
export type AgentSurfaceId = string

export interface PromptSegmentTrace {
  id: string
  label?: string
  stability: 'stable' | 'dynamic'
  source: string
  priority: number
  text: string
}

export interface SkippedPromptSegmentTrace {
  id: string
  label?: string
  stability: 'stable' | 'dynamic'
  source: string
  priority: number
  reason: string
}

export interface ToolSchemaTelemetryPayload {
  currentProfile: ToolSurfaceProfileId
  baselineProfile: ToolSurfaceProfileId
  currentSerializedChars: number
  baselineSerializedChars: number
  savedChars: number
  overheadChars: number
  savedPercent: number
  currentEstimatedTokens: number
  baselineEstimatedTokens: number
  savedTokens: number
}

export interface RunProfileTelemetryPayload {
  profile: RunProfileId
  reason: string
  /** ContextOS 本轮实际采用的有界工作集窗口。 */
  contextWindow: Nullable<number>
  /** Provider/模型声明的物理窗口，不参与 profile 成本上限的替代。 */
  physicalContextWindow: Nullable<number>
  maxInputWorkingSetTokens: Nullable<number>
  maxToolCount: Nullable<number>
  maxSystemPromptChars: Nullable<number>
  baseAllowedToolCount: number
  exposedToolCount: number
  droppedToolCount: number
  droppedTools: string[]
  systemPromptChars: number
  promptTrimmedSegmentCount: number
}

export type AgentContextPhase = 'bootstrap' | 'operational'

export type AgentContextPhaseReason =
  | 'initial-interactive-request'
  | 'continued-provider-loop'
  | 'existing-conversation-history'
  | 'missing-user-request'
  | 'scheduled-task'
  | 'unattended-execution'
  /** 任一执行模式在场（目标 / 计划）。2026-08-06 拆轴前只有 goal 会命中，故旧名为 goal-mode。 */
  | 'execution-mode'
  | 'selected-skill'
  | 'selected-capability'
  | 'active-context'
  | 'pure-chat'

export interface AgentContextPhaseTelemetryPayload {
  phase: AgentContextPhase
  reason: AgentContextPhaseReason
  systemPromptChars: number
  allowedToolCount: number
  toolSchemaChars: number
  estimatedToolSchemaTokens: number
}

export interface TurnPlanningTelemetryPayload {
  turn: number
  runProfile: RunProfileId
  cacheHit: boolean
  signature: string
  durationMs: number
  categoryListCalls: number
  schemaEstimateCalls: number
  runtimeToolCategoryCount: number
  allocatorCatalogCategoryCount: number
  visibleEnabledCategoryCount: number
  toolSchemaCandidateCount: number
  estimatedToolSchemaChars: number
  toolSchemaBudgetScale: number
  residentToolCount: number
  droppedToolCount: number
  expiredToolNameLeases: string[]
  categorySummary: Array<{
    id: ToolCategoryId
    toolCount: number
  }>
}

export interface ToolAllocatorTelemetryPayload {
  advisorCalled: boolean
  advisorMessage: Nullable<string>
  advisorError: Nullable<string>
  fuseTripped: boolean
  fuseMessage: Nullable<string>
  grantedCategoryIds: ToolCategoryId[]
  grantedToolCount: number
  deniedRequests: Array<{
    operation: string
    categoryId: ToolCategoryId
    code: string
    message: string
  }>
  enableToolsPerSession: number
  dedupeHitCount: number
  invisibleToolCallCount: number
  confirmCardsPerSession: number
  toolsBlockCacheInvalidationRate: Nullable<number>
  turnsPerCompletedTask: Nullable<number>
}

export type ControlPlaneLedgerSource =
  | 'intent'
  | 'capability'
  | 'context'
  | 'prompt'
  | 'recovery'
  | 'verification'

export interface ControlPlaneLedgerEntry {
  id: string
  source: ControlPlaneLedgerSource
  action: string
  reason: string
  details?: Record<string, unknown>
}

export interface StreamTurnContextPayload {
  kind: 'turn-context'
  turn: number
  roleId: AgentRoleId
  roleLabel: string
  roleDescription: string
  workflowType: WorkflowType
  roleExpectedOutput: AgentRoleExpectedOutputKind
  activeSkillMarkdown: string
  roleRouteNote: string
  roleRuntimeModel: LooseOptional<{
    provider: string
    /** 用户/路由层选择的模型或档位。 */
    model: string
    /** 实际 provider 请求使用的底层模型；注入式网关可把逻辑档位解析成真实模型。 */
    providerModel?: LooseOptional<string>
    contextWindow?: LooseOptional<number>
    resolutionSource: string
    resolutionTrace: readonly unknown[]
    fallbackReason?: LooseOptional<string>
  }>
  systemPrompt: string
  devEnvironmentContext: Nullable<string>
  stableCutoff: number
  promptSegments: PromptSegmentTrace[]
  skippedPromptSegments: SkippedPromptSegmentTrace[]
  capabilityContextAudit: readonly unknown[]
  messages: DebugModelMessage[]
  allowedTools: string[]
  enabledToolCategories: ToolCategoryId[]
  contextPhaseTelemetry: AgentContextPhaseTelemetryPayload
  toolSchemaTelemetry?: LooseOptional<ToolSchemaTelemetryPayload>
  runProfileTelemetry?: LooseOptional<RunProfileTelemetryPayload>
  toolAllocatorTelemetry?: LooseOptional<ToolAllocatorTelemetryPayload>
  turnPlanningTelemetry?: LooseOptional<TurnPlanningTelemetryPayload>
  controlPlaneLedger?: ControlPlaneLedgerEntry[]
}

export interface StreamAssistantRawPayload {
  kind: 'assistant-raw'
  turn: number
  content: unknown
}

export type StreamWorkerThreadEventKind =
  | 'started'
  | 'status'
  | 'delta'
  | 'chat-event'
  | 'output'
  | 'completed'
  | 'failed'

export type StreamWorkerThreadChatEvent =
  | { type: 'runtime-state'; payload: StreamReconnectingPayload }
  | { type: 'reasoning-delta'; id: string; text: string }
  | {
      type: 'tool-start'
      toolCallId: string
      toolName: string
      args: Record<string, unknown>
      categoryId?: ToolCategoryId
    }
  | {
      type: 'tool-progress'
      toolCallId: string
      chunk: string
      timestamp?: number
    }
  | {
      type: 'tool-metadata'
      toolCallId: string
      title?: string
      metadata?: Record<string, unknown>
      timestamp?: number
    }
  | {
      type: 'tool-done'
      toolCallId: string
      result: unknown
      error?: string
      effects?: StreamToolResultEffects
      modelImage?: StreamToolResultModelImage
      modelContent?: ToolResultModelContentPart[]
    }
  | {
      type: 'notice'
      kind: string
      payload: unknown
    }

export interface StreamWorkerThreadPayload {
  kind: 'worker-thread'
  event: StreamWorkerThreadEventKind
  threadId: string
  /** 前端展示实例 id；同一个后端 threadId 被唤醒多次时，每次 activation 单独渲染。 */
  activationId?: LooseOptional<string>
  taskId?: LooseOptional<string>
  nodeId?: LooseOptional<string>
  title: string
  agentName?: LooseOptional<string>
  roleId?: LooseOptional<AgentRoleId>
  phase?: LooseOptional<TeamExecutionPhase>
  status?: LooseOptional<ExecutionTaskStatus>
  capabilityTarget?: LooseOptional<CapabilityTaskTarget>
  dag?: LooseOptional<PlanTaskDagContract>
  timestamp: number
  input?: LooseOptional<string>
  text?: LooseOptional<string>
  summary?: LooseOptional<string>
  error?: LooseOptional<string>
  chatEvent?: LooseOptional<StreamWorkerThreadChatEvent>
  /** dispatch schema v2：worker thread 投影使用的 sub-agent 类型 id（自定义 agent 为其 slug id）。 */
  subagentType?: LooseOptional<string>
  /** 文件式自定义 agent 的展示名；内置类型派发时为空，UI 用它替代 subagentType id 显示。 */
  customAgentName?: LooseOptional<string>
  /** dispatch schema v2：sync 表示主链路需要较快收束，async 表示长尾后台任务。 */
  mode?: LooseOptional<'sync' | 'async'>
  /** dispatch schema v2：已解析或覆写后的 model id。 */
  model?: LooseOptional<string>
  /** dispatch schema v2：可用时写入结构化任务结果。 */
  result?: LooseOptional<SubAgentTaskResult>
}

/**
 * 一次确认请求的**结构化信封**（生产者与渲染层共用的单源）。
 *
 * 旧形态只有一根散文 `message`，渲染层想画结构卡就只能反解中文字面量
 * （`if (lines[0] === '<某类授权请求标题>')` 一类的字面量比对）：提示文案改一个字，结构卡就静默退化成一行灰字，
 * 没有任何门会红；写死的简体中文也让 en-US 永远触发不到结构布局。所以身份走本联合的 `kind`，
 * 字段由生产者声明，`message` 降级为**兜底散文**——kind 缺席（旧会话存档、模型自由撰写的确认）
 * 或渲染层不认识该 kind 时按散文渲染，永远不会白屏。
 *
 * 新增 kind 的规矩：**生产者与渲染分支同一批改**。只加类型不加生产者 = 死枝；
 * 只加生产者不加分支 = 自动回落散文（安全，但结构信息白丢）。
 */
export type ConfirmationRequestDetail = {
  authorization?: { label: string; target?: string; requester?: string; scope: 'call' | 'task-operation' }
} & (
  | { kind: 'operation-authorization' }
  | {
      /** 会话级工具类别授权：批准后本会话同类工具不再重复询问。 */
      kind: 'tool-category-authorization'
      categoryId: string
      categoryLabel: string
      toolName: string
    }
  | {
      /** 外部 MCP 服务器上的一次工具调用。 */
      kind: 'mcp-tool-call'
      serverName: string
      toolName: string
      argumentsPreview?: string
      approvalScope?: 'call' | 'session-tool' | 'task-operation'
    }
  | {
      /** 模型自动读取一份非内置技能的正文。 */
      kind: 'skill-load'
      skillId: string
      label: string
      description?: LooseOptional<string>
    }
)

export interface StreamToolResultEffects {
  /** Capability-owned context invalidation signal. */
  contextInvalidated?: boolean
  /** Whether the capability changed an external resource. */
  resourceChanged?: boolean
  /** Opaque resource identity associated with the change. */
  changedResourceId?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface StreamToolResultModelImage {
  data: string
  mediaType: 'image/png' | 'image/jpeg'
}

/**
 * Provider-neutral content blocks that a tool result can expose directly to the next model turn.
 * Binary data is base64 encoded and kept outside the ordinary textual result so serialization and
 * context compaction never turn media bytes into JSON text.
 */
export type ToolResultModelContentPart =
  | { type: 'text'; text: string }
  | { type: 'image-data'; data: string; mediaType: string }
  | { type: 'file-data'; data: string; mediaType: string; filename?: string }

export interface StreamAssistantGeneratedFilePayload {
  id: string
  mediaType: string
  data: string
  size: number
  filename?: string
}

