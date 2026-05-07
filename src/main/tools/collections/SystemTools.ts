import { z } from 'zod'
import { AppError } from '@shared/error'
import type { SystemDevEnvironmentSummary, SystemProjectContextSummary } from '@shared/types'
import type { ToolContext, ToolSelfIterationApi, VelaTool } from '../ToolTypes'
import {
  refineContentSearchInput,
  requiredNonNegativeMaxDepth,
  requiredResultLimit,
} from '../utils/ToolInputBoundHelper'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
} from '../utils/CommandExecutionPolicyHelper'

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

function buildSystemOverview(
  ctx: Parameters<VelaTool<Record<string, unknown>>['execute']>[1],
  compact: boolean
) {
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

const getSystemOverview: VelaTool<{ compact?: boolean }> = {
  description:
    '查看当前系统控制能力与工作区状态。' +
    '默认返回紧凑概览，只包含 activeRoot、browser site、shell 刷新状态和 canXxx 能力；需要完整 provider/root 列表时传 compact=false。' +
    '不用于检测 shell、PATH 或命令是否存在。',
  schema: z.object({
    compact: z.boolean().optional().describe('是否返回紧凑概览；默认 true'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ compact }, ctx) => {
    return buildSystemOverview(ctx, compact !== false)
  },
}

const inspectSystemEnvironment: VelaTool<{ commands?: string[] }> = {
  description:
    '检测当前用户机器的系统环境。' +
    '返回操作系统、shell、命令可用性，以及当前 session 工区与用户显式配置的工作区；不返回当前应用进程信息。' +
    '默认只检查 git、rg、python3、pip、node；在 macOS 上额外检查 brew。需要其他命令时，显式传入 commands。',
  schema: z.object({
    commands: z
      .array(z.string().min(1))
      .max(12)
      .optional()
      .describe('可选的命令名列表；传入后只检查这些命令'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ commands }, ctx) => {
    return ctx.system.inspectEnvironment(commands)
  },
}

const getSystemMetrics: VelaTool<Record<string, never>> = {
  description:
    '获取当前机器的运行态摘要，包括 CPU、内存、swap、磁盘、load average 和 top processes。' +
    '适合排查构建慢、机器卡顿、资源占满或 watcher 异常。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    return ctx.system.getSystemMetrics()
  },
}

const discoverProjects: VelaTool<{
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}> = {
  description:
    '扫描常见开发目录或指定目录，自动发现本机项目。' +
    '返回项目路径、类型、包管理器、是否有 Git、最近修改时间等基础摘要。',
  schema: z.object({
    rootPaths: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的扫描根目录列表；省略时默认扫描常见开发目录'),
    maxDepth: z.number().int().min(0).max(12).optional().describe('从扫描根目录向下递归的最大深度'),
    limit: z.number().int().positive().max(100).optional().describe('最多返回多少个项目'),
    excludeNames: z
      .array(z.string().min(1))
      .max(40)
      .optional()
      .describe('可选的目录名黑名单；这些目录会在扫描时被直接跳过'),
    refresh: z.boolean().optional().describe('是否忽略短时缓存并强制重新扫描'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ rootPaths, maxDepth, limit, excludeNames, refresh }, ctx) => {
    const projects = await ctx.system.discoverProjects({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    })

    return {
      count: projects.length,
      projects,
    }
  },
}

const rescanProjectDiscovery: VelaTool<Record<string, never>> = {
  description:
    '强制刷新项目发现索引。' + '适合在刚新增扫描目录、初始化新仓库或怀疑短时缓存已经过期时使用。',
  schema: z.object({}),
  permissions: ['fs:read'],
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    return ctx.system.rescanProjectDiscovery()
  },
}

const listRecentProjects: VelaTool<{
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}> = {
  description:
    '列出最近最活跃的项目候选。' +
    '会综合最近命令、后台任务、Git 改动、工作区关联和文件修改时间来排序。',
  schema: z.object({
    rootPaths: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的扫描根目录列表；省略时默认扫描常见开发目录'),
    maxDepth: z.number().int().min(0).max(12).optional().describe('从扫描根目录向下递归的最大深度'),
    limit: z.number().int().positive().max(100).optional().describe('最多返回多少个项目'),
    excludeNames: z
      .array(z.string().min(1))
      .max(40)
      .optional()
      .describe('可选的目录名黑名单；这些目录会在扫描时被直接跳过'),
    refresh: z.boolean().optional().describe('是否忽略短时缓存并强制重新扫描'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ rootPaths, maxDepth, limit, excludeNames, refresh }, ctx) => {
    const projects = await ctx.system.listRecentProjects({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    })

    return {
      count: projects.length,
      projects,
    }
  },
}

const inferActiveProject: VelaTool<{
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}> = {
  description:
    '推断当前最可能相关的活跃项目。' +
    '会综合最近命令、后台任务、Git 改动、工作区关联和文件修改时间，并返回证据和备选项目。',
  schema: z.object({
    rootPaths: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的扫描根目录列表；省略时默认扫描常见开发目录'),
    maxDepth: z.number().int().min(0).max(12).optional().describe('从扫描根目录向下递归的最大深度'),
    limit: z.number().int().positive().max(100).optional().describe('用于推断的候选项目数量'),
    excludeNames: z
      .array(z.string().min(1))
      .max(40)
      .optional()
      .describe('可选的目录名黑名单；这些目录会在扫描时被直接跳过'),
    refresh: z.boolean().optional().describe('是否忽略短时缓存并强制重新扫描'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ rootPaths, maxDepth, limit, excludeNames, refresh }, ctx) => {
    return ctx.system.inferActiveProject({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    })
  },
}

const getProjectContext: VelaTool<{
  path?: string
  include?: ProjectContextInclude[]
}> = {
  description:
    '获取某个项目的统一上下文摘要。' +
    '会整合项目信息、Git 状态、改动文件、相关后台任务、端口和最近命令；不传 path 时会自动尝试推断当前活跃项目。' +
    '如果只需要部分字段，优先传 include 白名单，例如 ["git", "changedFiles"]；省略 include 时返回完整上下文。',
  schema: z.object({
    path: z
      .string()
      .optional()
      .describe('可选的项目路径；支持绝对路径，或相对于当前激活工作区的路径'),
    include: z
      .array(projectContextIncludeSchema)
      .max(12)
      .optional()
      .describe(
        '可选字段白名单。all 返回全部；git 是 gitStatus 的简写，commands 是 recentCommandRuns 的简写，failedCommands 是 recentFailedCommandRuns 的简写'
      ),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async ({ path, include }, ctx) => {
    const summary = await ctx.system.getProjectContext({ path })

    return {
      found: !!summary,
      summary: summary ? filterProjectContextSummary(summary, include) : summary,
    }
  },
}

const readRecentLogs: VelaTool<{
  limit?: number
  sources?: Array<'background-task' | 'command-run' | 'application'>
  projectPath?: string
  taskId?: string
  runId?: string
  onlyErrors?: boolean
}> = {
  description:
    '读取最近的重要日志线索。' +
    '会汇总后台任务最近输出、失败命令摘要，以及主进程日志里的 warn/error 线索；适合排查为什么服务没响应或构建失败。',
  schema: z.object({
    limit: z.number().int().positive().max(50).optional().describe('最多返回多少条日志结果'),
    sources: z
      .array(z.enum(['background-task', 'command-run', 'application']))
      .max(3)
      .optional()
      .describe('可选的日志来源过滤'),
    projectPath: z
      .string()
      .optional()
      .describe('可选的项目路径；传入后只保留与该项目目录相关的日志'),
    taskId: z.string().optional().describe('可选的后台任务 id 过滤'),
    runId: z.string().optional().describe('可选的命令运行 id 过滤'),
    onlyErrors: z.boolean().optional().describe('是否只返回 error 级别的日志线索'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ limit, sources, projectPath, taskId, runId, onlyErrors }, ctx) => {
    const logs = await ctx.system.readRecentLogs({
      limit,
      sources,
      projectPath,
      taskId,
      runId,
      onlyErrors,
    })

    return {
      count: logs.length,
      logs,
    }
  },
}

const associateProcessesWithProjects: VelaTool<{
  limit?: number
  pid?: number
  name?: string
  commandContains?: string
  onlyCurrentUser?: boolean
  includeUnmatched?: boolean
  rootPaths?: string[]
  maxDepth?: number
  excludeNames?: string[]
  refresh?: boolean
}> = {
  description:
    '把当前运行中的进程尽量归属到本机项目。' +
    '会结合进程 cwd、后台任务、监听端口和项目扫描结果返回带 evidence 的匹配结论。',
  schema: z.object({
    limit: z.number().int().positive().max(100).optional().describe('最多返回多少个进程归属结果'),
    pid: z.number().int().positive().optional().describe('可选的精确 pid 过滤'),
    name: z.string().min(1).optional().describe('按进程名模糊过滤'),
    commandContains: z.string().min(1).optional().describe('按命令关键字模糊过滤'),
    onlyCurrentUser: z.boolean().optional().describe('是否只看当前用户的进程'),
    includeUnmatched: z.boolean().optional().describe('是否保留没有匹配到项目的进程'),
    rootPaths: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的扫描根目录列表；省略时默认扫描常见开发目录'),
    maxDepth: z.number().int().min(0).max(12).optional().describe('从扫描根目录向下递归的最大深度'),
    excludeNames: z
      .array(z.string().min(1))
      .max(40)
      .optional()
      .describe('可选的目录名黑名单；这些目录会在扫描时被直接跳过'),
    refresh: z.boolean().optional().describe('是否忽略短时缓存并强制重新扫描'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async (
    {
      limit,
      pid,
      name,
      commandContains,
      onlyCurrentUser,
      includeUnmatched,
      rootPaths,
      maxDepth,
      excludeNames,
      refresh,
    },
    ctx
  ) => {
    const associations = await ctx.system.associateProcessesWithProjects({
      limit,
      pid,
      name,
      commandContains,
      onlyCurrentUser,
      includeUnmatched,
      rootPaths,
      maxDepth,
      excludeNames,
      refresh,
    })

    return {
      count: associations.length,
      associations,
    }
  },
}

const summarizeCurrentDevEnvironment: VelaTool<{
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
  logLimit?: number
  processLimit?: number
  portLimit?: number
  sections?: DevEnvironmentSection[]
}> = {
  description:
    '总结当前最可能的开发现场。' +
    '会整合活跃项目推断、项目上下文、系统指标、相关进程、端口和最近日志，适合直接回答“我现在大概率在做什么”。' +
    '默认只返回 headline、project、risks 和 nextStep；需要端口、日志等信息时传 sections，例如 ["project", "ports", "logs"]；需要完整返回体时传 ["all"]。',
  schema: z.object({
    rootPaths: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的扫描根目录列表；省略时默认扫描常见开发目录'),
    maxDepth: z.number().int().min(0).max(12).optional().describe('从扫描根目录向下递归的最大深度'),
    limit: z
      .number()
      .int()
      .positive()
      .max(100)
      .optional()
      .describe('项目发现与活跃度推断时的候选项目数量'),
    excludeNames: z
      .array(z.string().min(1))
      .max(40)
      .optional()
      .describe('可选的目录名黑名单；这些目录会在扫描时被直接跳过'),
    refresh: z.boolean().optional().describe('是否忽略短时缓存并强制重新扫描'),
    logLimit: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe('摘要里最多包含多少条最近日志'),
    processLimit: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe('摘要里最多包含多少个相关进程'),
    portLimit: z
      .number()
      .int()
      .positive()
      .max(30)
      .optional()
      .describe('在没有明确项目上下文时，最多采样多少个监听端口'),
    sections: z
      .array(devEnvironmentSectionSchema)
      .max(11)
      .optional()
      .describe(
        '返回板块白名单。all 返回全部；project=活跃项目推断，projectContext=项目上下文，metrics=系统指标，processes=相关进程，tasks=后台任务，ports=端口，logs=最近日志，risks=风险，nextStep=下一步'
      ),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async (
    {
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
      logLimit,
      processLimit,
      portLimit,
      sections,
    },
    ctx
  ) => {
    const summary = await ctx.system.summarizeCurrentDevEnvironment({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
      logLimit,
      processLimit,
      portLimit,
    })

    return filterDevEnvironmentSummary(summary, sections)
  },
}

const diagnoseDevRuntime: VelaTool<{
  path?: string
  port?: number
  pid?: number
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}> = {
  description:
    '面向开发排障的高层诊断动作。' +
    '可围绕项目路径、端口或 pid 收集相关进程、端口、后台任务、日志和系统指标，并给出风险和下一步建议。',
  schema: z.object({
    path: z
      .string()
      .optional()
      .describe('可选的项目路径；支持绝对路径，或相对于当前激活工作区的路径'),
    port: z.number().int().positive().max(65535).optional().describe('可选的目标端口'),
    pid: z.number().int().positive().optional().describe('可选的目标进程 pid'),
    rootPaths: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的扫描根目录列表；省略时默认扫描常见开发目录'),
    maxDepth: z.number().int().min(0).max(12).optional().describe('从扫描根目录向下递归的最大深度'),
    limit: z
      .number()
      .int()
      .positive()
      .max(100)
      .optional()
      .describe('项目发现与活跃度推断时的候选项目数量'),
    excludeNames: z
      .array(z.string().min(1))
      .max(40)
      .optional()
      .describe('可选的目录名黑名单；这些目录会在扫描时被直接跳过'),
    refresh: z.boolean().optional().describe('是否忽略短时缓存并强制重新扫描'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async ({ path, port, pid, rootPaths, maxDepth, limit, excludeNames, refresh }, ctx) => {
    return ctx.system.diagnoseDevRuntime({
      path,
      port,
      pid,
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    })
  },
}

const listProcesses: VelaTool<{
  limit: number
  pid?: number
  name?: string
  commandContains?: string
  user?: string
  onlyCurrentUser?: boolean
  minCpuPercent?: number
  minMemoryMB?: number
  includeCwd?: boolean
}> = {
  description:
    '列出当前系统进程，适合排查 dev server、重复启动、异常高 CPU 或高内存进程。' +
    '默认不解析 cwd；只有在明确需要时再开启 includeCwd，因为这会更慢。',
  schema: z.object({
    limit: requiredResultLimit(100, '最多返回多少个进程'),
    pid: z.number().int().positive().optional().describe('可选的精确 pid 过滤'),
    name: z.string().min(1).optional().describe('按进程名模糊过滤，例如 node、python、vite'),
    commandContains: z.string().min(1).optional().describe('按完整命令行关键字模糊过滤'),
    user: z.string().min(1).optional().describe('只返回指定用户的进程'),
    onlyCurrentUser: z.boolean().optional().describe('是否只返回当前用户的进程'),
    minCpuPercent: z
      .number()
      .min(0)
      .max(10_000)
      .optional()
      .describe('只返回 CPU 占用不低于该值的进程'),
    minMemoryMB: z
      .number()
      .min(0)
      .max(1024 * 1024)
      .optional()
      .describe('只返回内存占用不低于该值的进程，单位 MB'),
    includeCwd: z
      .boolean()
      .optional()
      .describe('是否补充进程 cwd；开启后会更慢，但更适合做项目归属排查'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    {
      limit,
      pid,
      name,
      commandContains,
      user,
      onlyCurrentUser,
      minCpuPercent,
      minMemoryMB,
      includeCwd,
    },
    ctx
  ) => {
    const processes = await ctx.system.listProcesses({
      limit,
      pid,
      name,
      commandContains,
      user,
      onlyCurrentUser,
      minCpuPercent,
      minMemoryBytes:
        typeof minMemoryMB === 'number' ? Math.round(minMemoryMB * 1024 * 1024) : undefined,
      includeCwd,
    })

    return {
      count: processes.length,
      processes,
    }
  },
}

const listOpenPorts: VelaTool<{
  limit: number
  pid?: number
  processName?: string
  port?: number
  ports?: number[]
  rangeStart?: number
  rangeEnd?: number
  includeCwd?: boolean
}> = {
  description:
    '列出当前监听中的 TCP 端口，适合排查 3000、5173、8000、8080 等端口被谁占用。' +
    '默认会返回进程名和命令；开启 includeCwd 后还能帮助判断它属于哪个项目。',
  schema: z
    .object({
      limit: requiredResultLimit(50, '最多返回多少个端口结果'),
      pid: z.number().int().positive().optional().describe('只看某个 pid 占用的端口'),
      processName: z.string().min(1).optional().describe('按进程名模糊过滤'),
      port: z.number().int().positive().max(65535).optional().describe('查询单个端口'),
      ports: z
        .array(z.number().int().positive().max(65535))
        .max(20)
        .optional()
        .describe('查询多个精确端口'),
      rangeStart: z.number().int().positive().max(65535).optional().describe('端口范围起点'),
      rangeEnd: z.number().int().positive().max(65535).optional().describe('端口范围终点'),
      includeCwd: z.boolean().optional().describe('是否补充端口所属进程的 cwd'),
    })
    .superRefine((value, refinementContext) => {
      if (
        typeof value.rangeStart === 'number' &&
        typeof value.rangeEnd === 'number' &&
        value.rangeStart > value.rangeEnd
      ) {
        refinementContext.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rangeEnd'],
          message: 'rangeEnd 必须大于或等于 rangeStart',
        })
      }
    }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    { limit, pid, processName, port, ports, rangeStart, rangeEnd, includeCwd },
    ctx
  ) => {
    const entries = await ctx.system.listOpenPorts({
      limit,
      pid,
      processName,
      port,
      ports,
      rangeStart,
      rangeEnd,
      includeCwd,
    })

    return {
      count: entries.length,
      ports: entries,
    }
  },
}

const globalSearch: VelaTool<{
  query: string
  mode?: 'paths' | 'content'
  rootPath?: string
  limit: number
  maxDepth: number
  entryTypes?: Array<'file' | 'directory'>
  pathMatchMode?: 'contains' | 'exact' | 'fuzzy'
  extensions?: string[]
  caseSensitive?: boolean
  regex?: boolean
  maxResultsPerFile?: number
  includeHidden?: boolean
  unrestricted?: boolean
}> = {
  description:
    '在工作区之外做全局搜索。' +
    '可按路径名搜索文件和目录，也可按内容搜索文本文件；省略 rootPath 时默认从用户主目录开始做真正的全局搜索。' +
    '只有在你明确想把范围收窄到某个目录时，才传 rootPath。' +
    '默认会跳过隐藏目录、Library、node_modules 等重目录；用户明确要搜 App 内部、缓存或系统式目录时，可传 unrestricted=true 完全放开跳过规则。' +
    '必须显式传入 limit 和 maxDepth；content 模式还必须传 maxResultsPerFile。' +
    '路径搜索默认使用模糊匹配，适合在不知道项目具体位置时先全局定位目标目录、文件或关键词。',
  schema: z
    .object({
      ...globalSearchBaseSchema,
      mode: z
        .enum(['paths', 'content'])
        .optional()
        .describe('搜索模式：paths 搜路径，content 搜文件内容；默认是 paths'),
      maxResultsPerFile: z
        .number()
        .int()
        .positive()
        .max(20)
        .optional()
        .describe('content 模式必填：每个文件最多返回多少个匹配；paths 模式会忽略该字段'),
    })
    .superRefine(refineContentSearchInput),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    return ctx.system.globalSearch(input)
  },
}

const manageWorkspaceRoots: VelaTool<{
  action: 'list' | 'add' | 'remove' | 'switch'
  path?: string
}> = {
  description:
    '管理当前会话的工作区根目录。' +
    '用一个工具完成列出、新增、移除和切换工作区；当用户点名具体项目时，应先用它把目标目录加入并切过去。' +
    'add/switch 到非 session 工作区会请求用户授权；授权在本会话内持续有效。' +
    '如果只是要放临时文件或导出测试产物，应优先切回 session 工区。',
  schema: z
    .object({
      action: z
        .enum(['list', 'add', 'remove', 'switch'])
        .describe('要执行的动作：list、add、remove 或 switch'),
      path: z
        .string()
        .optional()
        .describe('add、remove、switch 时需要的目录路径；支持绝对路径，或相对于当前工作区的路径'),
    })
    .superRefine((value, refinementContext) => {
      if (value.action !== 'list' && !value.path?.trim()) {
        refinementContext.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['path'],
          message: `${value.action} 动作必须提供 path`,
        })
      }
    }),
  permissions: ['workspace:root'],
  execute: async ({ action, path }, ctx) => {
    const trimmedPath = path?.trim()
    const authorization =
      action === 'add' || action === 'switch'
        ? await ctx.workspace.prepareWorkspaceSwitch(
            trimmedPath!,
            action === 'add'
              ? '模型需要添加并切换到该工作区以继续当前任务。'
              : '模型需要切换到该工作区以继续当前任务。'
          )
        : null

    if (authorization && !authorization.approved) {
      return {
        action,
        path: trimmedPath ?? null,
        approved: false,
        switched: false,
        rejectionMessage: authorization.rejectionMessage,
        message: authorization.message,
        roots: ctx.system.listWorkspaceRoots(),
        activeRoot: ctx.system.getOverview().activeWorkspaceRoot,
      }
    }

    const roots = (() => {
      switch (action) {
        case 'list':
          return ctx.system.listWorkspaceRoots()
        case 'add':
          return ctx.system.listWorkspaceRoots()
        case 'remove':
          return ctx.system.removeWorkspaceRoot(trimmedPath!)
        case 'switch':
          return ctx.system.listWorkspaceRoots()
      }
    })()

    return {
      action,
      path: trimmedPath ?? null,
      approved: authorization?.approved ?? true,
      switched: authorization?.switched ?? false,
      authorizationMessage: authorization?.message ?? null,
      roots,
      activeRoot: ctx.system.getOverview().activeWorkspaceRoot,
    }
  },
}

const openPath: VelaTool<{ path: string }> = {
  description: '用系统默认方式打开一个文件或目录。可用于打开文档、目录、图片或其他本地资源。',
  schema: z.object({
    path: z.string().min(1).describe('要打开的文件或目录路径'),
  }),
  permissions: ['system:open'],
  execute: async ({ path }, ctx) => {
    return ctx.system.openPath(path)
  },
}

const revealPath: VelaTool<{ path: string }> = {
  description: '在系统文件管理器中定位一个文件或目录，便于用户直接查看或后续手动操作。',
  schema: z.object({
    path: z.string().min(1).describe('要定位的文件或目录路径'),
  }),
  permissions: ['system:open'],
  execute: async ({ path }, ctx) => {
    return ctx.system.revealPath(path)
  },
}

const openApplication: VelaTool<{ application: string; targetPath?: string; args?: string[] }> = {
  description: '启动一个本地应用；也可以附带目标文件路径，让系统用指定应用打开它。',
  schema: z.object({
    application: z
      .string()
      .min(1)
      .describe('应用名称，例如 "TextEdit"、"Microsoft Word"、"Visual Studio Code"'),
    targetPath: z.string().optional().describe('可选的目标文件路径'),
    args: z.array(z.string()).optional().describe('传给应用的参数列表'),
  }),
  permissions: ['system:app'],
  execute: async ({ application, targetPath, args }, ctx) => {
    return ctx.system.openApplication(application, { targetPath, args })
  },
}

const runSystemCommand: VelaTool<{
  command: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
  maxOutputChars?: number
}> = {
  description:
    '执行系统级命令，不受当前工作区根目录限制；在需要时也可启动长期运行的本地服务。' +
    '默认每路 stdout/stderr 保留最后 8000 字符，输出被截断时会返回完整输出 logPath；需要更多上下文时显式传 maxOutputChars。',
  schema: z.object({
    command: z.string().min(1).describe('要执行的 shell 命令'),
    cwd: z
      .string()
      .optional()
      .describe('可选的工作目录；支持绝对路径，或在已有激活工作区时使用相对路径'),
    timeoutMs: z.number().int().positive().max(600000).optional().describe('超时时间，单位毫秒'),
    background: z
      .boolean()
      .optional()
      .describe('是否以后台方式启动命令，适合 dev server、watcher 或端口转发'),
    maxOutputChars: z
      .number()
      .int()
      .positive()
      .max(50000)
      .optional()
      .describe('每路 stdout/stderr 最多返回多少字符；默认 8000，最大 50000'),
  }),
  permissions: ['process:exec:unsafe'],
  isConcurrencySafe: () => false,
  execute: async ({ command, cwd, timeoutMs, background, maxOutputChars }, ctx) => {
    const plan = analyzeCommandExecution(command)
    const shouldRunInBackground =
      background === true || (background !== false && plan.shouldStartInBackground)

    if (shouldRunInBackground && !ctx.system.canStartBackgroundCommands()) {
      throw new AppError('PERMISSION', '当前未允许模型启动长期运行的命令。')
    }

    if (plan.shouldRequestConfirmation) {
      if (!ctx.execution) {
        throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求命令确认。')
      }

      await ctx.execution.awaitConfirmation(
        buildBackgroundCommandConfirmationMessage(command, plan, '系统环境', shouldRunInBackground),
        ctx.abortSignal
      )
    }

    const result = await ctx.system.runCommand(
      command,
      {
        cwd,
        timeoutMs,
        background: shouldRunInBackground,
        maxOutputChars,
      },
      plan.isDangerous
    )
    if (!result.backgroundProcess) {
      return result
    }

    return {
      ...result,
      backgroundProcess: {
        ...result.backgroundProcess,
        ports: plan.ports,
        reason: plan.reason,
        autoStarted: plan.shouldStartInBackground && background !== true,
      },
    }
  },
}

const refreshShellEnvironment: VelaTool<Record<string, never>> = {
  description:
    '刷新当前登录 shell 环境缓存，重新载入 PATH 和其他环境变量。' +
    '在刚安装命令行工具、修改 shell 配置或发现命令缺失后使用。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    if (!ctx.system.canRefreshShellEnvironment()) {
      throw new AppError('PERMISSION', '当前未允许模型主动刷新 shell 环境。')
    }

    return ctx.system.refreshShellEnvironment()
  },
}

const listBackgroundTasks: VelaTool<{
  limit?: number
  onlyRunning?: boolean
}> = {
  description:
    '查看由当前产品启动过的后台任务。' +
    '适合排查 dev server、watcher、端口占用和长期运行命令是否仍然存活。',
  schema: z.object({
    limit: z.number().int().positive().max(100).optional().describe('最多返回多少个后台任务'),
    onlyRunning: z.boolean().optional().describe('是否只返回当前仍在运行的后台任务'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ limit, onlyRunning }, ctx) => {
    const tasks = await ctx.system.listBackgroundTasks({ limit, onlyRunning })

    return {
      count: tasks.length,
      tasks,
    }
  },
}

function requireSelfIteration(ctx: ToolContext): ToolSelfIterationApi {
  if (!ctx.selfIteration) {
    throw new AppError('VALIDATION', '当前运行时没有可用的分身调度能力。')
  }

  return ctx.selfIteration
}

const diagnoseSelfIterationTarget: VelaTool<Record<string, never>> = {
  description:
    '查看开发工作台分身运行目标的状态与健康诊断。只读，不会启动分身。' +
    '适合先判断是否已经有可用分身，再决定是否按需启动。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => requireSelfIteration(ctx).diagnoseTarget(),
}

const startSelfIterationTarget: VelaTool<{
  command?: string
  runId?: string
  objective?: string
  useWorktree?: boolean
}> = {
  description:
    '按需启动开发工作台分身运行目标。默认会创建/复用隔离 worktree 分支，并和主进程共用模型配置。' +
    '只有在你已经判断需要分身验证、复现或隔离执行时才调用；不要作为任务开始时的默认动作。',
  schema: z.object({
    command: z
      .string()
      .optional()
      .describe('可选启动命令；省略时使用默认生产构建 + Electron 启动命令。'),
    runId: z.string().optional().describe('可选 self-iteration run id，用于关联分身分支。'),
    objective: z.string().optional().describe('当前验证或调试目标，用于分支命名和日志。'),
    useWorktree: z
      .boolean()
      .optional()
      .describe('是否使用隔离 worktree 分支；默认 true。只有明确要复用源工作区时才传 false。'),
  }),
  permissions: ['process:exec'],
  isConcurrencySafe: () => false,
  execute: async ({ command, runId, objective, useWorktree }, ctx) =>
    requireSelfIteration(ctx).startTarget({
      command,
      runId,
      objective,
      useWorktree: useWorktree ?? true,
    }),
}

const inspectSelfIterationTarget: VelaTool<{
  pageId?: string
  includeScreenshot?: boolean
  includeDom?: boolean
  includeConsole?: boolean
}> = {
  description:
    '检查已启动分身运行目标的页面、DOM、截图、控制台和运行时错误。不会启动分身。' +
    '适合在分身验证前后收集证据。',
  schema: z.object({
    pageId: z.string().optional().describe('可选 DevTools page id；省略时自动选择页面。'),
    includeScreenshot: z.boolean().optional().describe('是否包含截图；默认 true。'),
    includeDom: z.boolean().optional().describe('是否包含 DOM 摘要；默认 true。'),
    includeConsole: z.boolean().optional().describe('是否包含控制台日志；默认 true。'),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ pageId, includeScreenshot, includeDom, includeConsole }, ctx) =>
    requireSelfIteration(ctx).inspectTarget({
      pageId,
      includeScreenshot: includeScreenshot ?? true,
      includeDom: includeDom ?? true,
      includeConsole: includeConsole ?? true,
    }),
}

const chatWithSelfIterationTarget: VelaTool<{
  message: string
  pageId?: string
  waitForCompletion?: boolean
  timeoutMs?: number
}> = {
  description:
    '向已启动的分身聊天运行时发送验证或复现问题，并返回分身回复与运行摘要。' +
    '用于让分身在隔离分支中执行验证、说明结果，再把结果交还给主模型决策下一步。',
  schema: z.object({
    message: z.string().min(1).describe('要发给分身的验证、复现或检查指令。'),
    pageId: z.string().optional().describe('可选 DevTools page id；省略时自动选择页面。'),
    waitForCompletion: z.boolean().optional().describe('是否等待分身本轮完成；默认 true。'),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(180000)
      .optional()
      .describe('等待分身完成的超时时间，默认由运行时决定。'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => false,
  execute: async ({ message, pageId, waitForCompletion, timeoutMs }, ctx) =>
    requireSelfIteration(ctx).chatWithTarget({
      message,
      pageId,
      waitForCompletion: waitForCompletion ?? true,
      timeoutMs,
    }),
}

const stopSelfIterationTarget: VelaTool<{
  force?: boolean
}> = {
  description: '停止当前开发工作台分身运行目标。仅在验证结束、分身卡死或用户要求停止时调用。',
  schema: z.object({
    force: z.boolean().optional().describe('是否强制停止；默认 false。'),
  }),
  permissions: ['process:exec'],
  isConcurrencySafe: () => false,
  execute: async ({ force }, ctx) => requireSelfIteration(ctx).stopTarget({ force }),
}

export const systemTools = {
  get_system_overview: getSystemOverview,
  inspect_system_environment: inspectSystemEnvironment,
  get_system_metrics: getSystemMetrics,
  discover_projects: discoverProjects,
  rescan_project_discovery: rescanProjectDiscovery,
  list_recent_projects: listRecentProjects,
  infer_active_project: inferActiveProject,
  get_project_context: getProjectContext,
  read_recent_logs: readRecentLogs,
  associate_processes_with_projects: associateProcessesWithProjects,
  summarize_current_dev_environment: summarizeCurrentDevEnvironment,
  diagnose_dev_runtime: diagnoseDevRuntime,
  list_processes: listProcesses,
  list_open_ports: listOpenPorts,
  global_search: globalSearch,
  manage_workspace_roots: manageWorkspaceRoots,
  refresh_shell_environment: refreshShellEnvironment,
  list_background_tasks: listBackgroundTasks,
  open_path: openPath,
  reveal_path: revealPath,
  open_application: openApplication,
  run_system_command: runSystemCommand,
  diagnose_self_iteration_target: diagnoseSelfIterationTarget,
  start_self_iteration_target: startSelfIterationTarget,
  inspect_self_iteration_target: inspectSelfIterationTarget,
  chat_with_self_iteration_target: chatWithSelfIterationTarget,
  stop_self_iteration_target: stopSelfIterationTarget,
}
