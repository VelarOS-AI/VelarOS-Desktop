import type {
  ToolCategoryDefinition,
  ToolCategoryDomainId,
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
 * 这里描述“能力域”和 ToolOS 默认驻留状态。具体工具归属仍由桌面端
 * ToolCollections 装配；运行时、UI 和设置页都从这里读取类别语义。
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
  },
  web: {
    id: 'web',
    label: '网络搜索',
    description: '联网检索和网页正文读取。',
    toolOs: {
      domain: 'research',
      defaultState: 'loadable',
    },
  },
  browser: {
    id: 'browser',
    label: '浏览器工作区',
    description: '三套并列工作空间之一；用于绑定当前网站，并通过受控浏览器工具读写该站点产物。',
    toolOs: {
      domain: 'browser',
      defaultState: 'needs_setup',
    },
  },
  memory: {
    id: 'memory',
    label: '记忆能力',
    description: '用于检索和保存长期上下文、偏好与任务记录。',
    toolOs: {
      domain: 'memory',
      defaultState: 'needs_setup',
    },
  },
  knowledge: {
    id: 'knowledge',
    label: '知识能力',
    description: '用于检索工作区 knowledge、查看诊断、同步快照和触发重建。',
    toolOs: {
      domain: 'memory',
      defaultState: 'needs_setup',
    },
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
  },
  'system-control': {
    id: 'system-control',
    label: '系统工作区',
    description:
      '三套并列工作空间之一；系统工具默认作用于系统工作区，可检查环境、打开路径或应用、刷新 shell，并执行系统命令。',
    toolOs: {
      domain: 'system',
      defaultState: 'needs_setup',
    },
  },
  /**
   * 工作区一键总开关：不挂载具体工具，仅用于 tool_replace 一次展开为
   * workspace-inspect、workspace-edit、workspace-execute。
   */
  workspace: {
    id: 'workspace',
    label: '项目工作区（全部）',
    description: '三套并列工作空间之一；同时启用项目工作区检索、修改与验证/执行能力。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'needs_setup',
    },
  },
  'workspace-inspect': {
    id: 'workspace-inspect',
    label: '工作区检索',
    description: '用于查看文件、搜索符号、检查 Git 状态和理解项目结构。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'loadable',
    },
  },
  'workspace-edit': {
    id: 'workspace-edit',
    label: '工作区修改',
    description: '用于写文件、删文件、移动文件和精确补丁修改。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'needs_setup',
    },
  },
  'workspace-execute': {
    id: 'workspace-execute',
    label: '验证与执行',
    description: '用于运行命令、执行验证计划和获取项目级检查结果。',
    toolOs: {
      domain: 'workspace',
      defaultState: 'needs_setup',
    },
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
  },
}

const DefaultResidentToolCategories = Object.values(ToolCategoryDefinitions)
  .filter((category) => category.toolOs.defaultState === 'resident')
  .map((category) => category.id)

const DefaultLoadableToolCategories: ToolCategoryId[] = ['workspace-inspect', 'web']
const DefaultOpenToolCategories: ToolCategoryId[] = [
  ...DefaultResidentToolCategories,
  ...DefaultLoadableToolCategories,
]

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
  'code-intelligence',
]

/** 三套并列工作空间的默认工具类别。 */
const SystemWorkspaceToolCategories: ToolCategoryId[] = ['system-control']
const BrowserWorkspaceToolCategories: ToolCategoryId[] = ['browser']
const ProjectWorkspaceToolCategories: ToolCategoryId[] = [...WorkspaceBundleMemberIds]

/** Browser site 模式下默认隔离的类别，保持 Workspace、Browser、System 三域互斥。 */
const BrowserRestrictedToolCategories: ToolCategoryId[] = [
  ...SystemWorkspaceToolCategories,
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
  BrowserWorkspaceToolCategories,
  collapseWorkspaceBundleInCategoryList,
  DefaultLoadableToolCategories,
  DefaultOpenToolCategories,
  DefaultResidentToolCategories,
  expandWorkspaceBundleInCategoryList,
  isBrowserRestrictedCategory,
  isWorkspaceBundleMemberCategory,
  isWorkspaceCategory,
  ProjectWorkspaceToolCategories,
  SystemWorkspaceToolCategories,
  ToolCategoryDefinitions,
  ToolCategoryDomainValues,
  ToolOsStateValues,
  WorkspaceBundleMemberIds,
  WorkspaceToolCategories,
}
