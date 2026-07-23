import { isEmpty } from '@velaros/core'
import { expandToolSpaceCategoryList } from '@velaros/core/constants/toolSpacePolicy'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import { getSpaceDescriptor } from '@velaros/core/spaces/spaceDescriptors'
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
  // 阶段①查表化(宪章 §2):空间常驻集/剔除集读预制 descriptor,不再直引 residentTools 常量。
  // descriptor 字段即引用同一权威数组,逐字节等价;这是 agent-runtime 消费空间 descriptor 的试点。
  /** browser space 一进来就常驻的核心工具(仅在 browser 类别启用时 materialize)。 */
  private readonly browserSpaceResidentToolNames: readonly string[] =
    getSpaceDescriptor(WorkspaceSpaceKind.Browser).residentToolNames
  /** browser space 要从默认常驻集剔除的项目 setup 工具(仍可 tool_map 发现/page-in)。 */
  private readonly browserSpaceExcludedResidentToolNameSet = new Set<string>(
    getSpaceDescriptor(WorkspaceSpaceKind.Browser).excludedResidentToolNames
  )
  /** project space 一进来就常驻的核心工作集(仅在 workspace 类别启用时 materialize)。 */
  private readonly projectSpaceResidentToolNames: readonly string[] =
    getSpaceDescriptor(WorkspaceSpaceKind.Project).residentToolNames
  // 保护集必须对齐桌面真实注册面(read/stat/search/listFiles/symbols/diff/edit/rollback):
  // status/prepareEdit/commitEdit/applyEdit/validate 只存在于 workspace 包的 spec 面
  // (MCP/CLI),桌面从不暴露——挂在这里等于保护不存在的工具(审计抓出的陈旧指针)。
  private readonly workspaceCoreProtectedToolNames = new Set<string>([
    WorkspaceKernelToolNames.read,
    WorkspaceKernelToolNames.stat,
    WorkspaceKernelToolNames.search,
    WorkspaceKernelToolNames.listFiles,
    WorkspaceKernelToolNames.symbols,
    WorkspaceKernelToolNames.diff,
    WorkspaceKernelToolNames.edit,
    WorkspaceKernelToolNames.rollback,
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
    const rawBaseAllowedToolNames = resolveSoloLoopTools({
      configuredTools: input.configuredTools,
      roleAllowedTools: input.roleAllowedTools,
      enabledToolNames: toolArtifacts.enabledToolNames,
    })
    // browser space 正向编排常驻集:注入 browser 核心工具、剔除泄漏进来的项目 setup 工具。
    const browserSpaceResidency = this.resolveBrowserSpaceResidency({
      browserSpaceActive: input.enabledToolCategoryIds.includes('browser'),
      baseAllowedToolNames: rawBaseAllowedToolNames,
      enabledToolNames: toolArtifacts.enabledToolNames,
    })
    // project space 正向编排常驻集:项目空间无条件注入 workspace 核心工作集(读/搜/列/看/写/跑),
    // 免去每次先 tool_map→tool_replace 换入 workspace 能力的仪式。
    const projectSpaceResidency = this.resolveProjectSpaceResidency({
      projectSpaceActive: input.hasWorkspaceRoot,
      baseAllowedToolNames: browserSpaceResidency.baseAllowedToolNames,
      enabledToolNames: toolArtifacts.enabledToolNames,
    })
    const baseAllowedToolNames = projectSpaceResidency.baseAllowedToolNames
    // browser / project 核心工具进 protected,保证预算收紧时也不被换出(它们正是各自空间的主体)。
    const spaceResidentToolNames = [
      ...browserSpaceResidency.browserResidentToolNames,
      ...projectSpaceResidency.projectResidentToolNames,
    ]
    const effectiveProtectedToolNames = isEmpty(spaceResidentToolNames)
      ? protectedToolNames
      : [
          ...new Set([
            ...protectedToolNames,
            ...spaceResidentToolNames,
          ]),
        ]
    const exposure = applyRunProfileToolExposure(baseAllowedToolNames, input.runProfile, {
      protectedTools: effectiveProtectedToolNames,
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
      protectedToolNames: effectiveProtectedToolNames,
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

  /**
   * 按空间正向编排 browser space 的常驻集。
   *
   * 全局 bootstrap 列表(roleAllowedTools)不含 browser 工具、却含被覆盖进 'general' 的
   * workspace_roots/workspace_add_root。进入 browser space 时:注入实际已启用的 browser 核心
   * 工具作为常驻,并剔除泄漏进来的项目 setup 工具。browserSpaceActive 用 'browser' 类别是否
   * 启用判断——该类别 scope=browser、tier=space-base,只在 browser space 自动启用,是可靠代理。
   */
  private resolveBrowserSpaceResidency(input: {
    browserSpaceActive: boolean
    baseAllowedToolNames: string[]
    enabledToolNames: readonly string[]
  }): { baseAllowedToolNames: string[]; browserResidentToolNames: string[] } {
    if (!input.browserSpaceActive) return {
        baseAllowedToolNames: input.baseAllowedToolNames,
        browserResidentToolNames: [],
      }

    const enabledToolNameSet = new Set(input.enabledToolNames)
    // 只 materialize 真正注册/启用的 browser 核心工具,未注册的名字静默跳过。
    const browserResidentToolNames = this.browserSpaceResidentToolNames.filter((toolName) =>
      enabledToolNameSet.has(toolName)
    )
    // 剔除泄漏进 browser space 的项目 setup 工具;它们仍在 enabledToolNames 里,可被 tool_map
    // 发现、按需 page-in,只是不再默认占用可见工具位。
    const baseWithoutExcluded = input.baseAllowedToolNames.filter(
      (toolName) => !this.browserSpaceExcludedResidentToolNameSet.has(toolName)
    )
    return {
      baseAllowedToolNames: [...new Set([...baseWithoutExcluded, ...browserResidentToolNames])],
      browserResidentToolNames,
    }
  }

  /**
   * 按空间正向编排 project space 的常驻集。
   *
   * 全局 bootstrap 列表按 run profile 分档(compact 档 ws_run_command 要 balanced 才常驻、
   * ws_list_files/ws_file_stat 根本不常驻),导致项目空间在低推理档下也得先 tool_map→tool_replace
   * 换入 workspace 能力才能干活。项目空间的本职就是读写执行,这里无条件把 workspace 核心工作集
   * 拉成常驻(仅注入真正注册/启用的工具),不再依赖 profile 分档。projectSpaceActive 用
   * hasWorkspaceRoot 判断——有项目 root 即项目空间(见 access-policy)。
   */
  private resolveProjectSpaceResidency(input: {
    projectSpaceActive: boolean
    baseAllowedToolNames: string[]
    enabledToolNames: readonly string[]
  }): { baseAllowedToolNames: string[]; projectResidentToolNames: string[] } {
    if (!input.projectSpaceActive) return {
        baseAllowedToolNames: input.baseAllowedToolNames,
        projectResidentToolNames: [],
      }

    const enabledToolNameSet = new Set(input.enabledToolNames)
    // 只 materialize 真正注册/启用的 workspace 核心工具,未注册的名字静默跳过。
    const projectResidentToolNames = this.projectSpaceResidentToolNames.filter((toolName) =>
      enabledToolNameSet.has(toolName)
    )
    return {
      baseAllowedToolNames: [
        ...new Set([...input.baseAllowedToolNames, ...projectResidentToolNames]),
      ],
      projectResidentToolNames,
    }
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
    if (isEmpty(evicted)) {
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
