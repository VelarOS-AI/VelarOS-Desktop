import { z } from 'zod'

import type { SystemDevEnvironmentSummary, SystemProjectContextSummary } from '@velaros/core/types'
import {
  refineContentSearchInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
} from '@velaros/core/utils/ToolInputBounds'

import type { ToolContext } from './Types'

// get_project_context 的 include 白名单，控制返回摘要中要保留哪些大字段。
const projectContextIncludeSchema = z.enum([
  'all',
  'project',
  'git',
  'gitStatus',
  'changedFiles',
  'runningTasks',
  'openPorts',
  'recentCommandRuns',
  'recentFailedCommandRuns',
  'commands',
  'failedCommands',
  'suggestedNextStep',
])

type ProjectContextInclude = z.infer<typeof projectContextIncludeSchema>

// summarize_current_dev_environment 的 sections 白名单，避免默认返回过大的运行态摘要。
const devEnvironmentSectionSchema = z.enum([
  'all',
  'headline',
  'project',
  'projectContext',
  'metrics',
  'processes',
  'tasks',
  'ports',
  'logs',
  'risks',
  'nextStep',
])

type DevEnvironmentSection = z.infer<typeof devEnvironmentSectionSchema>

// 开发环境摘要默认只返回最有决策价值的部分：标题、项目、风险和下一步。
const DEFAULT_DEV_ENVIRONMENT_SECTIONS: DevEnvironmentSection[] = [
  'headline',
  'project',
  'risks',
  'nextStep',
]

// 项目发现/扫描工具共用的根目录、深度、黑名单与缓存刷新参数。
const projectDiscoveryScanBaseSchema = {
  rootPaths: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe('可选的扫描根目录列表；省略时默认扫描常见开发目录'),
  maxDepth: z
    .number()
    .int()
    .min(0)
    .max(12)
    .optional()
    .describe('从扫描根目录向下递归的最大深度'),
  excludeNames: z
    .array(z.string().min(1))
    .max(40)
    .optional()
    .describe('可选的目录名黑名单；这些目录会在扫描时被直接跳过'),
  refresh: z.boolean().optional().describe('是否忽略短时缓存并强制重新扫描'),
}

/** 项目发现类工具的可选结果上限；不同工具可传入各自的 describe 文案。 */
function optionalProjectDiscoveryLimit(description: string) {
  return z.number().int().positive().max(100).optional().describe(description)
}

// 全局搜索工具共用的基础 schema；路径搜索和内容搜索都会复用这些过滤条件。
const globalSearchBaseSchema = {
  query: z
    .string()
    .min(1)
    .describe(
      'paths 模式：路径片段关键词（目录/文件名匹配）；content 模式：正文子串或正则。不要把仓库内目录发现误当成 content 搜索——目录名请用 paths 模式，或在当前工作区内使用路径发现能力'
    ),
  rootPath: z
    .string()
    .optional()
    .describe(
      '搜索起点：绝对路径，或相对于当前激活工作区的相对路径。省略=从用户主目录开始；搜当前项目务必收窄到仓库根以免 maxDepth 不够扫不到深层路径'
    ),
  limit: requiredResultLimit(200, '最多返回多少条结果'),
  maxDepth: requiredNonNegativeMaxDepth(
    16,
    '从起点向下的目录递归深度；过小会漏掉深层匹配（如 src/.../pages）。仓库内路径搜索通常 ≥8'
  ),
  entryTypes: z
    .array(z.enum(['file', 'directory']))
    .max(2)
    .optional()
    .describe('路径搜索时要返回的类型；默认同时返回文件和目录'),
  pathMatchMode: z
    .enum(['contains', 'exact', 'fuzzy'])
    .optional()
    .describe('路径搜索的匹配方式；默认 fuzzy'),
  extensions: z
    .array(z.string().min(1))
    .max(20)
    .optional()
    .describe('可选的文件扩展名过滤；对目录结果不生效，例如 ts、tsx、md、py'),
  caseSensitive: z.boolean().optional().describe('内容搜索时是否区分大小写'),
  regex: z.boolean().optional().describe('内容搜索时是否把 query 当作正则表达式'),
  includeHidden: z.boolean().optional().describe('是否搜索隐藏文件和隐藏目录'),
  unrestricted: z
    .boolean()
    .optional()
    .describe(
      '是否完全放开系统搜索跳过规则；默认 false。开启后会搜索隐藏项、Library、node_modules 等默认跳过目录'
    ),
}

