import type { ChatContextEvidenceRecord, ChatRuntimeEvent } from './chatRuntime'
import type {
  ExecutionTaskExecutionAdvice,
  ExecutionTaskPlanStep,
  ExecutionTaskPlanStepStatus,
  ExecutionTaskRecord,
  ExecutionTaskStatus,
} from './execution'
import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  AppLocale,
  ChatProviderId,
  WorkflowType,
} from './system'
import type { PlanTaskDagContract, TeamExecutionPhase, WorkspaceTaskTarget } from './team'
import type { ToolCategoryId, ToolPermission } from './tool'

export interface DebugModelMessage {
  role: string
  content: unknown
}

export type ChatPromptFeatureId =
  | 'plan'
  | 'office'
  | 'office-document'
  | 'office-spreadsheet'
  | 'office-presentation'
  | 'office-pdf-convert'
  | 'office-pdf-edit'
  | 'office-latex-pdf'
  | 'browser'
  | 'widget'

export type AgentDeveloperContext = 'self-iteration-workbench' | 'memory-manager'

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

export interface StreamTurnContextPayload {
  kind: 'turn-context'
  turn: number
  roleId: AgentRoleId
  roleLabel: string
  roleDescription: string
  workflowType: WorkflowType
  roleExpectedOutput: AgentRoleExpectedOutputKind
  roleSkillMarkdown: string
  roleRouteNote: string
  roleRuntimeModel: {
    provider: ChatProviderId
    model: string
    contextWindow?: number | null
    resolutionSource: 'provider-pool' | 'chat-config'
    resolutionTrace: Array<{
      provider: ChatProviderId
      model: string
      status: 'selected' | 'skipped'
      reason?: string | null
    }>
    fallbackReason?: string | null
  } | null
  systemPrompt: string
  devEnvironmentContext: string | null
  stableCutoff: number
  promptSegments: PromptSegmentTrace[]
  skippedPromptSegments: SkippedPromptSegmentTrace[]
  messages: DebugModelMessage[]
  allowedTools: string[]
  enabledToolCategories: ToolCategoryId[]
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
  | 'output'
  | 'completed'
  | 'failed'

export interface StreamWorkerThreadPayload {
  kind: 'worker-thread'
  event: StreamWorkerThreadEventKind
  threadId: string
  taskId?: string | null
  nodeId?: string | null
  title: string
  roleId?: AgentRoleId | null
  phase?: TeamExecutionPhase | null
  status?: ExecutionTaskStatus | null
  workspaceTarget?: WorkspaceTaskTarget | null
  dag?: PlanTaskDagContract | null
  timestamp: number
  text?: string | null
  summary?: string | null
  error?: string | null
}

export type ToolExecutionPlanItemStatus = ExecutionTaskPlanStepStatus | 'in_progress'

export interface ToolExecutionPlanItem {
  id?: string
  step: string
  objective?: string
  status: ToolExecutionPlanItemStatus
  roleId?: AgentRoleId
  kind?: ExecutionTaskPlanStep['kind']
  mode?: ExecutionTaskPlanStep['mode']
  dependsOn?: string[]
  required?: boolean
}

export interface ToolExecutionPlanUpdate {
  explanation?: string | null
  lifecycle?: 'active' | 'completed' | 'archived'
  plan: ToolExecutionPlanItem[]
}

export interface ToolConfirmationDecisionOptions {
  /** 需要用户亲自点击确认；不能被全局自动批准开关短路。 */
  requireManualApproval?: boolean
}

export interface ToolExecutionApi {
  executionId: string | null
  awaitConfirmation: (message: string, abortSignal?: AbortSignal) => Promise<void>
  awaitConfirmationDecision: (
    message: string,
    abortSignal?: AbortSignal,
    options?: ToolConfirmationDecisionOptions
  ) => Promise<{ approved: boolean; message: string | null; autoApproved?: boolean }>
  awaitUserInput: (question: string, abortSignal?: AbortSignal) => Promise<string>
  createTask: (input: {
    kind?: 'delegated'
    title: string
    instruction: string
    roleId: AgentRoleId | null
    workflowType?: WorkflowType | null
    expectedOutput?: AgentRoleExpectedOutputKind | null
    delegatedByRoleId?: AgentRoleId | null
    delegation?: AgentDelegationContract | null
    linkedPlanStepId?: string | null
    parentTaskId?: string | null
  }) => ExecutionTaskRecord | null
  startTask: (taskId: string) => void
  completeTask: (taskId: string, result?: string | null) => void
  failTask: (taskId: string, error: string) => void
  getCurrentTaskId: () => string | null
  getCurrentTask: () => ExecutionTaskRecord | null
  getCurrentPlan: () => ExecutionTaskPlanStep[]
  updateCurrentPlan: (input: ToolExecutionPlanUpdate) => ExecutionTaskPlanStep[]
  getCurrentRecommendedAction: () => ExecutionTaskRecord['recommendedAction']
  getCurrentExecutionAdvice: () => ExecutionTaskExecutionAdvice | null
  validateDelegation: (
    targetRoleId: AgentRoleId,
    currentRoleId: AgentRoleId | null,
    fallbackAllowedRoles?: AgentRoleId[]
  ) => {
    allowed: boolean
    allowedNextRoles: AgentRoleId[]
    selectedPlanStepId: string | null
    reason: string | null
  }
}

export type CodingOrchestratorMode = 'off' | 'on'

export interface AgentConfig {
  provider: ChatProviderId
  model: string
  apiKey: string
  baseURL: string
  locale?: AppLocale
  sessionId?: string
  tools?: string[]
  maxSteps?: number
  grantedPermissions?: ToolPermission[]
  promptFeatures?: ChatPromptFeatureId[]
  windowId?: number
  abortController?: AbortController
  execution?: ToolExecutionApi | null
  /**
   * Solo coding workflow orchestrator gate.
   * off/undefined keeps legacy Solo behavior; on enables phase policy enforcement.
   */
  orchestratorMode?: CodingOrchestratorMode
  selectedSkillIds?: string[]
  developerContext?: AgentDeveloperContext | null
}

export type AgentEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'reasoning-delta'; id: string; text: string }
  | { type: 'turn-context'; payload: StreamTurnContextPayload }
  | { type: 'assistant-raw'; payload: StreamAssistantRawPayload }
  | { type: 'worker-thread'; payload: StreamWorkerThreadPayload }
  | { type: 'runtime'; payload: ChatRuntimeEvent }
  | {
      type: 'tool-start'
      toolCallId: string
      toolName: string
      args: Record<string, unknown>
      /** 工具所属类别，后端注入 */
      categoryId?: import('./tool').ToolCategoryId | null
    }
  | {
      type: 'tool-done'
      toolCallId: string
      result: unknown
      error?: string
      /** 工具副作用语义，后端计算后附加 */
      effects?: import('./index').StreamToolResultEffects
      /** 工具结果抽取出的上下文证据 */
      evidence?: ChatContextEvidenceRecord[]
    }
  | {
      type: 'notice'
      /** notice 种类 */
      kind:
        | 'capability-auto-approval'
        | 'workspace-auto-approval'
        | 'workspace-switch'
        | 'system-tool-install'
      /** notice 载荷，根据 kind 取不同类型 */
      payload: unknown
    }
