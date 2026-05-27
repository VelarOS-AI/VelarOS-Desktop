import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import type { ProjectContextInclude } from './Helpers'
import {
  filterProjectContextSummary,
  optionalProjectDiscoveryLimit,
  projectContextIncludeSchema,
  projectDiscoveryScanBaseSchema,
} from './Helpers'
import type { VelaTool } from './Types'

// 扫描本机目录并识别项目候选，返回项目类型、包管理器、Git 等摘要信息。
const discoverProjects: VelaTool<{
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '按文件系统扫描本机或指定目录，盘点有哪些项目仓库（回答「这里有什么项目」）。' +
      '只依据目录 marker 与文件修改时间排序，不读取命令历史、后台任务或 Git 活跃度。' +
      '适合探索未知目录、列全量候选、找从未打开过的新仓库；需要 refresh=true 可强制重扫。' +
      '若关心「最近在哪个项目干活」，请改用 list_recent_projects 或 infer_active_project。',
  }),
  schema: z.object({
    ...projectDiscoveryScanBaseSchema,
    limit: optionalProjectDiscoveryLimit('最多返回多少个项目'),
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

// 按活跃度列出最近项目，比纯扫描更适合“我刚才在哪个项目里干活”这类场景。
const listRecentProjects: VelaTool<{
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '按使用痕迹列出最近最活跃的项目（回答「我最近在哪个项目干活」）。' +
      '在扫描候选基础上，综合最近命令 cwd、后台任务、工作区 root、Git 未提交改动与文件修改时间打分排序，' +
      '并返回 score、evidence、lastActiveAt 等活跃度字段。' +
      '适合任务开头选项目、找刚才在改的那个仓库；不是按磁盘 mtime 做纯盘点——列全量或探索陌生目录请用 discover_projects。',
  }),
  schema: z.object({
    ...projectDiscoveryScanBaseSchema,
    limit: optionalProjectDiscoveryLimit('最多返回多少个项目'),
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
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '推断当前最可能相关的活跃项目。' +
      '会综合最近命令、后台任务、Git 改动、工作区关联和文件修改时间，并返回证据和备选项目。',
  }),
  schema: z.object({
    ...projectDiscoveryScanBaseSchema,
    limit: optionalProjectDiscoveryLimit('用于推断的候选项目数量'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ rootPaths, maxDepth, limit, excludeNames, refresh }, ctx) =>
    // 返回值通常包含候选项目和证据，便于调用方解释为什么选中该项目。
    ctx.system.inferActiveProject({
      rootPaths,
      maxDepth,
      limit,
      excludeNames,
      refresh,
    }),
}

// 获取单个项目的统一上下文：Git、改动文件、后台任务、端口和最近命令等。
const getProjectContext: VelaTool<{
  path?: string
  include?: ProjectContextInclude[]
}> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '获取某个项目的统一上下文摘要。' +
      '会整合项目信息、Git 状态、改动文件、相关后台任务、端口和最近命令；不传 path 时会自动尝试推断当前活跃项目。' +
      '如果只需要部分字段，优先传 include 白名单，例如 ["git", "changedFiles"]；省略 include 时返回完整上下文。',
  }),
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
  list_recent_projects: listRecentProjects,
  infer_active_project: inferActiveProject,
  get_project_context: getProjectContext,
}

export { systemProjectDiscoveryTools }
