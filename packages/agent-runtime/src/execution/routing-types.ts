import type {
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionTaskPlanStep,
  ExecutionTaskRecord,
  WorkflowType,
} from '@velaros/core/types'

interface ResolvedTaskRoute {
  workflowType: WorkflowType | null
  expectedOutput: AgentRoleExpectedOutputKind | null
  suggestedNextRoles: AgentRoleId[]
  executionPlan: ExecutionTaskPlanStep[]
}

interface ValidateDelegationArgs {
  currentTask: ExecutionTaskRecord | null
  currentRoleId: AgentRoleId | null
  targetRoleId: AgentRoleId
  fallbackAllowedRoles?: AgentRoleId[]
}

interface DelegationValidationResult {
  allowed: boolean
  allowedNextRoles: AgentRoleId[]
  selectedPlanStepId: string | null
  reason: string | null
}

export type {
  DelegationValidationResult,
  ResolvedTaskRoute,
  ValidateDelegationArgs,
}
