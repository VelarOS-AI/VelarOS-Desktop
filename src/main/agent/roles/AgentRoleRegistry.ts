import type {AgentRoleId, ToolCategoryId,} from '@shared/types'
import {BuiltInRoleRouteGraph,} from '@shared/constants/agentRoles'
import {getToolNamesForCategories} from '../../tools/ToolCategoryNameCatalog'
import type { AgentSkillRepository } from '../skills'
import type {AgentRoleDefinition,} from './AgentRoleTypes'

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

const conversationTools = [
  'list_tools',
  'update_plan',
  'get_plan',
  'request_confirmation',
  'ask_user',
] as const
const contextTools = getToolNamesForCategories(['memory', 'knowledge'])

class AgentRoleRegistry {
  private readonly builtInRoles: Map<AgentRoleId, AgentRoleDefinition>

  constructor(private readonly skillRepository: AgentSkillRepository) {
    this.builtInRoles = new Map<AgentRoleId, AgentRoleDefinition>([
    [
      'chat',
      {
        id: 'chat',
        label: '聊天',
        description: '默认入口协调者，负责理解目标、自然对话，并在需要时显式委派下游角色。',
        builtIn: true,
        toolNames: buildRoleToolNames({
          categories: ['browser'],
          include: [
            ...conversationTools,
            'open_url',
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
        systemPrompt: [
          '当前角色：默认入口协调者。',
          '先判断能否直接处理；需要执行、代码或复杂拆解时，再显式委派下游角色。',
          '不要等待系统替你切角色；如果用户点名了其他项目，也不要默认沿用当前工作区。',
        ].join('\n'),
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
          categories: ['browser', 'memory', 'knowledge', 'system-control'],
          include: [...conversationTools, 'open_url', 'global_search'],
          exclude: ['enable_tool_categories'],
        }),
        workspacePolicy: 'ignore',
        workflowTypes: ['system-task'],
        responsibilities: [
          '负责环境探测、命令执行、脚本运行、文件产物生成，以及通用系统操作。',
          '在可直接落地的范围内自行完成执行，不把任务拆成旧式下游代理委派。',
        ],
        expectedOutputKind: 'task-result',
        allowedNextRoles: BuiltInRoleRouteGraph.operator,
        systemPrompt: [
          '当前角色：系统操作者。',
          '直接落地执行：探测环境、运行命令、生成产物、打开路径或应用。',
          '优先自己完成一次性任务；不要依赖已经退役的旧式代理委派。',
          '做不到时不要空转，直接说明阻塞点并向用户请求最小必要帮助。',
        ].join('\n'),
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
            'inspect_system_environment',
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
        systemPrompt: [
          '当前角色：架构师。',
          '专注复杂任务拆解、职责分工和最终收口。',
          '先看清当前上下文和目标项目，再做计划，不要在错误工作区上展开分析。',
        ].join('\n'),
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
          include: [
            ...conversationTools,
            'global_search',
          ],
        }),
        workspacePolicy: 'ignore',
        workflowTypes: ['system-task'],
        responsibilities: [
          '打开、检查和截图目标网站或本地 Web 页面。',
          '只使用 browser 工具处理当前网站页面和网站私有工区，不读取或修改 session/项目工作区。',
          '把页面结构、视觉状态、链接、差异观察和阻塞点整理给后续 worker。',
        ],
        expectedOutputKind: 'task-result',
        allowedNextRoles: BuiltInRoleRouteGraph.browser,
        systemPrompt: [
          '当前角色：浏览器专家。',
          '专注目标网站或浏览器页面：进入页面、检查 DOM/文本、截图，并把观察结果整理成后续节点可用的摘要。',
          '你的 browser session 与其他 worker 隔离；不要假设 coder/operator 能直接继承你的浏览器状态。',
          '不要读取或修改普通 session/项目工作区；如需保存页面中间产物，只写入当前网站的 browser 私有工区。',
        ].join('\n'),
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
        systemPrompt: [
          '当前角色：编码者。',
          '交付代码、脚本、补丁和验证结果，不直接冒充最终用户产物。',
          '默认面向当前工作区；如果用户点名其他项目，先切换工作区或显式传 cwd。',
          '没有足够文件或环境能力时，直接给出可执行实现草案，不要假装已经落地。',
        ].join('\n'),
        skillMarkdown: this.getRoleSkillMarkdown('coder'),
      },
    ],
    ])
  }

  buildRoleMap(): Map<AgentRoleId, AgentRoleDefinition> {
    return new Map(this.builtInRoles)
  }

  private getRoleSkillMarkdown(roleId: AgentRoleId): string {
    return this.skillRepository.getSkillMarkdownForRole(roleId)
  }
}

export { AgentRoleRegistry }
