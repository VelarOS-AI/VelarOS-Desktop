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

// inspectSystemEnvironment / getSystemMetrics 工具实现已删除（审查报告 m12 死代码清理）：
// 它们既没在 systemOverviewTools 注册表里登记，外层 SystemTools.ts 也没有 re-export；
// renderer 端 i18n 里仍然保留 inspect_system_environment / get_system_metrics 文案是
// 旧字典残留，下次国际化清理时一并移除。如需重新启用，请同步在工具集合中登记。

// 对外注册的系统概览类工具集合。
const systemOverviewTools = {
  get_system_overview: getSystemOverview,
}

export { systemOverviewTools }
