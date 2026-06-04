import type { ModelMessage } from 'ai'

import type { ScopedLog } from '@velaros/core/logger'
import type {
  ChatProviderId,
  ModelRequestOptions,
  RunProfileId,
  RunProfileRuntimePolicy,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolCategoryId,
  ToolDescriptor,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

import {
  type AgentRunPlan,
  agentRunPlanComposer,
  type BuildAgentRunPlanInput,
} from './control-plane'
import { createInternalFollowUpMessage } from './history'
import { resolveSoloLoopTools } from './LoopRuntime'
import { resolveRunProfilePolicyForRuntime, RunProfileDefinitions } from './RunProfile'
import type { ToolSpaceBootstrapState } from './ToolSpaceBootstrapPlanner'

interface SoloRunPlanToolCategory<TTool extends { name: string } = ToolDescriptor> {
  category: { id: ToolCategoryId }
  tools: TTool[]
}

interface SoloRunPlanCodingSession {
  getRunProfile(): RunProfileSelectionId
  enableToolCategories(categories: ToolCategoryId[], reason?: string): ToolCategoryId[]
  getEnabledToolCategories(): ToolCategoryId[]
  getBudgetOverrideToolCategories(): ToolCategoryId[]
  getBudgetOverrideToolNames(): string[]
  isToolCategoryAllowed(categoryId: ToolCategoryId): boolean
  setThinkingDepth?(thinkingDepth: ThinkingDepth): ThinkingDepth
  setToolSurfaceProfile?(profile: ToolSurfaceProfileId, reason?: string): ToolSurfaceProfileId
  getToolUsageScores?: () => Readonly<Record<string, number>>
  setUsableContextWindowTokens?: (tokens: Nullable<number>) => void
  collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => string[]
  getSnapshot(): BuildAgentRunPlanInput['workspaceEvidenceSnapshot']
}

interface SoloRunPlanToolContext {
  codingSession: SoloRunPlanCodingSession
  hasWorkspaceRoot(): boolean
  getCurrentVisibleToolNames(): string[]
  setCurrentVisibleToolNames(toolNames: string[]): void
  listToolCategories(scope?: 'enabled' | 'all' | 'system-enabled'): Array<
    SoloRunPlanToolCategory<ToolDescriptor>
  >
}

interface SoloRunPlanToolRegistry<TContext extends SoloRunPlanToolContext> {
  estimateToolSerializedCharsByName?: (
    toolContext: TContext,
    allowedTools: string[]
  ) => Record<string, number>
}

interface SoloRunPlanRoleRuntime {
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  runProfilePolicy?: RunProfileRuntimePolicy
}

interface PrepareSoloRunPlanForTurnInput<TContext extends SoloRunPlanToolContext> {
  turn: number
  history: ModelMessage[]
  configuredTools?: readonly string[]
  roleAllowedTools: readonly string[]
  roleRuntime: SoloRunPlanRoleRuntime
  toolContext: TContext
  toolRegistry: SoloRunPlanToolRegistry<TContext>
  bootstrapState: ToolSpaceBootstrapState
  setBootstrapState(state: ToolSpaceBootstrapState): void
  log: Pick<ScopedLog, 'info'>
}

interface PrepareSoloRunPlanForTurnResult {
  resolvedRunProfile: RunProfileRuntimePolicy
  runProfile: RunProfileId
  runProfileDefinition: (typeof RunProfileDefinitions)[RunProfileId]
  runPlan: AgentRunPlan
  zoneAllocation: AgentRunPlan['context']['zoneAllocation']
  allowedTools: string[]
  bootstrapToolChoice: Nullable<AgentRunPlan['capabilities']['forcedToolChoice']>
  enabledToolDescriptors: ToolDescriptor[]
  baseAllowedTools: string[]
  protectedTools: string[]
  toolExposure: {
    allowedTools: string[]
    droppedTools: string[]
    maxToolCount: Nullable<number>
  }
  promptBudget: Nullable<AgentRunPlan['prompt']['promptBudget']>
}

function prepareSoloRunPlanForTurn<TContext extends SoloRunPlanToolContext>(
  input: PrepareSoloRunPlanForTurnInput<TContext>
): PrepareSoloRunPlanForTurnResult {
  const requestedRunProfile = input.toolContext.codingSession.getRunProfile()
  const resolvedRunProfile =
    input.roleRuntime.runProfilePolicy ??
    resolveRunProfilePolicyForRuntime({
      requested: requestedRunProfile,
      contextWindow: input.roleRuntime.contextWindow,
      model: input.roleRuntime.model,
    })
  const runProfile = resolvedRunProfile.profile
  const runProfileDefinition = RunProfileDefinitions[runProfile]
  const effectiveContextWindow =
    input.roleRuntime.contextWindow ?? resolvedRunProfile.contextWindow
  input.toolContext.codingSession.setThinkingDepth?.(runProfileDefinition.defaults.thinkingDepth)
  input.toolContext.codingSession.setToolSurfaceProfile?.(
    runProfileDefinition.defaults.toolSurfaceProfile,
    `run profile ${runProfile}`
  )
  if (!runProfileDefinition.automaticToolCategories.isEmpty) {
    input.toolContext.codingSession.enableToolCategories(
      [...runProfileDefinition.automaticToolCategories],
      `run profile ${runProfile}`
    )
  }

  const runtimeToolCategories = input.toolContext.listToolCategories('all')
  const allowedToolCategoryIds = runtimeToolCategories
    .map((entry) => entry.category.id)
    .filter((categoryId) => input.toolContext.codingSession.isToolCategoryAllowed(categoryId))
  const toolSchemaCandidateTools = resolveSoloLoopTools({
    configuredTools: input.configuredTools,
    roleAllowedTools: input.roleAllowedTools,
    enabledToolNames: runtimeToolCategories.flatMap((entry) =>
      entry.tools.map((tool) => tool.name)
    ),
  })
  const runPlanTurnInput = {
    turn: input.turn,
    history: input.history,
    requestedRunProfile,
  } satisfies Pick<BuildAgentRunPlanInput, 'turn' | 'history' | 'requestedRunProfile'>
  const runPlanRuntimeInput = {
    roleRuntime: {
      providerId: input.roleRuntime.providerId,
      model: input.roleRuntime.model,
      contextWindow: effectiveContextWindow,
      runProfile,
      runProfileReason: resolvedRunProfile.reason,
      modelRequestOptions: input.roleRuntime.modelRequestOptions,
    },
  } satisfies Pick<BuildAgentRunPlanInput, 'roleRuntime'>
  const runPlanToolInput = {
    configuredTools: input.configuredTools ? [...input.configuredTools] : undefined,
    roleAllowedTools: [...input.roleAllowedTools],
    currentVisibleToolNames: input.toolContext.getCurrentVisibleToolNames(),
    enabledToolCategoryIds: input.toolContext.codingSession.getEnabledToolCategories(),
    budgetOverrideToolCategoryIds:
      input.toolContext.codingSession.getBudgetOverrideToolCategories(),
    budgetOverrideToolNames: input.toolContext.codingSession.getBudgetOverrideToolNames(),
    visibleEnabledToolCategories: input.toolContext.listToolCategories('enabled'),
    runtimeToolCategories,
    allowedToolCategoryIds,
    hasWorkspaceRoot: input.toolContext.hasWorkspaceRoot(),
    toolSchemaChars: input.toolRegistry.estimateToolSerializedCharsByName?.(
      input.toolContext,
      toolSchemaCandidateTools
    ),
    toolUsageScores: input.toolContext.codingSession.getToolUsageScores?.(),
  } satisfies Pick<
    BuildAgentRunPlanInput,
    | 'configuredTools'
    | 'roleAllowedTools'
    | 'currentVisibleToolNames'
    | 'enabledToolCategoryIds'
    | 'budgetOverrideToolCategoryIds'
    | 'budgetOverrideToolNames'
    | 'visibleEnabledToolCategories'
    | 'runtimeToolCategories'
    | 'allowedToolCategoryIds'
    | 'hasWorkspaceRoot'
    | 'toolSchemaChars'
    | 'toolUsageScores'
  >
  const runPlanRecoveryInput = {
    bootstrapState: input.bootstrapState,
    workspaceEvidenceSnapshot: input.toolContext.codingSession.getSnapshot(),
    collectNewlyEvictedPagedInTools: (evictedToolNames) =>
      input.toolContext.codingSession.collectNewlyEvictedPagedInTools?.(evictedToolNames) ??
      evictedToolNames,
  } satisfies Pick<
    BuildAgentRunPlanInput,
    'bootstrapState' | 'workspaceEvidenceSnapshot' | 'collectNewlyEvictedPagedInTools'
  >
  const runPlan = agentRunPlanComposer.build({
    ...runPlanTurnInput,
    ...runPlanRuntimeInput,
    ...runPlanToolInput,
    ...runPlanRecoveryInput,
  })

  if (!runPlan.capabilities.requestedCategories.isEmpty) {
    input.toolContext.codingSession.enableToolCategories(
      runPlan.capabilities.requestedCategories,
      'agent run plan: capability request'
    )
  }
  const zoneAllocation = runPlan.context.zoneAllocation
  input.toolContext.codingSession.setUsableContextWindowTokens?.(
    zoneAllocation.usableContextWindow
  )
  const allowedTools = runPlan.capabilities.residentToolNames
  const bootstrapToolChoice = runPlan.capabilities.forcedToolChoice ?? null
  input.setBootstrapState(runPlan.capabilities.bootstrapState)
  input.toolContext.setCurrentVisibleToolNames(allowedTools)

  for (const reminder of runPlan.prompt.internalReminders.filter(
    (entry) => entry.phase === 'before-model'
  )) {
    input.history.push(createInternalFollowUpMessage(reminder.text))
  }
  if (bootstrapToolChoice && runPlan.capabilities.bootstrapReminder) {
    input.log.info('tool-space bootstrap forced discovery', {
      turn: input.turn,
      toolName: bootstrapToolChoice.toolName,
      pageInCategories: runPlan.capabilities.requestedCategories,
    })
  }

  const enabledToolDescriptors = runtimeToolCategories
    .filter((entry) => runPlan.capabilities.enabledCategories.includes(entry.category.id))
    .flatMap((entry) => entry.tools)
  const baseAllowedTools = runPlan.capabilities.baseAllowedToolNames
  const protectedTools = runPlan.capabilities.protectedToolNames
  const toolExposure = {
    allowedTools,
    droppedTools: runPlan.capabilities.droppedToolNames,
    maxToolCount: runProfileDefinition.budget.maxToolCount,
  }

  return {
    resolvedRunProfile,
    runProfile,
    runProfileDefinition,
    runPlan,
    zoneAllocation,
    allowedTools,
    bootstrapToolChoice,
    enabledToolDescriptors,
    baseAllowedTools,
    protectedTools,
    toolExposure,
    promptBudget: runPlan.prompt.promptBudget ?? null,
  }
}

export { prepareSoloRunPlanForTurn }
export type {
  PrepareSoloRunPlanForTurnInput,
  PrepareSoloRunPlanForTurnResult,
  SoloRunPlanCodingSession,
  SoloRunPlanRoleRuntime,
  SoloRunPlanToolCategory,
  SoloRunPlanToolContext,
  SoloRunPlanToolRegistry,
}
