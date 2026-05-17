import type { AgentRoleDefinition } from '@velaros/agent-runtime'
import { BuiltInPromptCatalog } from '@velaros/agent-runtime'

import { BuiltInRoleRouteGraph } from '@shared/constants/agentRoles'
import type { AgentRoleId, ToolCategoryId } from '@shared/types'

import { builtinTools } from '../tools/collections/builtin/Collection'
import { getToolNamesForCategories } from '../tools/ToolCollections'

import type { AgentSkillRepository } from './skills'

/** 根据工具分类和显式 include/exclude 构建角色工具名列表。 */
function buildRoleToolNames(args: {
  categories?: ToolCategoryId[]
  include?: string[]
  exclude?: string[]
}): string[] {
  const toolNames = new Set<string>([
    ...getToolNamesForCategories(args.categories ?? []),
    ...(args.include ?? []),
  ])

  for (const toolName of args.exclude ?? []) {
    toolNames.delete(toolName)
  }

  return [...toolNames]
}

/** 对话角色基础交互工具：排除按需加载/卸载能力的一对工具（与 enable 对称）。 */
const conversationTools = Object.keys(builtinTools).filter(
  (name) => name !== 'enable_tool_categories' && name !== 'disable_tool_categories',
)
/** 记忆和知识工具通常作为上下文能力一起给角色。 */
const contextTools = getToolNamesForCategories(['memory', 'knowledge'])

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
    /** 角色技能仓库。 */
    private readonly skillRepository: AgentSkillRepository,
    /** 用户本次选择的技能 id。 */
    private readonly selectedSkillIds: string[] = []
  ) {
    this.builtInRoles = new Map<AgentRoleId, AgentRoleDefinition>([
      [
        'chat',
        {
          id: 'chat',
          label: '聊天',
          description: '默认入口协调者，负责理解目标、自然对话，并把任务清晰推进到下一步。',
          builtIn: true,
          toolNames: buildRoleToolNames({
            categories: ['browser'],
            include: [
              ...conversationTools,
              ...contextTools,
              'global_search',
              'manage_workspace_roots',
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
          systemPrompt: BuiltInPromptCatalog.roles.chat,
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
          toolNames: buildRoleToolNames({
            categories: ['browser', 'memory', 'knowledge', 'office', 'system-control'],
            include: [...conversationTools, 'global_search', 'manage_workspace_roots'],
            exclude: ['enable_tool_categories', 'disable_tool_categories'],
          }),
          workspacePolicy: 'ignore',
          workflowTypes: ['system-task'],
          responsibilities: [
            '负责环境探测、命令执行、脚本运行、文件产物生成，以及通用系统操作。',
            '在可直接落地的范围内自行完成执行。',
          ],
          expectedOutputKind: 'task-result',
          allowedNextRoles: BuiltInRoleRouteGraph.operator,
          systemPrompt: BuiltInPromptCatalog.roles.operator,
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
          toolNames: buildRoleToolNames({
            categories: ['memory', 'knowledge', 'workspace-inspect'],
            include: [
              ...conversationTools,
              'get_system_overview',
              'global_search',
              'refresh_shell_environment',
              'manage_workspace_roots',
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
          systemPrompt: BuiltInPromptCatalog.roles.architect,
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
          toolNames: buildRoleToolNames({
            categories: ['browser', 'memory', 'knowledge'],
            include: [...conversationTools, 'global_search'],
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
          systemPrompt: BuiltInPromptCatalog.roles.browser,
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
          toolNames: buildRoleToolNames({
            categories: [
              'browser',
              'memory',
              'knowledge',
              'office',
              'workspace-inspect',
              'workspace-edit',
              'workspace-execute',
            ],
            include: [
              ...conversationTools,
              'global_search',
              'refresh_shell_environment',
              'manage_workspace_roots',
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
          systemPrompt: BuiltInPromptCatalog.roles.coder,
          skillMarkdown: this.getRoleSkillMarkdown('coder'),
        },
      ],
    ])
  }

  /** 返回角色 map 副本，避免调用方修改内置定义。 */
  public buildRoleMap(): Map<AgentRoleId, AgentRoleDefinition> {
    return new Map(this.builtInRoles)
  }

  /** 读取指定角色在当前技能选择下的 skill markdown。 */
  private getRoleSkillMarkdown(roleId: AgentRoleId): string {
    return this.skillRepository.getSkillMarkdownForRole(roleId, this.selectedSkillIds)
  }
}

export { AgentRoleRegistry }
