import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { devEnvironmentSectionSchema, filterDevEnvironmentSummary } from './SystemToolHelpers'
import type { DevEnvironmentSection } from './SystemToolHelpers'

// 读取与开发现场相关的近期日志线索：后台任务、命令运行和应用日志。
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
    // 具体日志聚合由系统层完成，这里只负责把过滤条件传下去。
    const logs = await ctx.system.readRecentLogs({
      limit,
      sources,
      projectPath,
      taskId,
      runId,
      onlyErrors,
    })

    return {
      // count 用于快速判断是否拿到了排障线索。
      count: logs.length,
      logs,
    }
  },
}

// 将当前系统进程尽量归属到项目，帮助判断某个 dev server 属于哪个仓库。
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
    // 系统层会综合进程 cwd、后台任务记录、端口和项目扫描结果生成 evidence。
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
      // associations 中可能包含未匹配项，取决于 includeUnmatched。
      count: associations.length,
      associations,
    }
  },
}

// 汇总当前开发现场，默认只返回高信号字段，避免普通调用过重。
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
    // 先让系统层收集完整摘要，再由 filterDevEnvironmentSummary 按 sections 裁剪。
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

    // sections 为空时会使用 helper 中定义的默认板块。
    return filterDevEnvironmentSummary(summary, sections)
  },
}

// 面向排障的一站式诊断：可围绕项目路径、端口或 pid 收集运行态证据。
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
    // 诊断逻辑在系统层统一实现，便于跨工具复用相同的项目/端口/日志关联算法。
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

// 项目运行态工具注册表，供 systemProjectTools 聚合。
const systemProjectRuntimeTools = {
  read_recent_logs: readRecentLogs,
  associate_processes_with_projects: associateProcessesWithProjects,
  summarize_current_dev_environment: summarizeCurrentDevEnvironment,
  diagnose_dev_runtime: diagnoseDevRuntime,
}

export { systemProjectRuntimeTools }
