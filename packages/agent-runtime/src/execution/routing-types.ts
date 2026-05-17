import type {
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  ExecutionTaskPlanStep,
  ExecutionTaskRecord,
  WorkflowType,
} from '@velaros/core/types'

interface ResolvedTaskRoute {
  workflowType: Nullable<WorkflowType>
  expectedOutput: Nullable<AgentRoleExpectedOutputKind>
  suggestedNextRoles: AgentRoleId[]
  executionPlan: ExecutionTaskPlanStep[]
}

interface ValidateDelegationArgs {
  currentTask: Nullable<ExecutionTaskRecord>
  currentRoleId: Nullable<AgentRoleId>
  targetRoleId: AgentRoleId
  fallbackAllowedRoles?: AgentRoleId[]
}

interface DelegationValidationResult {
  allowed: boolean
  allowedNextRoles: AgentRoleId[]
  selectedPlanStepId: Nullable<string>
  reason: Nullable<string>
}

export type {
  DelegationValidationResult,
  ResolvedTaskRoute,
  ValidateDelegationArgs,
}
