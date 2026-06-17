import { expandToolSpaceCategoryList } from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { RunProfileId, ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

import { resolveSoloLoopTools } from '../LoopRuntime'
import { applyRunProfileToolExposure } from '../RunProfile'
import {
  planToolSpaceBootstrap,
  type ToolSpaceBootstrapState,
} from '../ToolSpaceBootstrapPlanner'

import type { CapabilityRunPlan, ToolPageFault } from './AgentRunPlan'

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
  bootstrapState?: ToolSpaceBootstrapState
  collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => readonly string[]
}

export interface ResolveCapabilityPageFaultsInput {
  requestedForcedToolChoice?: LooseOptional<{ type: 'tool'; toolName: string }>
  resolvedForcedToolChoice?: LooseOptional<{ type: 'tool'; toolName: string }>
  enabledToolDescriptors: readonly ToolDescriptor[]
  baseAllowedToolNames: readonly string[]
  droppedToolNames: readonly string[]
  budgetOverrideToolNames: readonly string[]
  collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => readonly string[]
}

class CapabilityRunPlanner {
  private readonly workspaceExecuteCommandToolName = 'ws_run_command'
  private readonly workspaceCoreProtectedToolNames = new Set<string>([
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
    this.workspaceExecuteCommandToolName,
  ])

