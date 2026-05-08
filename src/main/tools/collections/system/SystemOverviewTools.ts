import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { buildSystemOverview } from './SystemToolHelpers'

// 系统能力总览工具：给模型快速判断当前能打开路径、运行命令、刷新 shell 等能力。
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
    // 默认走紧凑模式，只有调用方明确 compact=false 时才返回完整 provider/root 列表。
    return buildSystemOverview(ctx, compact !== false)
  },
}

// 检查 shell/OS/命令可用性，通常用于确认 git、rg、node 等系统依赖是否存在。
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
    // commands 为空时使用系统服务内置的默认命令集合。
    return ctx.system.inspectEnvironment(commands)
  },
}

// 获取机器运行态指标，偏诊断用途，不读写用户文件。
const getSystemMetrics: VelaTool<Record<string, never>> = {
  description:
    '获取当前机器的运行态摘要，包括 CPU、内存、swap、磁盘、load average 和 top processes。' +
    '适合排查构建慢、机器卡顿、资源占满或 watcher 异常。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    // 具体 CPU/内存/磁盘/top processes 采集由 system provider 封装。
    return ctx.system.getSystemMetrics()
  },
}

// 对外注册的系统概览类工具集合。
const systemOverviewTools = {
  get_system_overview: getSystemOverview,
  inspect_system_environment: inspectSystemEnvironment,
  get_system_metrics: getSystemMetrics,
}

export { systemOverviewTools }
