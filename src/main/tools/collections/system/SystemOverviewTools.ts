import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { buildSystemOverview } from './SystemToolHelpers'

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

const systemOverviewTools = {
  get_system_overview: getSystemOverview,
  inspect_system_environment: inspectSystemEnvironment,
  get_system_metrics: getSystemMetrics,
}

export { systemOverviewTools }
