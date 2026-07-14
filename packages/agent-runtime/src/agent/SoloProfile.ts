import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { AgentRoleId, AgentSkillDescriptor, ChatPromptFeatureId } from '@velaros/core/types'

import type { AgentRoleToolCategoryResolver } from './RolePolicy'
import { AgentRolePolicy } from './RolePolicy'
import type { AgentRoleDefinition, AgentRoleResolution } from './RoleTypes'

interface SoloProfileSkillRepository {
  getSkillMarkdownForRole(
    roleId: AgentRoleId,
    selectedSkillIds?: string[],
    promptFeatures?: readonly ChatPromptFeatureId[],
    workspaceSpace?: WorkspaceSpaceKind,
    workspaceRoot?: Nullable<string>
  ): string
  listSkillsForRole(
    roleId: AgentRoleId,
    selectedSkillIds?: string[],
    workspaceSpace?: WorkspaceSpaceKind,
    workspaceRoot?: Nullable<string>
  ): AgentSkillDescriptor[]
}

/** 显式选中技能的 allowed-tools 并集；没有任何选中技能声明门控时返回 null（不限制）。 */
function resolveSelectedSkillAllowedTools(
  skillDescriptors: readonly AgentSkillDescriptor[],
  selectedSkillIds: readonly string[] | undefined
): Nullable<string[]> {
  const selected = new Set((selectedSkillIds ?? []).map((id) => id.trim()).filter(Boolean))
  if (selected.size === 0) return null
  const union = new Set<string>()
  let declared = false
  for (const descriptor of skillDescriptors) {
    if (!selected.has(descriptor.id) || !descriptor.allowedTools?.length) continue
    declared = true
    for (const toolName of descriptor.allowedTools) union.add(toolName)
  }
  return declared ? [...union] : null
}

class SoloProfile {
  private readonly policy: AgentRolePolicy

  constructor(
    private readonly skillRepository: SoloProfileSkillRepository,
    categoryResolver: AgentRoleToolCategoryResolver
  ) {
    this.policy = new AgentRolePolicy(categoryResolver)
  }

