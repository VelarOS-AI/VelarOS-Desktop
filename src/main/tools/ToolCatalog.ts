import type { ToolCategoryDefinition, ToolCategoryId } from '@shared/types'

/**
 * 工具类别目录。
 *
 * 这里描述“能力开关”的产品层含义：哪些类别默认启用、哪些必须由用户显式打开。
 * ToolCollections 负责把具体工具放进类别，ToolRegistryHelper 再根据这些定义生成 UI 概览。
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
}

const DefaultEnabledToolCategories = Object.values(ToolCategoryDefinitions)
  .filter((category) => category.defaultEnabled)
  .map((category) => category.id)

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

/** 所有类别 id 的稳定列表，供设置页、角色权限和诊断输出复用。 */
const AllToolCategories = Object.values(ToolCategoryDefinitions).map((category) => category.id)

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
  DefaultEnabledToolCategories,
  isBrowserRestrictedCategory,
  isWorkspaceCategory,
  ToolCategoryDefinitions,
  WorkspaceToolCategories,
}
