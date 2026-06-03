import type { ModelMessage } from 'ai'

import type {
  ChatProviderId,
  ModelRequestOptions,
  RunProfileId,
  RunProfileSelectionId,
  ToolCategoryId,
  ToolDescriptor,
} from '@velaros/core/types'

import type { ContextMemoryBudgetAllocation, ProviderRequestPressureKind } from '../context'
import type { ContextDegradeAction } from '../ContextDegradeLadder'
import type { ToolSpaceBootstrapState } from '../ToolSpaceBootstrapPlanner'

export type AgentIntentDomain =
  | 'workspace'
  | 'browser'
  | 'office'
  | 'web'
  | 'memory'
  | 'system'
  | 'unknown'

export interface AgentIntentPlan {
  latestUserText: string
  domains: AgentIntentDomain[]
  complexity: 'low' | 'single-domain' | 'multi-domain'
  confidence: 'low' | 'medium' | 'high'
  requiresEvidence: boolean
  requiresWorkspaceRead: boolean
  requiresToolDiscovery: boolean
  requiresMutation: boolean
  requiresVerification: boolean
}

export interface AgentRuntimePlan {
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  runProfile: RunProfileId
  runProfileReason: string
  modelRequestOptions?: ModelRequestOptions
}

export interface ToolPageFault {
  toolName: string
  categoryId?: ToolCategoryId
  reason: 'schema-budget' | 'role-boundary' | 'permission' | 'runtime-unavailable'
  recoveryHint: 'page-out-other-tools' | 'request-approval' | 'request-user-action' | 'stop'
}

export interface CapabilityRunPlan {
  requestedCategories: ToolCategoryId[]
  enabledCategories: ToolCategoryId[]
  protectedToolNames: string[]
  baseAllowedToolNames: string[]
  residentToolNames: string[]
  droppedToolNames: string[]
  forcedToolChoice?: { type: 'tool'; toolName: string }
  pageFaults: ToolPageFault[]
  bootstrapState: ToolSpaceBootstrapState
  bootstrapReminder?: string
}

export interface ContextRunPlan {
  contextWindow: number
  usableContextWindow: number
  zoneAllocation: ContextMemoryBudgetAllocation
  toolSchemaCharBudget: number
  expectedInputTokens?: number
  payloadPolicy: 'inline' | 'reference-large' | 'dedupe-and-reference'
  pressure: ProviderRequestPressureKind
}

export interface PromptRunPlan {
  runProfile: RunProfileId
  promptBudget?: { profile: RunProfileId; maxChars: number }
  internalReminders: Array<{
    id: string
    phase: 'before-model' | 'after-tool' | 'finishing'
    reason: string
    text: string
    dedupeKey?: string
  }>
}

export interface RecoveryRunPlan {
  ignoredToolChoice: {
    enabled: boolean
    maxRetries: number
    fallbackReminderId?: string
  }
  contextOverflow: {
    ladder: ContextDegradeAction[]
  }
  missingCapability: {
    action: 'discover' | 'read-page' | 'request-user-action' | 'stop'
  }
  staleEvidence: {
    action: 'reread-workspace' | 'none'
  }
}

export interface VerificationRunPlan {
  evidenceRequired: boolean
  minimumActions: Array<'read-workspace' | 'inspect-diff' | 'run-targeted-tests'>
  finishingGate: 'none' | 'remind' | 'auto-verify'
}

export type AgentRunPlanLedgerSource =
  | 'intent'
  | 'capability'
  | 'context'
  | 'prompt'
  | 'recovery'
  | 'verification'

export interface AgentRunPlanLedgerEntry {
  id: string
  source: AgentRunPlanLedgerSource
  action: string
  reason: string
  details?: Record<string, unknown>
}

export interface AgentRunPlan {
  id: string
  turn: number
  intent: AgentIntentPlan
  runtime: AgentRuntimePlan
  capabilities: CapabilityRunPlan
  context: ContextRunPlan
  prompt: PromptRunPlan
  recovery: RecoveryRunPlan
  verification: VerificationRunPlan
  ledger: AgentRunPlanLedgerEntry[]
}

export interface AgentRunPlannerInput<TToolContext = unknown> {
  turn: number
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileSelectionId
  toolContext: TToolContext
  roleAllowedTools: string[]
  configuredTools?: string[]
  toolDescriptors?: ToolDescriptor[]
}
