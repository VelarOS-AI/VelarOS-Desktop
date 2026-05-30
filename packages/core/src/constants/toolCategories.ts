import type { ToolCategoryDefinition, ToolCategoryId } from '../types/tool'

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
    defaultEnabled: true,
    requiresExplicitEnable: false,
  },
  web: {
    id: 'web',
    label: '网络搜索',
    description: '联网检索和网页正文读取。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  browser: {
    id: 'browser',
    label: '浏览器工作区',
    description: '用于切换当前网站工作区，并通过受控 browser 工具读写该网站的私有产物。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  memory: {
    id: 'memory',
    label: '记忆能力',
    description: '用于检索和保存长期上下文、偏好与任务记录。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  knowledge: {
    id: 'knowledge',
    label: '知识能力',
    description: '用于检索工作区 knowledge、查看诊断、同步快照和触发重建。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  office: {
    id: 'office',
    label: '办公文档',
    description:
      '用于在工作区内生成 Word、PowerPoint、Excel、LaTeX/PDF 文件产物，以及转换或编辑 PDF。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'system-control': {
    id: 'system-control',
    label: '系统控制',
    description:
      '用于检查系统环境、统一管理工作区、刷新 shell 环境、打开路径或应用，以及执行系统级命令。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  /**
   * 工作区一键总开关：不挂载具体工具，仅用于 enable_tool_categories 一次展开为
   * workspace-inspect、workspace-edit、workspace-execute。
   */
  workspace: {
    id: 'workspace',
    label: '工作区（全部）',
    description: '同时启用工作区检索、修改与验证/执行能力。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'workspace-inspect': {
    id: 'workspace-inspect',
    label: '工作区检索',
    description: '用于查看文件、搜索符号、检查 Git 状态和理解项目结构。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'workspace-edit': {
    id: 'workspace-edit',
    label: '工作区修改',
    description: '用于写文件、删文件、移动文件和精确补丁修改。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'workspace-execute': {
    id: 'workspace-execute',
    label: '验证与执行',
    description: '用于运行命令、执行验证计划和获取项目级检查结果。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
  'code-intelligence': {
    id: 'code-intelligence',
    label: '代码智能',
    description:
      '基于 CodeGraph 的符号检索、调用关系、影响面、依赖与死代码分析；仅在 Workbench 完成项目 AI 索引后可用。',
    defaultEnabled: false,
    requiresExplicitEnable: true,
  },
}

const DefaultEnabledToolCategories = Object.values(ToolCategoryDefinitions)
  .filter((category) => category.defaultEnabled)
  .map((category) => category.id)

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
  expandWorkspaceBundleInCategoryList,
  isBrowserRestrictedCategory,
  isWorkspaceBundleMemberCategory,
  isWorkspaceCategory,
  ToolCategoryDefinitions,
  WorkspaceBundleMemberIds,
  WorkspaceToolCategories,
}
