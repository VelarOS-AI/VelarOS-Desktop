import type { AgentRoleId, AgentSkillDescriptor, ChatPromptFeatureId } from '@velaros/core/types'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { AgentRoleToolCategoryResolver } from './RolePolicy'
import { AgentRolePolicy } from './RolePolicy'
import type { AgentRoleDefinition, AgentRoleResolution } from './RoleTypes'

interface SoloProfileSkillRepository {
  getSkillMarkdownForRole(
    roleId: AgentRoleId,
    selectedSkillIds?: string[],
    promptFeatures?: readonly ChatPromptFeatureId[],
    workspaceSpace?: WorkspaceSpaceKind
  ): string
  listSkillsForRole(
    roleId: AgentRoleId,
    selectedSkillIds?: string[],
    workspaceSpace?: WorkspaceSpaceKind
  ): AgentSkillDescriptor[]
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
  }): AgentRoleResolution {
    const contract: AgentRoleDefinition = {
      id: 'solo-agent',
      label: 'Primary worker',
      description: '统一主 Agent worker。',
      systemPrompt: '',
      skillMarkdown: this.skillRepository.getSkillMarkdownForRole(
        'solo-agent',
        options.selectedSkillIds,
        options.promptFeatures,
        options.activeWorkspaceSpace
      ),
      toolNames: options.knownToolNames,
      workspacePolicy: 'ignore',
      allowedNextRoles: [],
      workflowTypes: ['system-task'],
      responsibilities: [
        '直接使用当前系统已开放的工具能力完成任务；复杂独立子任务可通过 dispatch_agent 按需派发。',
        '系统、项目与浏览器工作空间互斥；进入 browser mode 后只保留 browser 能力，跨空间任务应先切换重心或派发子 Agent。',
        '在无法执行时明确说明真实限制，并给出最直接的下一步方案。',
      ],
      expectedOutputKind: 'task-result',
      builtIn: false,
    }
    const hasWorkspaceRoot = options.hasWorkspaceRoot && !options.browserModeActive
    const allowedTools = this.policy.buildAllowedTools(contract, {
      browserModeActive: options.browserModeActive,
      hasWorkspaceRoot,
      knownToolNames: options.knownToolNames,
    })
    const enabledToolCategories = this.policy.getEnabledCategories(allowedTools)

    return {
      id: contract.id,
      label: contract.label,
      description: contract.description,
      workflowType: contract.workflowTypes[0],
      systemPrompt: contract.systemPrompt,
      skillMarkdown: contract.skillMarkdown,
      skillDescriptors: this.skillRepository.listSkillsForRole(
        contract.id,
        options.selectedSkillIds,
        options.activeWorkspaceSpace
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
