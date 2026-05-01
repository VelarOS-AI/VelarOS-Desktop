import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  WorkflowType,
} from './system'

export type ExecutionStatus =
  | 'pending'
  | 'awaiting_confirmation'
  | 'running'
  | 'awaiting_input'
  | 'aborted'
  | 'completed'
  | 'failed'

export type ExecutionTaskStatus =
  | 'pending'
  | 'running'
  | 'awaiting_confirmation'
  | 'awaiting_input'
  | 'aborted'
  | 'completed'
  | 'failed'

export interface ExecutionInputRequest {
  question: string
  askedAt: number
}

export interface ExecutionConfirmationRequest {
  message: string
  askedAt: number
}

export interface ExecutionProvideInputRequest {
  sessionId: string
  answer: string
}

export interface ExecutionResolveConfirmationRequest {
  sessionId: string
  approved: boolean
  rejectionMessage?: string | null
}

export type ExecutionTaskPlanStepStatus =
  | 'pending'
  | 'delegated'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'

export interface ExecutionTaskPlanStep {
  id: string
  title: string
  roleId: AgentRoleId
  objective: string
  kind: 'respond' | 'prepare' | 'implement' | 'synthesize'
  mode: 'self' | 'delegated'
  required: boolean
  dependsOn: string[]
  actionable: boolean
  status: ExecutionTaskPlanStepStatus
  taskId: string | null
  updatedAt: number | null
}

export interface ExecutionPlanViewStep extends ExecutionTaskPlanStep {
  active: boolean
  blockedBy: string[]
  linkedTaskTitle: string | null
  linkedTaskStatus: ExecutionTaskStatus | null
}

export interface ExecutionPlanViewSummary {
  total: number
  pending: number
  delegated: number
  running: number
  completed: number
  failed: number
  skipped: number
}

export interface ExecutionPlanView {
  taskId: string
  taskTitle: string
  activeStepId: string | null
  steps: ExecutionPlanViewStep[]
  summary: ExecutionPlanViewSummary
  recommendedAction: ExecutionTaskRecommendedAction | null
  executionAdvice: ExecutionTaskExecutionAdvice | null
}

export type ExecutionTaskRecommendedActionKind =
  | 'self'
  | 'delegate'
  | 'wait'
  | 'done'

export interface ExecutionTaskRecommendedAction {
  kind: ExecutionTaskRecommendedActionKind
  planStepId: string | null
  roleId: AgentRoleId | null
  title: string
  objective: string
  blockingStepIds: string[]
}

export type ExecutionTaskExecutionAdviceMode =
  | 'auto-continue'
  | 'prompt-delegation'
  | 'wait'
  | 'completed'

export interface ExecutionTaskExecutionAdvice {
  mode: ExecutionTaskExecutionAdviceMode
  planStepId: string | null
  roleId: AgentRoleId | null
  title: string
  objective: string
  reason: string
  blockingStepIds: string[]
}

export type ExecutionEventSeverity = 'info' | 'success' | 'warning' | 'error'

export type ExecutionEventKind =
  | 'execution-created'
  | 'execution-status-changed'
  | 'runtime-state-captured'
  | 'turn-context-captured'
  | 'assistant-output-captured'
  | 'tool-call-started'
  | 'tool-call-completed'
  | 'task-created'
  | 'task-status-changed'
  | 'task-focus-changed'
  | 'plan-updated'
  | 'plan-step-updated'

export interface ExecutionEventRecord {
  id: string
  executionId: string
  kind: ExecutionEventKind
  severity: ExecutionEventSeverity
  title: string
  message: string
  timestamp: number
  taskId: string | null
  planStepId: string | null
  payload: Record<string, unknown>
}

export interface ExecutionTaskRecord {
  id: string
  kind: 'root' | 'delegated'
  title: string
  instruction: string
  roleId: AgentRoleId | null
  workflowType: WorkflowType | null
  expectedOutput: AgentRoleExpectedOutputKind | null
  delegatedByRoleId: AgentRoleId | null
  delegation: AgentDelegationContract | null
  suggestedNextRoles: AgentRoleId[]
  executionPlan: ExecutionTaskPlanStep[]
  recommendedAction: ExecutionTaskRecommendedAction | null
  linkedPlanStepId: string | null
  parentTaskId: string | null
  status: ExecutionTaskStatus
  createdAt: number
  updatedAt: number
  startedAt: number | null
  completedAt: number | null
  result: string | null
  error: string | null
}

export interface ExecutionRecord {
  id: string
  sourceSessionId: string
  status: ExecutionStatus
  summary: string
  workspaceRoot: string | null
  createdAt: number
  updatedAt: number
  roleId: AgentRoleId | null
  roleLabel: string | null
  roleDescription: string | null
  awaitingConfirmation: ExecutionConfirmationRequest | null
  awaitingInput: ExecutionInputRequest | null
  error: string | null
  currentTaskId: string | null
  tasks: ExecutionTaskRecord[]
  events: ExecutionEventRecord[]
}
