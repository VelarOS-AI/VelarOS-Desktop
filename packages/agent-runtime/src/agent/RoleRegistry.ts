import { BuiltInRoleRouteGraph } from '@velaros/core/constants/agentRoles'
import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { AgentRoleId, ChatPromptFeatureId, ToolCategoryId } from '@velaros/core/types'

import type { AgentSkillRepository } from '../skills'

import type { AgentRoleDefinition } from './RoleTypes'

/**
 * 角色注册表对具体工具集的依赖端口。
 *
 * 内核只认端口不认实现：Desktop 在装配点提供内置工具集与分类映射，
 * web 桥 / serve 等无桌面产品工具的宿主可注入各自的工具集视图。
 */
export interface AgentRoleToolBindings {
  /** 解析工具最终所属类别；AgentRolePolicy 据此按角色/环境动态收窄工具面。 */
  getToolCategoryId: (toolName: string) => ToolCategoryId
  /** 汇总多个类别下的工具名，用于角色授权与子 Agent 工具裁剪。 */
  getToolNamesForCategories: (categories: ToolCategoryId[]) => string[]
  /** 对话角色基础交互工具名（宿主内置工具集派生）。 */
  conversationToolNames: readonly string[]
}

/** 项目 root 导航工具物理来自 system-control，但模型应在各角色里直接可用。 */
const workspaceRootTools = ['workspace_roots', 'workspace_add_root']

/**
 * 内置角色注册表。
 *
 * 这里定义 chat/operator/architect/browser/coder 的默认工具、职责、
 * workflow 和系统提示词。技能 markdown 会按 selectedSkillIds 动态注入。
 */
class AgentRoleRegistry {
  /** 内置角色定义。 */
  private readonly builtInRoles: Map<AgentRoleId, AgentRoleDefinition>