  public resolve(options: {
    browserModeActive: boolean
    knownToolNames: string[]
    hasWorkspaceRoot: boolean
    selectedSkillIds?: string[]
    promptFeatures?: readonly ChatPromptFeatureId[]
    activeWorkspaceSpace?: WorkspaceSpaceKind
    /** 当前会话活跃项目根；项目级技能按它做根级精筛。 */
    activeWorkspaceRoot?: Nullable<string>
    /** 当前 surface 可在执行中切换空间；allow-list 不能冻结在初始空间。 */
    allowRuntimeWorkspaceSwitching?: boolean
    /** 当前 surface 必须从模型和发现面移除的工具。 */
    hiddenToolNames?: readonly string[]
    /** 是否允许模型把复杂任务继续派发给子 Agent。 */
    allowSubAgents: boolean
  }): AgentRoleResolution {
    const hiddenToolNames = new Set(options.hiddenToolNames ?? [])
    const knownToolNames = options.knownToolNames.filter((name) => !hiddenToolNames.has(name))
    const allowSubAgents = options.allowSubAgents
    const workbenchSpaceSwitchingGuidance = options.allowRuntimeWorkspaceSwitching
      ? [
          '',
          '# Workbench workspace identity',
          '',
          allowSubAgents
            ? '- Project 身份可以用 dispatch_agent 在当前项目或其他已登记项目中工作；System/Browser 身份禁止派发。'
            : '- 当前身份不提供子 Agent 派发；需要跨项目时先切回 Project。',
          allowSubAgents
            ? '- 跨项目前先用 workspace_roots 确认 Workspace proxies；项目已明确但未登记时，workspace_add_root 只登记而不切换 Workbench 绑定。'
            : null,
          '- 需要系统、项目或浏览器能力时，使用 workbench_switch_workspace 主动切换当前唯一身份。',
          '- 三套空间工具始终互斥；切换后只使用新身份的工具，完成跨空间步骤时再显式切回。',
          '- 默认从项目身份开始；打开本地页面调试时切到 browser 并提供 URL，受控页面会显示在 Workbench 编辑区。',
        ].filter(Boolean).join('\n')
      : ''
    const baseSkillMarkdown = this.skillRepository.getSkillMarkdownForRole(
      'solo-agent',
      options.selectedSkillIds,
      options.promptFeatures,
      options.activeWorkspaceSpace,
      options.activeWorkspaceRoot
    )
    const skillDescriptors = this.skillRepository.listSkillsForRole(
      'solo-agent',
      options.selectedSkillIds,
      options.activeWorkspaceSpace,
      options.activeWorkspaceRoot
    )
    const contract: AgentRoleDefinition = {
      id: 'solo-agent',
      label: 'Primary worker',
      description: '统一主 Agent worker。',
      skillMarkdown: `${baseSkillMarkdown}${workbenchSpaceSwitchingGuidance}`,
      toolNames: knownToolNames,
      workspacePolicy: 'ignore',
      allowedNextRoles: [],
      workflowTypes: ['system-task'],
      responsibilities: [
        options.allowRuntimeWorkspaceSwitching
          ? allowSubAgents
            ? '直接使用当前 Project 能力完成任务；跨项目工作交给 dispatch_agent，跨空间时用 workbench_switch_workspace。'
            : '直接使用当前空间能力完成任务；需要派发时先切回 Project。'
          : allowSubAgents
            ? '直接使用当前系统已开放的工具能力完成任务；复杂独立子任务可通过 dispatch_agent 按需派发。'
            : '直接使用当前 surface 明确开放的工具完成任务；不要寻找、请求或派发子 Agent。',
        options.allowRuntimeWorkspaceSwitching
          ? '系统、项目与浏览器工作空间互斥；切换后只保留当前身份能力，子 Agent 仅在 Project 可用。'
          : allowSubAgents
            ? '系统、项目与浏览器工作空间互斥；当前 Project 可派子 Agent 到其他项目，不派往 System/Browser。'
            : '系统、项目与浏览器工作空间互斥；当前 System/Browser 身份不派子 Agent，需要其他空间时由用户切换。',
        '在无法执行时明确说明真实限制，并给出最直接的下一步方案。',
      ],
      expectedOutputKind: 'task-result',
      builtIn: false,
    }
    const hasWorkspaceRoot = options.hasWorkspaceRoot && !options.browserModeActive
    const initiallyAvailableTools = this.policy.buildAllowedTools(contract, {
      browserModeActive: options.browserModeActive,
      hasWorkspaceRoot,
      knownToolNames,
    })
    // Workbench 会在同一执行中切换身份，所以角色 allow-list 要覆盖三个空间；真正的
    // 互斥仍由动态 ToolContext + ToolRegistry 隔离。enabled categories 保持初始空间快照。
    const allowedTools = options.allowRuntimeWorkspaceSwitching
      ? knownToolNames
      : initiallyAvailableTools
    const enabledToolCategories = this.policy.getEnabledCategories(initiallyAvailableTools)

    return {
      id: contract.id,
      label: contract.label,
      description: contract.description,
      workflowType: contract.workflowTypes[0],
      skillMarkdown: contract.skillMarkdown,
      skillDescriptors,
      selectedSkillAllowedTools: resolveSelectedSkillAllowedTools(
        skillDescriptors,
        options.selectedSkillIds
      ),
      activeWorkspaceSpace: options.activeWorkspaceSpace,
      enabledToolCategories,
      allowedTools,
      usesCodingContext: false,
      nextAllowedRoles: [],
      routeNote: '统一主 Agent worker',
      contract,
    }
  }
}

export { SoloProfile }
export { SoloProfile as SoloModeAgentProfile }
export type { SoloProfileSkillRepository }
