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
      '系统工具扩展；用于生成 Word、PowerPoint、Excel、LaTeX/PDF 文件产物，以及转换或编辑 PDF。',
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
  'computer-control': {
    id: 'computer-control',
    label: '桌面控制',
    description:
      'OS 级桌面控制（Computer Use）：截图并用鼠标/键盘操作任意原生应用。高风险，默认关闭，需显式启用。',
    toolOs: {
      domain: 'system',
      defaultState: 'needs_setup',
    },
  },
  scheduling: {
    id: 'scheduling',
    label: '定时任务管理',
    description:
      '查看、更新、启停、删除或立即运行已存在的定时任务，并查看其运行历史。创建新任务走通用能力里的确认卡。',
    toolOs: {
      domain: 'system',
      defaultState: 'loadable',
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

/** 所有「挂载工具」的类别 id；虚拟 workspace 不包含在内，避免自动批准等逻辑误写入会话。 */
const AllToolCategories: ToolCategoryId[] = Object.values(ToolCategoryDefinitions)
  .map((category) => category.id)
  .filter((id) => id !== 'workspace')

export {
  AllToolCategories,
  DefaultLoadableToolCategories,
  DefaultOpenToolCategories,
  DefaultResidentToolCategories,
  ToolCategoryDefinitions,
  ToolCategoryDomainValues,
  ToolOsStateValues,
}