// 构建系统能力概览；compact 模式只保留用户最常需要看的工作区和能力位。
function buildSystemOverview(ctx: ToolContext, compact: boolean) {
  const overview = ctx.system.getOverview()
  // capabilities 是从 provider 能力反推的统一布尔摘要，调用方不需要理解 provider 细节。
  const capabilities = {
    canOpenPath: overview.providers.some((provider) => provider.capabilities.includes('open-path')),
    canRevealPath: overview.providers.some((provider) =>
      provider.capabilities.includes('reveal-path')
    ),
    canOpenApplication: overview.providers.some((provider) =>
      provider.capabilities.includes('open-application')
    ),
    canRunCommands: true,
    canRefreshShellEnvironment: ctx.system.canRefreshShellEnvironment(),
    canStartBackgroundCommands: ctx.system.canStartBackgroundCommands(),
  }

  if (compact) {
    // 紧凑概览减少 provider/root 噪声，适合工具选择阶段快速判断能力。
    return {
      compact: true,
      workspace: {
        activeRoot: overview.activeWorkspaceRoot,
        browserSiteContext: overview.browserSiteContext,
      },
      shellEnvironment: {
        canRefresh: capabilities.canRefreshShellEnvironment,
      },
      capabilities,
      note: '这是紧凑概览；如果确实需要完整 provider 和 workspace root 列表，请用 compact=false 重新调用。',
    }
  }

  // 完整概览保留 provider 和全部 workspace root，适合排查集成状态。
  return {
    compact: false,
    integrations: overview.providers,
    workspace: {
      activeRoot: overview.activeWorkspaceRoot,
      roots: overview.workspaceRoots,
    },
    capabilities,
    note: '如果要检查 shell、PATH、命令可用性或包管理器状态，请改用 inspect_system_environment。',
  }
}

// 根据 include 白名单裁剪项目上下文摘要，避免把 Git、命令历史和端口信息一次全塞回去。
function filterProjectContextSummary(
  summary: SystemProjectContextSummary,
  include?: ProjectContextInclude[]
): SystemProjectContextSummary | Partial<SystemProjectContextSummary> {
  if (!include || include.isEmpty || include.includes('all')) {
    // 未指定 include 或显式 all 时返回完整摘要。
    return summary
  }

  const includeSet = new Set(include)
  const output: Partial<SystemProjectContextSummary> = {}
  // 支持别名字段，例如 git -> gitStatus、commands -> recentCommandRuns。
  const shouldInclude = (...keys: ProjectContextInclude[]) =>
    keys.some((key) => includeSet.has(key))

  if (shouldInclude('project')) output.project = summary.project
  if (shouldInclude('git', 'gitStatus')) output.gitStatus = summary.gitStatus
  if (shouldInclude('changedFiles')) output.changedFiles = summary.changedFiles
  if (shouldInclude('runningTasks')) output.runningTasks = summary.runningTasks
  if (shouldInclude('openPorts')) output.openPorts = summary.openPorts
  if (shouldInclude('recentCommandRuns', 'commands')) {
    output.recentCommandRuns = summary.recentCommandRuns
  }
  if (shouldInclude('recentFailedCommandRuns', 'failedCommands')) {
    output.recentFailedCommandRuns = summary.recentFailedCommandRuns
  }
  if (shouldInclude('suggestedNextStep')) output.suggestedNextStep = summary.suggestedNextStep

  return output
}

// 按 sections 裁剪开发环境摘要；这个摘要可能包含进程、端口、日志等较重字段。
function filterDevEnvironmentSummary(
  summary: SystemDevEnvironmentSummary,
  sections?: DevEnvironmentSection[]
): Partial<SystemDevEnvironmentSummary> & {
  generatedAt: number
  includedSections: DevEnvironmentSection[]
} {
  if (sections?.includes('all')) {
    // all 用于诊断阶段拿完整上下文，同时在 includedSections 中记录调用意图。
    return {
      ...summary,
      includedSections: ['all'],
    }
  }

  // 没传 sections 时使用保守默认值，降低普通调用的噪声和 token 占用。
  const includedSections =
    sections && !sections.isEmpty ? sections : DEFAULT_DEV_ENVIRONMENT_SECTIONS
  const sectionSet = new Set(includedSections)
  const output: Partial<SystemDevEnvironmentSummary> & {
    generatedAt: number
    includedSections: DevEnvironmentSection[]
  } = {
    generatedAt: summary.generatedAt,
    includedSections,
  }

  if (sectionSet.has('headline')) output.headline = summary.headline
  if (sectionSet.has('project')) output.activeProject = summary.activeProject
  if (sectionSet.has('projectContext')) output.projectContext = summary.projectContext
  if (sectionSet.has('metrics')) output.systemMetrics = summary.systemMetrics
  if (sectionSet.has('processes')) output.relatedProcesses = summary.relatedProcesses
  if (sectionSet.has('tasks')) output.runningTasks = summary.runningTasks
  if (sectionSet.has('ports')) output.openPorts = summary.openPorts
  if (sectionSet.has('logs')) output.recentLogs = summary.recentLogs
  if (sectionSet.has('risks')) output.risks = summary.risks
  if (sectionSet.has('nextStep')) output.suggestedNextStep = summary.suggestedNextStep

  return output
}

export {
  buildSystemOverview,
  devEnvironmentSectionSchema,
  filterDevEnvironmentSummary,
  filterProjectContextSummary,
  globalSearchBaseSchema,
  optionalProjectDiscoveryLimit,
  projectContextIncludeSchema,
  projectDiscoveryScanBaseSchema,
  refineContentSearchInput,
}
export type { DevEnvironmentSection, ProjectContextInclude }
