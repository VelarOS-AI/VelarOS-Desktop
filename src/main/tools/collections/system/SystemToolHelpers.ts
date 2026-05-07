import { z } from 'zod'
import type { SystemDevEnvironmentSummary, SystemProjectContextSummary } from '@shared/types'
import type { ToolContext } from '../../ToolTypes'
import {
  refineContentSearchInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
} from '../../utils/ToolInputBoundHelper'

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

const DEFAULT_DEV_ENVIRONMENT_SECTIONS: DevEnvironmentSection[] = [
  'headline',
  'project',
  'risks',
  'nextStep',
]

const globalSearchBaseSchema = {
  query: z
    .string()
    .min(1)
    .describe('搜索关键词；路径模式下默认做模糊匹配，内容模式下按文件内容匹配'),
  rootPath: z
    .string()
    .optional()
    .describe(
      '可选的搜索起点；支持绝对路径，或相对于当前激活工作区的路径。省略时会从用户主目录全局搜索'
    ),
  limit: requiredResultLimit(200, '最多返回多少条结果'),
  maxDepth: requiredNonNegativeMaxDepth(16, '从搜索起点向下递归的最大深度'),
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

function buildSystemOverview(ctx: ToolContext, compact: boolean) {
  const overview = ctx.system.getOverview()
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

function filterProjectContextSummary(
  summary: SystemProjectContextSummary,
  include?: ProjectContextInclude[]
): SystemProjectContextSummary | Partial<SystemProjectContextSummary> {
  if (!include?.length || include.includes('all')) {
    return summary
  }

  const includeSet = new Set(include)
  const output: Partial<SystemProjectContextSummary> = {}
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

function filterDevEnvironmentSummary(
  summary: SystemDevEnvironmentSummary,
  sections?: DevEnvironmentSection[]
): Partial<SystemDevEnvironmentSummary> & {
  generatedAt: number
  includedSections: DevEnvironmentSection[]
} {
  if (sections?.includes('all')) {
    return {
      ...summary,
      includedSections: ['all'],
    }
  }

  const includedSections = sections?.length ? sections : DEFAULT_DEV_ENVIRONMENT_SECTIONS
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
  projectContextIncludeSchema,
  refineContentSearchInput,
}
export type { DevEnvironmentSection, ProjectContextInclude }
