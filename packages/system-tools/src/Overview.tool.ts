import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { buildSystemOverview } from './Helpers'
import type { VelaTool } from './Types'

// 系统能力总览工具：给模型快速判断当前能打开路径、运行命令、刷新 shell 等能力。
const getSystemOverview: VelaTool<{ compact?: boolean }> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '查看系统能力与工作区状态。',
    suitable: [
      '任务开头快速确认当前 active workspace、browser site 和系统能力开关。',
      '需要知道当前是否允许打开路径、运行命令、刷新 shell 或启动后台任务。',
    ],
    forbidden: [
      '不要用它检测具体命令是否存在；命令可用性用 inspect_system_environment。',
      '不要用它读取文件或执行命令；它只返回状态概览。',
    ],
    protocol: [
      '先用默认 compact=true 快速判断当前状态。',
      '只有需要完整 provider/root 明细时才传 compact=false。',
    ],
    usage: ['传空对象获取紧凑概览；需要完整列表时传 compact=false。'],
    examples: ['查看当前 active workspace：get_system_overview({})。'],
    notes: ['返回的是调用时快照，后续切换工作区或能力变化后需要重新读取。'],
  }),
  schema: z.object({
    compact: z.boolean().optional().describe(
      parameterDescription({
        description: '是否返回紧凑概览。',
        usage: ['默认 true；需要 provider/root 明细时传 false。'],
      })
    ),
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
    description: '检查系统环境和命令可见性。',
    suitable: [
      '排查 PATH、shell、工作区 root 或常用 CLI 是否可见。',
      '刷新 shell 后验证 git、node、bun、npm 等命令是否解析成功。',
    ],
    forbidden: [
      '不要用它执行用户命令；需要执行命令时用 run_command 或 workspace run_command。',
      '不要把命令不可见直接当作未安装；可能只是 shell 环境未刷新。',
    ],
    protocol: [
      '先列出需要验证的命令名，避免一次检查无关命令。',
      '如果命令缺失且刚安装过工具，先 refresh_shell_environment 再复查。',
    ],
    usage: ['传 commands 检查指定命令；不传时返回基础环境信息。'],
    examples: ['检查 git 和 bun：inspect_system_environment({ commands: ["git", "bun"] })。'],
    notes: ['本工具只做解析和环境采样，不会运行命令主体。'],
  }),
  schema: z.object({
    commands: z
      .array(z.string().min(1).max(100))
      .max(30)
      .optional()
      .describe(
        parameterDescription({
          description: '要检查的命令名列表。',
          usage: ['例如 git、node、bun、npm；最多 30 个。'],
          notes: ['省略时只返回基础环境信息。'],
        })
      ),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ commands }, ctx) =>
    // 空数组等同于不指定命令；provider 会返回基础环境和默认检查结果。
    ctx.system.inspectEnvironment(optionalWhen((commands && commands.length > 0), commands)),
}

// 采样 CPU、内存、磁盘、swap、load average 和 top processes。
const getSystemMetrics: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '采样当前系统资源指标。',
    suitable: [
      '判断构建、测试或浏览器自动化变慢是否可能由系统资源紧张导致。',
      '需要一次性查看 CPU、内存、磁盘、swap、load average 和 top processes。',
    ],
    forbidden: [
      '不要用它做持续监控或等待资源恢复；它只采样一次。',
      '不要用它替代具体进程归属分析；进程关联项目用 associate_processes_with_projects。',
    ],
    protocol: [
      '在怀疑系统负载影响任务前后各采样一次，结合命令耗时或失败日志判断。',
      '发现资源紧张后再定位具体后台任务、端口或进程。',
    ],
    usage: ['调用时传空对象。'],
    examples: ['查看当前机器负载：get_system_metrics({})。'],
    notes: ['返回值是瞬时快照，top processes 可能在下一次采样时变化。'],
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
