import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { buildSystemOverview } from './Helpers'
import type { VelaTool } from './Types'

// 系统能力总览工具：给模型快速判断当前能打开路径、运行命令、刷新 shell 等能力。
const getSystemOverview: VelaTool<{ compact?: boolean }> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '查看当前系统控制能力与工作区状态。' +
      '默认返回紧凑概览，只包含 activeRoot、browser site、shell 刷新状态和 canXxx 能力；需要完整 provider/root 列表时传 compact=false。' +
      '不用于检测 shell、PATH 或命令是否存在。',
  }),
  schema: z.object({
    compact: z.boolean().optional().describe('是否返回紧凑概览；默认 true'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ compact }, ctx) =>
    // 默认走紧凑模式，只有调用方明确 compact=false 时才返回完整 provider/root 列表。
    buildSystemOverview(ctx, compact ?? true),
}

// 检查 shell、PATH、工作区 root 和常用命令可用性。
const inspectSystemEnvironment: VelaTool<{ commands?: string[] }> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '检查当前系统环境，包括 OS、shell、PATH entries、工作区 root 和指定命令是否可用。' +
      '适合排查 PATH 没刷新、git/node/bun/npm 等命令不可见、active workspace root 与会话 root 不一致等问题。' +
      '不执行用户命令，只做环境和命令解析检查。',
  }),
  schema: z.object({
    commands: z
      .array(z.string().min(1).max(100))
      .max(30)
      .optional()
      .describe('可选：要检查是否可用的命令名，例如 git、node、bun、npm。'),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ commands }, ctx) =>
    // 空数组等同于不指定命令；provider 会返回基础环境和默认检查结果。
    ctx.system.inspectEnvironment(commands && commands.length > 0 ? commands : undefined),
}

// 采样 CPU、内存、磁盘、swap、load average 和 top processes。
const getSystemMetrics: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'system-control',
    description:
      '采样当前系统资源指标，包括 CPU、内存、swap、磁盘、load average 和 top processes。' +
      '适合判断机器是否资源紧张、构建或测试慢是否可能由系统负载导致。' +
      '这是一次性快照，不是持续监控。',
  }),
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => ctx.system.getSystemMetrics(),
}

// 对外注册的系统概览类工具集合。
const systemOverviewTools = {
  get_system_overview: getSystemOverview,
  inspect_system_environment: inspectSystemEnvironment,
  get_system_metrics: getSystemMetrics,
}

export { systemOverviewTools }
