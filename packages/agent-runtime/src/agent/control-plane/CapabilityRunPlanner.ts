import { expandWorkspaceBundleInCategoryList } from '@velaros/core/constants/toolCategories'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { RunProfileId, ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

import { resolveSoloLoopTools } from '../LoopRuntime'
import { applyRunProfileToolExposure } from '../RunProfile'
import {
  planToolSpaceBootstrap,
  type ToolSpaceBootstrapState,
} from '../ToolSpaceBootstrapPlanner'

import type { CapabilityRunPlan, ToolPageFault } from './AgentRunPlan'

const WorkspaceExecuteCommandToolName = 'velaros_workspace_run_command'
const WorkspaceCoreProtectedToolNames = new Set<string>([
  WorkspaceKernelToolNames.status,
  WorkspaceKernelToolNames.read,
  WorkspaceKernelToolNames.stat,
  WorkspaceKernelToolNames.search,
  WorkspaceKernelToolNames.listFiles,
  WorkspaceKernelToolNames.diff,
  WorkspaceKernelToolNames.prepareEdit,
  WorkspaceKernelToolNames.commitEdit,
  WorkspaceKernelToolNames.applyEdit,
  WorkspaceKernelToolNames.validate,
  WorkspaceExecuteCommandToolName,
])

interface ToolCategory<TTool extends { name: string } = ToolDescriptor> {
  category: { id: ToolCategoryId }
  tools: TTool[]
}

export interface PlanCapabilityRunInput {
  messages: Parameters<typeof planToolSpaceBootstrap>[0]['messages']
  runProfile: RunProfileId
  configuredTools?: string[]
  roleAllowedTools: string[]
  currentVisibleToolNames: readonly string[]
  enabledToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolNames: readonly string[]
  visibleEnabledToolCategories: Array<ToolCategory<ToolDescriptor>>
  runtimeToolCategories: Array<ToolCategory<ToolDescriptor>>
  allowedToolCategoryIds: readonly ToolCategoryId[]
  hasWorkspaceRoot: boolean
  turn: number
  toolSchemaChars?: Readonly<Record<string, number>>
  toolSchemaCharBudget: number
  toolUsageScores?: Readonly<Record<string, number>>
  bootstrapState?: ToolSpaceBootstrapState | undefined
  collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => readonly string[]
}

function mergeToolCategory<TTool extends { name: string }>(
  target: Map<ToolCategoryId, ToolCategory<TTool>>,
  entry: ToolCategory<TTool>
): void {
  const existing = target.get(entry.category.id)
  if (!existing) {
    target.set(entry.category.id, { category: entry.category, tools: [...entry.tools] })
    return
  }

  const existingToolNames = new Set(existing.tools.map((tool) => tool.name))
  for (const tool of entry.tools) {
    if (!existingToolNames.has(tool.name)) {
      existing.tools.push(tool)
      existingToolNames.add(tool.name)
    }
  }
}

function resolveToolCategoriesForExposure<TTool extends { name: string }>(input: {
  visibleEnabledToolCategories: Array<ToolCategory<TTool>>
  runtimeToolCategories: Array<ToolCategory<TTool>>
  enabledToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
}): Array<ToolCategory<TTool>> {
  const merged = new Map<ToolCategoryId, ToolCategory<TTool>>()
  const recoverableCategoryIds = new Set(
    expandWorkspaceBundleInCategoryList([
      ...input.enabledToolCategoryIds,
      ...input.budgetOverrideToolCategoryIds,
    ])
  )

  for (const entry of input.visibleEnabledToolCategories) {
    mergeToolCategory(merged, entry)
  }
  for (const entry of input.runtimeToolCategories) {
    if (recoverableCategoryIds.has(entry.category.id)) {
      mergeToolCategory(merged, entry)
    }
  }

  return [...merged.values()]
}

function resolveProtectedTools(input: {
  enabledToolCategories: Array<ToolCategory<{ name: string }>>
  budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
  budgetOverrideToolNames: readonly string[]
}): string[] {
  const protectedTools = new Set<string>()
  const budgetOverrideCategorySet = new Set(input.budgetOverrideToolCategoryIds)
  const enabledToolNames = new Set(
    input.enabledToolCategories.flatMap((entry) => entry.tools.map((tool) => tool.name))
  )
  const workspaceEnabled = input.enabledToolCategories.some((entry) =>
    entry.category.id.startsWith('workspace-')
  )

  for (const entry of input.enabledToolCategories) {
    if (!budgetOverrideCategorySet.has(entry.category.id)) {
      continue
    }
    for (const tool of entry.tools) {
      protectedTools.add(tool.name)
    }
  }

  if (workspaceEnabled) {
    for (const toolName of WorkspaceCoreProtectedToolNames) {
      if (enabledToolNames.has(toolName)) {
        protectedTools.add(toolName)
      }
    }
  }

  for (const toolName of input.budgetOverrideToolNames) {
    protectedTools.add(toolName)
  }

  return [...protectedTools]
}

function resolveForcedToolPageFault(input: {
  toolName: string
  enabledToolDescriptors: readonly ToolDescriptor[]
  baseAllowedToolNames: readonly string[]
  droppedToolNames: readonly string[]
}): ToolPageFault {
  const descriptor = input.enabledToolDescriptors.find((tool) => tool.name === input.toolName)
  const category = descriptor?.categoryId ? { categoryId: descriptor.categoryId } : {}
  if (input.droppedToolNames.includes(input.toolName)) {
    return {
      toolName: input.toolName,
      ...category,
      reason: 'schema-budget',
      recoveryHint: 'page-out-other-tools',
    }
  }

  if (!input.baseAllowedToolNames.includes(input.toolName)) {
    return {
      toolName: input.toolName,
      ...category,
      reason: 'role-boundary',
      recoveryHint: 'stop',
    }
  }

  return {
    toolName: input.toolName,
    ...category,
    reason: 'runtime-unavailable',
    recoveryHint: 'request-user-action',
  }
}

function resolvePagedInToolEvictionPageFaults(input: {
  budgetOverrideToolNames: readonly string[]
  droppedToolNames: readonly string[]
  enabledToolDescriptors: readonly ToolDescriptor[]
  collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => readonly string[]
}): ToolPageFault[] {
  const pagedIn = new Set(input.budgetOverrideToolNames)
  const evicted = input.droppedToolNames.filter((toolName) => pagedIn.has(toolName))
  if (evicted.isEmpty) {
    input.collectNewlyEvictedPagedInTools?.([])
    return []
  }

  const evictedSet = new Set(evicted)
  const newlyEvicted =
    input.collectNewlyEvictedPagedInTools?.(evicted)?.filter((toolName) =>
      evictedSet.has(toolName)
    ) ?? evicted
  const seen = new Set<string>()

  return newlyEvicted.flatMap((toolName) => {
    if (seen.has(toolName)) {
      return []
    }
    seen.add(toolName)

    const descriptor = input.enabledToolDescriptors.find((tool) => tool.name === toolName)
    const category = descriptor?.categoryId ? { categoryId: descriptor.categoryId } : {}
    return [
      {
        toolName,
        ...category,
        reason: 'schema-budget' as const,
        recoveryHint: 'page-out-other-tools' as const,
      },
    ]
  })
}

function dedupePageFaults(pageFaults: readonly ToolPageFault[]): ToolPageFault[] {
  const seen = new Set<string>()
  const deduped: ToolPageFault[] = []
  for (const pageFault of pageFaults) {
    const key = `${pageFault.toolName}:${pageFault.reason}:${pageFault.recoveryHint}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    deduped.push(pageFault)
  }

  return deduped
}

function planCapabilityRun(input: PlanCapabilityRunInput): CapabilityRunPlan {
  const bootstrap = planToolSpaceBootstrap({
    messages: input.messages,
    currentVisibleToolNames: [
      ...new Set([...input.currentVisibleToolNames, 'tool_map', 'tool_find']),
    ],
    enabledToolCategories: input.enabledToolCategoryIds,
    allowedToolCategories: input.allowedToolCategoryIds,
    hasWorkspaceRoot: input.hasWorkspaceRoot,
    turn: input.turn,
    state: input.bootstrapState,
  })
  const nextEnabledCategoryIds = [
    ...new Set([...input.enabledToolCategoryIds, ...bootstrap.pageInCategories]),
  ]
  const nextBudgetOverrideCategoryIds = [
    ...new Set([...input.budgetOverrideToolCategoryIds, ...bootstrap.pageInCategories]),
  ]
  const enabledToolCategories = resolveToolCategoriesForExposure({
    visibleEnabledToolCategories: input.visibleEnabledToolCategories,
    runtimeToolCategories: input.runtimeToolCategories,
    enabledToolCategoryIds: nextEnabledCategoryIds,
    budgetOverrideToolCategoryIds: nextBudgetOverrideCategoryIds,
  })
  const protectedToolNames = resolveProtectedTools({
    enabledToolCategories,
    budgetOverrideToolCategoryIds: nextBudgetOverrideCategoryIds,
    budgetOverrideToolNames: input.budgetOverrideToolNames,
  })
  const enabledToolDescriptors = enabledToolCategories.flatMap((entry) => entry.tools)
  const baseAllowedToolNames = resolveSoloLoopTools({
    configuredTools: input.configuredTools,
    roleAllowedTools: input.roleAllowedTools,
    enabledToolNames: enabledToolDescriptors.map((tool) => tool.name),
  })
  const exposure = applyRunProfileToolExposure(baseAllowedToolNames, input.runProfile, {
    protectedTools: protectedToolNames,
    toolDescriptors: enabledToolDescriptors,
    toolSchemaChars: input.toolSchemaChars,
    maxToolSchemaCharsOverride: input.toolSchemaCharBudget,
    toolUsageScores: input.toolUsageScores,
  })
  const forcedToolChoice =
    bootstrap.forcedToolChoice && exposure.allowedTools.includes(bootstrap.forcedToolChoice.toolName)
      ? bootstrap.forcedToolChoice
      : null
  const forcedToolPageFaults: ToolPageFault[] =
    bootstrap.forcedToolChoice && !forcedToolChoice
      ? [
          resolveForcedToolPageFault({
            toolName: bootstrap.forcedToolChoice.toolName,
            enabledToolDescriptors,
            baseAllowedToolNames,
            droppedToolNames: exposure.droppedTools,
          }),
        ]
      : []
  const pageFaults = dedupePageFaults([
    ...forcedToolPageFaults,
    ...resolvePagedInToolEvictionPageFaults({
      budgetOverrideToolNames: input.budgetOverrideToolNames,
      droppedToolNames: exposure.droppedTools,
      enabledToolDescriptors,
      collectNewlyEvictedPagedInTools: input.collectNewlyEvictedPagedInTools,
    }),
  ])
  const plan: CapabilityRunPlan = {
    requestedCategories: bootstrap.pageInCategories,
    enabledCategories: nextEnabledCategoryIds,
    protectedToolNames,
    baseAllowedToolNames,
    residentToolNames: exposure.allowedTools,
    droppedToolNames: exposure.droppedTools,
    pageFaults,
    bootstrapState: forcedToolChoice ? bootstrap.nextState : input.bootstrapState ?? {},
  }

  if (forcedToolChoice) {
    plan.forcedToolChoice = forcedToolChoice
  }
  if (forcedToolChoice && bootstrap.internalReminder) {
    plan.bootstrapReminder = bootstrap.internalReminder
  }

  return plan
}

export { planCapabilityRun, resolveProtectedTools, resolveToolCategoriesForExposure }
