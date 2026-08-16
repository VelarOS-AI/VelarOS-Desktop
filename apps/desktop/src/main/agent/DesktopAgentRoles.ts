import type {
  AgentRoleDefinition,
  AgentRoleDescriptorProvider,
  AgentRoleDescriptorProviderContext,
  AgentRoleToolBindings,
  AgentSkillRepository,
} from '@velaros-ai/agent'
import type { AgentRoleId, ToolCategoryId } from '@velaros-ai/agent/protocol'
import { ProjectToolNames } from '@velaros-ai/project'
import { SystemToolNames } from '@velaros-ai/system'

import {
  SharedAgentOnDemandCategoryIds,
  SharedControlPlaneCategoryIds,
} from '@shared/capabilities/DesktopToolSpacePolicy'

interface DesktopRoleTemplate {
  id: AgentRoleId
  label: string
  description: string
  categories: readonly ToolCategoryId[]
  include?: readonly string[]
  workflowType: string
  responsibilities: readonly string[]
  expectedOutputKind: string
  allowedNextRoles: readonly AgentRoleId[]
}

const DesktopRoleTemplates: readonly DesktopRoleTemplate[] = [
  {
    id: 'chat',
    label: '聊天',
    description: '默认入口协调者，负责理解目标、自然对话，并把任务清晰推进到下一步。',
    categories: [
      ...SharedControlPlaneCategoryIds,
      ...SharedAgentOnDemandCategoryIds,
      'browser',
      'memory',
      'knowledge',
    ],
    include: [SystemToolNames.search],
    workflowType: 'chat',
    responsibilities: [
      '理解用户目标并直接处理轻量对话。',
      '复杂任务交给当前主 Agent 或合适的子 Agent。',
    ],
    expectedOutputKind: 'conversation',
    allowedNextRoles: ['operator', 'architect', 'browser', 'coder'],
  },
  {
    id: 'operator',
    label: '操作者',
    description: '负责环境检查、命令执行、产物生成与通用系统操作。',
    categories: [
      ...SharedControlPlaneCategoryIds,
      ...SharedAgentOnDemandCategoryIds,
      'web',
      'browser',
      'game',
      'memory',
      'knowledge',
      'office',
      'system',
      'computer-control',
    ],
    workflowType: 'system-task',
    responsibilities: ['执行系统任务和生成非代码产物。', '在能力边界内自行完成闭环。'],
    expectedOutputKind: 'task-result',
    allowedNextRoles: ['architect', 'browser', 'coder'],
  },
  {
    id: 'architect',
    label: '架构师',
    description: '负责复杂任务拆解、方案设计和结果整合。',
    categories: [
      ...SharedControlPlaneCategoryIds,
      ...SharedAgentOnDemandCategoryIds,
      'memory',
      'knowledge',
      'project-files',
      'development-code',
    ],
    include: [ProjectToolNames.search, ProjectToolNames.run],
    workflowType: 'architecture-task',
    responsibilities: [
      '拆解复杂任务、规划顺序并整合结果。',
      '把独立实现或验证工作分派给合适角色。',
    ],
    expectedOutputKind: 'plan',
    allowedNextRoles: ['operator', 'browser', 'coder'],
  },
  {
    id: 'browser',
    label: '浏览器',
    description: '处理网页会话、页面状态和受控网页操作。',
    categories: [
      ...SharedControlPlaneCategoryIds,
      ...SharedAgentOnDemandCategoryIds,
      'web',
      'browser',
      'memory',
      'knowledge',
    ],
    workflowType: 'system-task',
    responsibilities: ['观察并操作当前网页。', '返回页面证据、结果和阻塞点。'],
    expectedOutputKind: 'task-result',
    allowedNextRoles: ['operator', 'coder'],
  },
  {
    id: 'coder',
    label: '编码者',
    description: '专注代码理解、修改和验证。',
    categories: [
      ...SharedControlPlaneCategoryIds,
      ...SharedAgentOnDemandCategoryIds,
      'memory',
      'knowledge',
      'game',
      'project-files',
      'project-changes',
      'project-execution',
      'development-code',
    ],
    include: [ProjectToolNames.search, ProjectToolNames.run],
    workflowType: 'coding-task',
    responsibilities: ['完成代码理解、修改和工程验证。', '交付可检查的实现和验证证据。'],
    expectedOutputKind: 'implementation',
    allowedNextRoles: ['architect', 'operator', 'browser', 'coder'],
  },
]

/** Desktop 注入的具体角色目录；Kernel 只负责通用角色解析。 */
class DesktopAgentRoleProvider implements AgentRoleDescriptorProvider {
  constructor(
    private readonly skillRepository: AgentSkillRepository,
    private readonly toolBindings: AgentRoleToolBindings,
    private readonly isGameModActive: () => boolean = () => false
  ) {}

  public listRoles(context: AgentRoleDescriptorProviderContext): readonly AgentRoleDefinition[] {
    return DesktopRoleTemplates.map((template) => ({
      id: template.id,
      label: template.label,
      description: template.description,
      builtIn: true,
      toolNames: this.buildToolNames(
        template.categories.filter((categoryId) => categoryId !== 'game' || this.isGameModActive()),
        template.include
      ),
      workflowTypes: [template.workflowType],
      responsibilities: [...template.responsibilities],
      expectedOutputKind: template.expectedOutputKind,
      allowedNextRoles: [...template.allowedNextRoles],
      skillMarkdown: this.skillRepository.getSkillMarkdownForRole(
        template.id,
        [...context.selectedSkillIds],
        context.promptFeatures,
        context.capabilityScope
      ),
    }))
  }

  private buildToolNames(
    categories: readonly ToolCategoryId[],
    include: readonly string[] = []
  ): string[] {
    return [
      ...new Set([...this.toolBindings.getToolNamesForCategories([...categories]), ...include]),
    ]
  }
}

export { DesktopAgentRoleProvider }