  constructor(
    /** 角色工具集绑定（宿主注入）。 */
    private readonly toolBindings: AgentRoleToolBindings,
    /** 角色技能仓库。 */
    private readonly skillRepository: AgentSkillRepository,
    /** 用户本次选择的技能 id。 */
    private readonly selectedSkillIds: string[] = [],
    /** 本次开启的 Prompt Feature，用于注入对应系统能力 skill。 */
    private readonly promptFeatures: readonly ChatPromptFeatureId[] = [],
    /** 当前激活的工作区空间，用于限制系统能力 skill。 */
    private readonly activeWorkspaceSpace?: WorkspaceSpaceKind
  ) {
    /** 对话角色基础交互工具。 */
    const conversationTools = [...this.toolBindings.conversationToolNames]
    /** 记忆和知识工具通常作为上下文能力一起给角色。 */
    const contextTools = this.toolBindings.getToolNamesForCategories(['memory', 'knowledge'])

    // 内置五角色 + 各角色默认工具集；技能 Markdown 在构造时按 selectedSkillIds 解析。
    this.builtInRoles = new Map<AgentRoleId, AgentRoleDefinition>([
      [
        'chat',
        {
          id: 'chat',
          label: '聊天',
          description: '默认入口协调者，负责理解目标、自然对话，并把任务清晰推进到下一步。',
          builtIn: true,
          toolNames: this.buildRoleToolNames({
            categories: ['browser'],
            include: [
              ...conversationTools,
              ...contextTools,
              'grep',
              ...workspaceRootTools,
            ],
          }),
          workspacePolicy: 'ignore',
          workflowTypes: ['chat'],
          responsibilities: [
            '作为默认入口角色理解用户目标并直接处理轻量对话。',
            '当任务转入执行、代码或复杂规划时，聚焦当前上下文并给出清晰衔接。',
          ],
          expectedOutputKind: 'conversation',
          allowedNextRoles: BuiltInRoleRouteGraph.chat,
          skillMarkdown: this.getRoleSkillMarkdown('chat'),
        },
      ],
      [
        'operator',
        {
          id: 'operator',
          label: '操作者',
          description: '系统操作者，负责环境检查、命令执行、产物生成与通用系统操作。',
          builtIn: true,
          toolNames: this.buildRoleToolNames({
            categories: ['browser', 'memory', 'knowledge', 'office', 'system-control'],
            include: [...conversationTools, ...workspaceRootTools],
          }),
          workspacePolicy: 'ignore',
          workflowTypes: ['system-task'],
          responsibilities: [
            '负责环境探测、命令执行、脚本运行、文件产物生成，以及通用系统操作。',
            '在可直接落地的范围内自行完成执行。',
          ],
          expectedOutputKind: 'task-result',
          allowedNextRoles: BuiltInRoleRouteGraph.operator,
          skillMarkdown: this.getRoleSkillMarkdown('operator'),
        },
      ],
      [
        'architect',
        {
          id: 'architect',
          label: '架构师',
          description: '负责复杂任务拆解、团队分工、方案设计与最终组装。',
          builtIn: true,
          toolNames: this.buildRoleToolNames({
            categories: ['memory', 'knowledge', 'workspace-inspect'],
            include: [
              ...conversationTools,
              'get_system_overview',
              'grep',
              'bash',
              ...workspaceRootTools,
            ],
          }),
          workspacePolicy: 'prefer',
          workflowTypes: ['architecture-task'],
          responsibilities: [
            '拆解复杂任务、规划执行顺序、分配子任务并收口。',
            '负责把结果重新组装成统一输出，而不是亲自完成全部实现。',
          ],
          expectedOutputKind: 'plan',
          allowedNextRoles: BuiltInRoleRouteGraph.architect,
          skillMarkdown: this.getRoleSkillMarkdown('architect'),
        },
      ],
      [
        'browser',
        {
          id: 'browser',
          label: '浏览器',
          description: '专门处理网页、浏览器会话、页面快照和网站私有产物的隔离角色。',
          builtIn: true,
          toolNames: this.buildRoleToolNames({
            categories: ['browser', 'memory', 'knowledge'],
            include: [...conversationTools, 'grep'],
          }),
          workspacePolicy: 'ignore',
          workflowTypes: ['system-task'],
          responsibilities: [
            '打开、检查和截图目标网站或本地 Web 页面。',
            '只使用 browser 工具处理当前网站页面和网站私有工区，不读取或修改 session/项目工作区。',
            '把页面结构、视觉状态、链接、recipe skeleton、运行记录和阻塞点整理给后续 worker。',
          ],
          expectedOutputKind: 'task-result',
          allowedNextRoles: BuiltInRoleRouteGraph.browser,
          skillMarkdown: this.getRoleSkillMarkdown('browser'),
        },
      ],
      [
        'coder',
        {
          id: 'coder',
          label: '编码者',
          description: '专注编程与仓库任务的角色。',
          builtIn: true,
          toolNames: this.buildRoleToolNames({
            categories: [
              'memory',
              'knowledge',
              'workspace-inspect',
              'workspace-edit',
              'workspace-execute',
            ],
            include: [
              ...conversationTools,
              'grep',
              'bash',
              ...workspaceRootTools,
            ],
          }),
          workspacePolicy: 'prefer',
          workflowTypes: ['coding-task'],
          responsibilities: [
            '处理代码理解、修改、验证和工程交付。',
            '有工作区时按 inspect -> change -> verify 工作；没有工作区时可处理纯实现分析、脚本草案、接口设计等不依赖文件的编程任务。',
          ],
          expectedOutputKind: 'implementation',
          allowedNextRoles: BuiltInRoleRouteGraph.coder,
          skillMarkdown: this.getRoleSkillMarkdown('coder'),
        },
      ],
    ])
  }

  /** 返回角色 map 副本，避免调用方修改内置定义。 */
  public buildRoleMap(): Map<AgentRoleId, AgentRoleDefinition> {
    return new Map(this.builtInRoles)
  }

  /** 根据工具分类和显式 include/exclude 构建角色工具名列表。 */
  private buildRoleToolNames(args: {
    categories?: ToolCategoryId[]
    include?: string[]
    exclude?: string[]
  }): string[] {
    const toolNames = new Set<string>([
      ...this.toolBindings.getToolNamesForCategories(args.categories ?? []),
      ...(args.include ?? []),
    ])

    for (const toolName of args.exclude ?? []) {
      toolNames.delete(toolName)
    }

    return [...toolNames]
  }

  /** 读取指定角色在当前技能选择下的技能 Markdown。 */
  private getRoleSkillMarkdown(roleId: AgentRoleId): string {
    return this.skillRepository.getSkillMarkdownForRole(
      roleId,
      this.selectedSkillIds,
      this.promptFeatures,
      this.activeWorkspaceSpace
    )
  }
}

export { AgentRoleRegistry }
