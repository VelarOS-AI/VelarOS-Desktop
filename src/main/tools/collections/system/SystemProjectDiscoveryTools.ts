import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { filterProjectContextSummary, projectContextIncludeSchema } from './SystemToolHelpers'
import type { ProjectContextInclude } from './SystemToolHelpers'

// 扫描本机目录并识别项目候选，返回项目类型、包管理器、Git 等摘要信息。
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
    // 实际扫描策略在 system provider 内实现，这里只负责透传过滤参数。
    const projects = await ctx.system.discoverProjects({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    })

    return {
      // count 方便调用方在不展开 projects 时也能判断是否发现结果。
      count: projects.length,
      projects,
    }
  },
}

// 强制刷新项目发现缓存，适合用户刚创建/移动项目之后调用。
const rescanProjectDiscovery: VelaTool<Record<string, never>> = {
  description:
    '强制刷新项目发现索引。' + '适合在刚新增扫描目录、初始化新仓库或怀疑短时缓存已经过期时使用。',
  schema: z.object({}),
  permissions: ['fs:read'],
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    // 刷新索引可能触发较多文件系统扫描，因此标记为非并发安全。
    return ctx.system.rescanProjectDiscovery()
  },
}

// 按活跃度列出最近项目，比纯扫描更适合“我刚才在哪个项目里干活”这类场景。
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
    // 活跃度排序由系统层综合命令历史、后台任务、Git 改动和文件时间完成。
    const projects = await ctx.system.listRecentProjects({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    })

    return {
      // 保留 count，减少调用方为了得到数量而遍历数组。
      count: projects.length,
      projects,
    }
  },
}

// 根据最近活动推断当前最可能相关的项目，通常用于没有明确 cwd 的任务开头。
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
    // 返回值通常包含候选项目和证据，便于调用方解释为什么选中该项目。
    return ctx.system.inferActiveProject({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    })
  },
}

// 获取单个项目的统一上下文：Git、改动文件、后台任务、端口和最近命令等。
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
    // path 为空时由系统层自动推断当前活跃项目。
    const summary = await ctx.system.getProjectContext({ path })

    return {
      found: !!summary,
      // include 只做返回字段裁剪，不影响系统层采集的上下文完整性。
      summary: summary ? filterProjectContextSummary(summary, include) : summary,
    }
  },
}

// 项目发现相关工具的注册表，供上层 SystemTools 聚合。
const systemProjectDiscoveryTools = {
  discover_projects: discoverProjects,
  rescan_project_discovery: rescanProjectDiscovery,
  list_recent_projects: listRecentProjects,
  infer_active_project: inferActiveProject,
  get_project_context: getProjectContext,
}

export { systemProjectDiscoveryTools }