  public plan(input: PlanCapabilityRunInput): CapabilityRunPlan {
    const bootstrap = planToolSpaceBootstrap({
      messages: input.messages,
      currentVisibleToolNames: [
        ...new Set([...input.currentVisibleToolNames, 'tool_map']),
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
    const enabledToolCategories = this.resolveToolCategoriesForExposure({
      visibleEnabledToolCategories: input.visibleEnabledToolCategories,
      runtimeToolCategories: input.runtimeToolCategories,
      enabledToolCategoryIds: nextEnabledCategoryIds,
      budgetOverrideToolCategoryIds: nextBudgetOverrideCategoryIds,
    })
    const toolArtifacts = this.collectCapabilityToolArtifacts({
      enabledToolCategories,
      budgetOverrideToolCategoryIds: nextBudgetOverrideCategoryIds,
      budgetOverrideToolNames: input.budgetOverrideToolNames,
    })
    const protectedToolNames = toolArtifacts.protectedToolNames
    const enabledToolDescriptors = toolArtifacts.enabledToolDescriptors
    const baseAllowedToolNames = resolveSoloLoopTools({
      configuredTools: input.configuredTools,
      roleAllowedTools: input.roleAllowedTools,
      enabledToolNames: toolArtifacts.enabledToolNames,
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
    const pageFaults = this.resolvePageFaults({
      requestedForcedToolChoice: bootstrap.forcedToolChoice,
      resolvedForcedToolChoice: forcedToolChoice,
      enabledToolDescriptors,
      baseAllowedToolNames,
      droppedToolNames: exposure.droppedTools,
      budgetOverrideToolNames: input.budgetOverrideToolNames,
      collectNewlyEvictedPagedInTools: input.collectNewlyEvictedPagedInTools,
    })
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

  public resolveToolCategoriesForExposure<TTool extends { name: string }>(input: {
    visibleEnabledToolCategories: Array<ToolCategory<TTool>>
    runtimeToolCategories: Array<ToolCategory<TTool>>
    enabledToolCategoryIds: readonly ToolCategoryId[]
    budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
  }): Array<ToolCategory<TTool>> {
    const merged = new Map<ToolCategoryId, ToolCategory<TTool>>()
    const recoverableCategoryIds = new Set(
      expandToolSpaceCategoryList([
        ...input.enabledToolCategoryIds,
        ...input.budgetOverrideToolCategoryIds,
      ])
    )

    for (const entry of input.visibleEnabledToolCategories) {
      this.mergeToolCategory(merged, entry)
    }
    for (const entry of input.runtimeToolCategories) {
      if (recoverableCategoryIds.has(entry.category.id)) {
        this.mergeToolCategory(merged, entry)
      }
    }

    return [...merged.values()]
  }

  public resolveProtectedTools(input: {
    enabledToolCategories: Array<ToolCategory<{ name: string }>>
    budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
    budgetOverrideToolNames: readonly string[]
  }): string[] {
    return this.collectCapabilityToolArtifacts(input).protectedToolNames
  }

  private collectCapabilityToolArtifacts<TTool extends { name: string }>(input: {
    enabledToolCategories: Array<ToolCategory<TTool>>
    budgetOverrideToolCategoryIds: readonly ToolCategoryId[]
    budgetOverrideToolNames: readonly string[]
  }): {
    enabledToolDescriptors: TTool[]
    enabledToolNames: string[]
    protectedToolNames: string[]
  } {
    const protectedTools = new Set<string>()
    const budgetOverrideCategorySet = new Set(input.budgetOverrideToolCategoryIds)
    const enabledToolDescriptors: TTool[] = []
    const enabledToolNames: string[] = []
    const enabledToolNameSet = new Set<string>()
    let workspaceEnabled = false

    for (const entry of input.enabledToolCategories) {
      if (entry.category.id.startsWith('workspace-')) {
        workspaceEnabled = true
      }
      for (const tool of entry.tools) {
        enabledToolDescriptors.push(tool)
        enabledToolNames.push(tool.name)
        enabledToolNameSet.add(tool.name)
        if (budgetOverrideCategorySet.has(entry.category.id)) {
          protectedTools.add(tool.name)
        }
      }
    }

    if (workspaceEnabled) {
      for (const toolName of this.workspaceCoreProtectedToolNames) {
        if (enabledToolNameSet.has(toolName)) {
          protectedTools.add(toolName)
        }
      }
    }

    for (const toolName of input.budgetOverrideToolNames) {
      if (!enabledToolNameSet.has(toolName)) {
        enabledToolNames.push(toolName)
        enabledToolNameSet.add(toolName)
      }
      protectedTools.add(toolName)
    }

    return {
      enabledToolDescriptors,
      enabledToolNames,
      protectedToolNames: [...protectedTools],
    }
  }

  public resolvePageFaults(input: ResolveCapabilityPageFaultsInput): ToolPageFault[] {
    const forcedToolPageFaults =
      input.requestedForcedToolChoice && !input.resolvedForcedToolChoice
        ? [
            this.resolveForcedToolPageFault({
              toolName: input.requestedForcedToolChoice.toolName,
              enabledToolDescriptors: input.enabledToolDescriptors,
              baseAllowedToolNames: input.baseAllowedToolNames,
              droppedToolNames: input.droppedToolNames,
            }),
          ]
        : []

    return this.dedupePageFaults([
      ...forcedToolPageFaults,
      ...this.resolvePagedInToolEvictionPageFaults({
        budgetOverrideToolNames: input.budgetOverrideToolNames,
        droppedToolNames: input.droppedToolNames,
        enabledToolDescriptors: input.enabledToolDescriptors,
        collectNewlyEvictedPagedInTools: input.collectNewlyEvictedPagedInTools,
      }),
    ])
  }

  private mergeToolCategory<TTool extends { name: string }>(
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

  private resolveForcedToolPageFault(input: {
    toolName: string
    enabledToolDescriptors: readonly ToolDescriptor[]
    baseAllowedToolNames: readonly string[]
    droppedToolNames: readonly string[]
  }): ToolPageFault {
    const descriptor = input.enabledToolDescriptors.find((tool) => tool.name === input.toolName)
    const category = descriptor?.categoryId ? { categoryId: descriptor.categoryId } : {}
    if (input.droppedToolNames.includes(input.toolName)) return {
        toolName: input.toolName,
        ...category,
        reason: 'schema-budget',
        recoveryHint: 'page-out-other-tools',
      }

    if (!input.baseAllowedToolNames.includes(input.toolName)) return {
        toolName: input.toolName,
        ...category,
        reason: 'role-boundary',
        recoveryHint: 'stop',
      }

    return {
      toolName: input.toolName,
      ...category,
      reason: 'runtime-unavailable',
      recoveryHint: 'request-user-action',
    }
  }

  private resolvePagedInToolEvictionPageFaults(input: {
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
      if (seen.has(toolName)) return []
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

  private dedupePageFaults(pageFaults: readonly ToolPageFault[]): ToolPageFault[] {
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
}

const capabilityRunPlanner = new CapabilityRunPlanner()

export { CapabilityRunPlanner,capabilityRunPlanner }
