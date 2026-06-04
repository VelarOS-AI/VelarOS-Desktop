import type {
  ToolCategoryDefinition,
  ToolCategoryDomainId,
  ToolCategoryGroupDefinition,
  ToolCategoryGroupId,
  ToolCategoryId,
  ToolOsState,
} from '../types/tool'

const ToolCategoryDomainValues = [
  'core',
  'workspace',
  'research',
  'memory',
  'artifacts',
  'browser',
  'system',
] as const satisfies readonly ToolCategoryDomainId[]

const ToolOsStateValues = [
  'resident',
  'loadable',
  'needs_setup',
  'unavailable',
] as const satisfies readonly ToolOsState[]

/**
 * 工具类别目录。
 *
 * 这里描述“能力开关”的产品层含义：哪些类别默认启用、哪些必须由用户显式打开。
 * 具体工具归属仍由桌面端 ToolCollections 装配；运行时、UI 和设置页都从这里读取类别语义。
 */
const ToolCategoryDefinitions: Record<ToolCategoryId, ToolCategoryDefinition> = {
  general: {
    id: 'general',
    label: '通用能力',
    description: '工具发现、能力申请、用户交互、URL 打开和计划管理。',
    toolOs: {
      domain: 'core',
      defaultState: 'resident',
    },
    defaultEnabled: true,
    requiresExplicitEnable: false,
  },
  web: {
    id: 'web',
    label: '网络搜索',
    description: '联网检索和网页正文读取。',
    toolOs: {
      domain: 'research',
      defaultState: 'loadable',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  browser: {
    id: 'browser',
    label: '浏览器工作区',
    description: '用于切换当前网站工作区，并通过受控 browser 工具读写该网站的私有产物。',
    toolOs: {
      domain: 'browser',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  memory: {
    id: 'memory',
    label: '记忆能力',
    description: '用于检索和保存长期上下文、偏好与任务记录。',
    toolOs: {
      domain: 'memory',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  knowledge: {
    id: 'knowledge',
    label: '知识能力',
    description: '用于检索工作区 knowledge、查看诊断、同步快照和触发重建。',
    toolOs: {
      domain: 'memory',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  office: {
    id: 'office',
    label: '办公文档',
    description:
      '用于在工作区内生成 Word、PowerPoint、Excel、LaTeX/PDF 文件产物，以及转换或编辑 PDF。',
    toolOs: {
      domain: 'artifacts',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'system-control': {
    id: 'system-control',
    label: '系统控制',
    description:
      '用于检查系统环境、统一管理工作区、刷新 shell 环境、打开路径或应用，以及执行系统级命令。',
    toolOs: {
      domain: 'system',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  /**
   * 工作区一键总开关：不挂载具体工具，仅用于 tool_replace 一次展开为
   * workspace-inspect、workspace-edit、workspace-execute。
   */
  workspace: {
    id: 'workspace',
    label: '工作区（全部）',
    description: '同时启用工作区检索、修改与验证/执行能力。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'workspace-inspect': {
    id: 'workspace-inspect',
    label: '工作区检索',
    description: '用于查看文件、搜索符号、检查 Git 状态和理解项目结构。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'loadable',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'workspace-edit': {
    id: 'workspace-edit',
    label: '工作区修改',
    description: '用于写文件、删文件、移动文件和精确补丁修改。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'workspace-execute': {
    id: 'workspace-execute',
    label: '验证与执行',
    description: '用于运行命令、执行验证计划和获取项目级检查结果。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'code-intelligence': {
    id: 'code-intelligence',
    label: '代码智能',
    description:
      '基于 CodeGraph 的符号检索、调用关系、影响面、依赖与死代码分析；仅在 Workbench 完成项目 AI 索引后可用。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'needs_setup',
    },
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
}

const DefaultResidentToolCategories = Object.values(ToolCategoryDefinitions)
  .filter((category) => category.toolOs.defaultState === 'resident')
  .map((category) => category.id)

const DefaultLoadableToolCategories: ToolCategoryId[] = ['workspace-inspect', 'web']
const DefaultEnabledToolCategories = [...DefaultResidentToolCategories]
const DefaultOpenToolCategories: ToolCategoryId[] = [
  ...DefaultResidentToolCategories,
  ...DefaultLoadableToolCategories,
]

const ToolCategoryGroupDefinitions: Record<ToolCategoryGroupId, ToolCategoryGroupDefinition> = {
  'tool-os-core': {
    id: 'tool-os-core',
    label: 'ToolOS Core',
    description: 'Tool discovery, batch import, page replacement, reflection and planning control.',
    categoryIds: ['general'],
    aliases: ['tool os', 'toolos', 'tool space', 'contextos', '工具系统', '工具空间'],
    searchHints: ['discover tools', 'batch import tools', 'tool map', 'tool page'],
    permissionBoundary: false,
  },
  'workspace-code': {
    id: 'workspace-code',
    label: 'Workspace Coding',
    description: 'Complete workspace coding bundle: inspect, edit and run project commands.',
    categoryIds: ['workspace'],
    aliases: ['workspace', 'project', 'repo', 'coding', '工作区', '项目', '代码'],
    searchHints: ['read files', 'edit files', 'run tests', 'inspect repository'],
    permissionBoundary: false,
  },
  'workspace-read': {
    id: 'workspace-read',
    label: 'Workspace Read',
    description: 'Read, search and understand project files and code intelligence indexes.',
    categoryIds: ['workspace-inspect', 'code-intelligence'],
    aliases: ['read code', 'inspect workspace', 'code search', '读代码', '检索代码'],
    searchHints: ['read files', 'search symbols', 'code graph', 'dependency analysis'],
    permissionBoundary: false,
  },
  'workspace-write': {
    id: 'workspace-write',
    label: 'Workspace Write',
    description: 'Prepare, apply and manage project file changes.',
    categoryIds: ['workspace-edit'],
    aliases: ['edit code', 'modify files', 'write workspace', '改代码', '修改文件'],
    searchHints: ['prepare edit', 'apply patch', 'commit edit', 'move file'],
    permissionBoundary: false,
  },
  'workspace-run': {
    id: 'workspace-run',
    label: 'Workspace Run',
    description: 'Run project commands, tests and verification plans.',
    categoryIds: ['workspace-execute'],
    aliases: ['run tests', 'execute commands', '验证', '运行命令'],
    searchHints: ['run command', 'verification', 'test command', 'terminal'],
    permissionBoundary: false,
  },
  'web-research': {
    id: 'web-research',
    label: 'Web Research',
    description: 'Search the web and read public web pages.',
    categoryIds: ['web'],
    aliases: ['web', 'search', 'internet', '联网', '网页搜索'],
    searchHints: ['web search', 'read web page', 'online research'],
    permissionBoundary: false,
  },
  'context-memory': {
    id: 'context-memory',
    label: 'Context Memory',
    description: 'Recall and save long-term context, preferences and task memories.',
    categoryIds: ['memory'],
    aliases: ['memory', 'recall', 'remember', '记忆', '长期上下文'],
    searchHints: ['search memories', 'save memory', 'recall context'],
    permissionBoundary: false,
  },
  'knowledge-base': {
    id: 'knowledge-base',
    label: 'Knowledge Base',
    description: 'Search and maintain workspace knowledge snapshots.',
    categoryIds: ['knowledge'],
    aliases: ['knowledge', 'docs index', '知识库', '索引'],
    searchHints: ['knowledge search', 'snapshot', 'rebuild knowledge'],
    permissionBoundary: false,
  },
  'office-docs': {
    id: 'office-docs',
    label: 'Office Documents',
    description: 'Create and edit Word, Excel, PowerPoint, PDF and LaTeX artifacts.',
    categoryIds: ['office'],
    aliases: ['office', 'word', 'excel', 'powerpoint', 'pdf', '文档', '表格', '演示'],
    searchHints: ['create document', 'spreadsheet', 'presentation', 'pdf convert'],
    permissionBoundary: false,
  },
  'browser-automation': {
    id: 'browser-automation',
    label: 'Browser Automation',
    description: 'Open, inspect and control browser workspaces and pages.',
    categoryIds: ['browser'],
    aliases: ['browser', 'web automation', '浏览器', '网页操作'],
    searchHints: ['click browser', 'browser screenshot', 'enter browser site'],
    permissionBoundary: false,
  },
  'system-ops': {
    id: 'system-ops',
    label: 'System Operations',
    description: 'Inspect local system state, open paths or apps, and run system-level helpers.',
    categoryIds: ['system-control'],
    aliases: ['system', 'shell', 'terminal', '系统', '终端'],
    searchHints: ['system command', 'open app', 'reveal path', 'shell environment'],
    permissionBoundary: false,
  },
}

function expandToolCategoryGroups(groups: readonly ToolCategoryGroupId[]): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()

  for (const groupId of groups) {
    for (const categoryId of ToolCategoryGroupDefinitions[groupId]?.categoryIds ?? []) {
      if (!seen.has(categoryId)) {
        seen.add(categoryId)
        result.push(categoryId)
      }
    }
  }

  return result
}

/** 工作区虚拟类别展开后的具体工具类别；main 和工具包共享同一份事实来源。 */
const WorkspaceBundleMemberIds: ToolCategoryId[] = [
  'workspace-inspect',
  'workspace-edit',
  'workspace-execute',
]

const WorkspaceBundleMemberIdSet = new Set<ToolCategoryId>(WorkspaceBundleMemberIds)

/** 需要工作区 root 才能安全运行的工具类别。 */
const WorkspaceToolCategories: ToolCategoryId[] = [
  'office',
  'workspace-inspect',
  'workspace-edit',
  'workspace-execute',
]

/** Browser site 模式下默认隔离的类别，避免网页任务顺手改本地文件或系统。 */
const BrowserRestrictedToolCategories: ToolCategoryId[] = [
  'system-control',
  ...WorkspaceToolCategories,
]

/**
 * 将虚拟 `workspace` 类别展开为三个具体工作区类别；其它 id 原样保留并去重。
 */
function expandWorkspaceBundleInCategoryList(
  categories: readonly ToolCategoryId[]
): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()
  let includeBundle = false

  for (const id of categories) {
    if (id === 'workspace') {
      includeBundle = true
      continue
    }
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }

  if (includeBundle) {
    for (const id of WorkspaceBundleMemberIds) {
      if (!seen.has(id)) {
        seen.add(id)
        result.push(id)
      }
    }
  }

  return result
}

/** 判断某个类别是否是 workspace 虚拟总开关的内部子能力。 */
function isWorkspaceBundleMemberCategory(categoryId: ToolCategoryId): boolean {
  return WorkspaceBundleMemberIdSet.has(categoryId)
}

/** 将 workspace 内部子能力折叠成模型/用户侧可申请的 `workspace` 总入口。 */
function collapseWorkspaceBundleInCategoryList(
  categories: readonly ToolCategoryId[]
): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()

  for (const id of categories) {
    const collapsedId = isWorkspaceBundleMemberCategory(id) ? 'workspace' : id
    if (!seen.has(collapsedId)) {
      seen.add(collapsedId)
      result.push(collapsedId)
    }
  }

  return result
}

/** 所有「挂载工具」的类别 id；虚拟 workspace 不包含在内，避免自动批准等逻辑误写入会话。 */
const AllToolCategories: ToolCategoryId[] = Object.values(ToolCategoryDefinitions)
  .map((category) => category.id)
  .filter((id) => id !== 'workspace')

/** 判断某个类别是否依赖工作区 root。 */
function isWorkspaceCategory(categoryId: ToolCategoryId): boolean {
  return WorkspaceToolCategories.includes(categoryId)
}

/** 判断某个类别是否在 browser 隔离模式中被限制。 */
function isBrowserRestrictedCategory(categoryId: ToolCategoryId): boolean {
  return BrowserRestrictedToolCategories.includes(categoryId)
}

export {
  AllToolCategories,
  BrowserRestrictedToolCategories,
  collapseWorkspaceBundleInCategoryList,
  DefaultEnabledToolCategories,
  DefaultLoadableToolCategories,
  DefaultOpenToolCategories,
  DefaultResidentToolCategories,
  expandToolCategoryGroups,
  expandWorkspaceBundleInCategoryList,
  isBrowserRestrictedCategory,
  isWorkspaceBundleMemberCategory,
  isWorkspaceCategory,
  ToolCategoryDefinitions,
  ToolCategoryDomainValues,
  ToolCategoryGroupDefinitions,
  ToolOsStateValues,
  WorkspaceBundleMemberIds,
  WorkspaceToolCategories,
}
