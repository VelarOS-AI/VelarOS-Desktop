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
  type SessionToolAllocatorPlan,
  type ToolAllocatorRequest,
} from './control-plane'
import { createInternalFollowUpMessage } from './history'
import { extractLatestUserTextFromMessages } from './IntentSignals'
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
  enableToolNames?(toolNames: string[], reason?: string): string[]
  getEnabledToolCategories(): ToolCategoryId[]
  getBudgetOverrideToolCategories(): ToolCategoryId[]
  getBudgetOverrideToolNames(): string[]
  drainToolAllocatorRequests?(): ToolAllocatorRequest[]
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
  describeToolInputSchema?(toolName: string): Nullable<{
    profileId: ToolSurfaceProfileId | 'base'
    description: string
    schema: unknown
  }>
  listToolCategories(scope?: 'enabled' | 'all' | 'system-enabled' | 'catalog'): Array<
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

interface SoloRunPlanToolAllocator {
  plan(input: {
    turn: number
    latestUserText: string
    requests: readonly ToolAllocatorRequest[]
    runtimeToolCategories: Array<SoloRunPlanToolCategory<ToolDescriptor>>
    catalogToolCategories?: Array<SoloRunPlanToolCategory<ToolDescriptor>>
    enabledToolCategoryIds: readonly ToolCategoryId[]
    allowedToolCategoryIds: readonly ToolCategoryId[]
    hasWorkspaceRoot: boolean
    toolInputSchemasByName?: Readonly<Record<string, unknown>>
  }): SessionToolAllocatorPlan | Promise<SessionToolAllocatorPlan>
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
  toolAllocator?: SoloRunPlanToolAllocator
  toolAllocatorRequests?: readonly ToolAllocatorRequest[]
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
  toolAllocatorPlan: Nullable<SessionToolAllocatorPlan>
}

function collectToolInputSchemas<TContext extends SoloRunPlanToolContext>(
  toolContext: TContext,
  runtimeToolCategories: readonly SoloRunPlanToolCategory<ToolDescriptor>[]
): Readonly<Record<string, unknown>> | undefined {
  if (!toolContext.describeToolInputSchema) return undefined

  const schemasByName: Record<string, unknown> = {}
  for (const toolName of runtimeToolCategories.flatMap((entry) =>
    entry.tools.map((tool) => tool.name)
  )) {
    const described = toolContext.describeToolInputSchema(toolName)
    if (!described) continue
    schemasByName[toolName] = described.schema
  }

  return !Object.keys(schemasByName).isEmpty ? schemasByName : undefined
}

function mergeToolCategoryCatalog(
  categories: readonly SoloRunPlanToolCategory<ToolDescriptor>[]
): Array<SoloRunPlanToolCategory<ToolDescriptor>> {
  const merged = new Map<ToolCategoryId, SoloRunPlanToolCategory<ToolDescriptor>>()
  const seenToolsByCategory = new Map<ToolCategoryId, Set<string>>()

  for (const entry of categories) {
    const existing = merged.get(entry.category.id)
    if (!existing) {
      merged.set(entry.category.id, {
        category: entry.category,
        tools: [],
      })
      seenToolsByCategory.set(entry.category.id, new Set())
    }

    const target = merged.get(entry.category.id)
    const seenTools = seenToolsByCategory.get(entry.category.id)
    if (!target || !seenTools) continue
    for (const tool of entry.tools) {
      if (seenTools.has(tool.name)) continue
      seenTools.add(tool.name)
      target.tools.push(tool)
    }
  }

  return [...merged.values()]
}

async function prepareSoloRunPlanForTurn<TContext extends SoloRunPlanToolContext>(
  input: PrepareSoloRunPlanForTurnInput<TContext>
): Promise<PrepareSoloRunPlanForTurnResult> {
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
  const allocatorCatalogToolCategories = mergeToolCategoryCatalog([
    ...runtimeToolCategories,
    ...input.toolContext.listToolCategories('catalog'),
  ])
  const allowedToolCategoryIds = allocatorCatalogToolCategories
    .map((entry) => entry.category.id)
    .filter((categoryId) => input.toolContext.codingSession.isToolCategoryAllowed(categoryId))
  const toolAllocatorRequests = input.toolAllocatorRequests
    ? [...input.toolAllocatorRequests]
    : input.toolContext.codingSession.drainToolAllocatorRequests?.() ?? []
  const toolAllocatorPlan = input.toolAllocator
    ? await input.toolAllocator.plan({
        turn: input.turn,
        latestUserText: extractLatestUserTextFromMessages(input.history) ?? '',
        requests: toolAllocatorRequests,
        runtimeToolCategories,
        catalogToolCategories: allocatorCatalogToolCategories,
        enabledToolCategoryIds: input.toolContext.codingSession.getEnabledToolCategories(),
        allowedToolCategoryIds,
        hasWorkspaceRoot: input.toolContext.hasWorkspaceRoot(),
        toolInputSchemasByName: collectToolInputSchemas(
          input.toolContext,
          allocatorCatalogToolCategories
        ),
      })
    : null
  if (toolAllocatorPlan) {
    if (toolAllocatorPlan.advisor.error) {
      input.log.info('tool allocator advisor fallback', {
        turn: input.turn,
        message: toolAllocatorPlan.advisor.message,
        error: toolAllocatorPlan.advisor.error,
      })
    }
    if (!toolAllocatorPlan.grantedCategoryIds.isEmpty) {
      input.toolContext.codingSession.enableToolCategories(
        toolAllocatorPlan.grantedCategoryIds,
        'tool allocator lease'
      )
    }
    if (!toolAllocatorPlan.grantedToolNames.isEmpty) {
      input.toolContext.codingSession.enableToolNames?.(
        toolAllocatorPlan.grantedToolNames,
        'tool allocator lease'
      )
    }
  }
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
  const bootstrapToolChoice = toNullable(runPlan.capabilities.forcedToolChoice)
  input.setBootstrapState(runPlan.capabilities.bootstrapState)
  input.toolContext.setCurrentVisibleToolNames(allowedTools)

  for (const reminder of runPlan.prompt.internalReminders.filter(
    (entry) => entry.phase === 'before-model'
  )) {
    input.history.push(createInternalFollowUpMessage(reminder.text))
  }
  if (toolAllocatorPlan && toolAllocatorRequests.length > 0) {
    input.history.push(createInternalFollowUpMessage(`[系统] 工具分配器：${toolAllocatorPlan.message}`))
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
    promptBudget: toNullable(runPlan.prompt.promptBudget),
    toolAllocatorPlan,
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
