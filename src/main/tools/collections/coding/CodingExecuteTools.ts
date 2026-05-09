import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../ToolTypes'
import { codingToolHelper } from '../utils/CodingToolHelper'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
} from '../../utils/CommandExecutionPolicyHelper'
import { runWithDirectory } from './CodingToolHelpers'

/** 执行项目验证计划。 */
const runVerificationPlan: VelaTool<{
  cwd?: string
  changedPaths?: string[]
  goal?: 'quick' | 'standard' | 'thorough'
  maxCommands?: number
  stopOnFailure?: boolean
  allowRepeat?: boolean
}> = {
  description:
    '基于项目脚本和改动路径执行一套面向项目的验证计划。' +
    '当你希望 Agent 真正执行推荐检查，而不只是给建议时使用它。' +
    '验证通常应放在完成实现并检查 diff 后的最终收尾阶段，不要在每次小改后反复运行。' +
    '不传 maxCommands 时会执行全部推荐命令（最多 10 条），耗时较长；快速验证建议传 maxCommands: 3。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    changedPaths: z
      .array(z.string().min(1))
      .max(100)
      .optional()
      .describe('可选的改动文件路径，相对于工作区根目录'),
    goal: z
      .enum(['quick', 'standard', 'thorough'])
      .optional()
      .describe('验证执行的强度：快速、标准或彻底'),
    maxCommands: z.number().int().positive().max(10).optional().describe('最多执行多少条验证命令'),
    stopOnFailure: z.boolean().optional().describe('遇到失败后是否停止后续命令'),
    allowRepeat: z
      .boolean()
      .optional()
      .describe('仅当用户明确要求重复运行同一验证计划时传 true；默认避免重复验证。'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, changedPaths, goal, maxCommands, stopOnFailure }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 未传 changedPaths 时从 session/Git 推断，保持验证范围贴近当前改动。
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    // runVerificationPlan 会按项目脚本执行命令，具有进程副作用，不能并发。
    const run = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.runVerificationPlan({
        changedPaths: effectiveChangedPaths,
        goal,
        maxCommands,
        stopOnFailure,
      })
    )
    // 验证步骤输出可能很长，只保留前几条摘要和截断标记。
    const { results: steps, truncated } = codingToolHelper.limitResults(run.steps, 6)
    return {
      ...run,
      steps,
      stepsTruncated: truncated,
    }
  },
}

/** 在工作区运行任意 shell 命令。 */
const runCommand: VelaTool<{
  command: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
  maxOutputChars?: number
  parallel?: boolean
  allowRepeat?: boolean
}> = {
  description:
    '在当前工作区内运行 shell 命令。' +
    '可用于测试、构建、类型检查、仓库检查，以及在需要时启动长期运行的本地服务。' +
    '默认命令串行执行；只有用户要求并行且命令彼此独立时，才为每条命令传 parallel: true。' +
    '测试、构建、类型检查、lint 等验证命令只在收尾阶段运行一次；实现过程中优先批量读写。' +
    '默认每路 stdout/stderr 保留最多 20000 字符；tsc 等输出较多的命令可显式传 maxOutputChars（最大 50000）。' +
    '返回 truncated=true 时，必须立即进行补读：以更大的 maxOutputChars 重跑，或用 read_any_file 工具读取返回的 logPath 获取完整输出——不得忽略截断结果。',
  schema: z.object({
    command: z.string().min(1).describe('要在工作区内执行的 shell 命令'),
    cwd: z.string().optional().describe('可选的工作目录；支持绝对路径，或相对于当前工作区的路径'),
    timeoutMs: z
      .number()
      .int()
      .positive()
      .max(600000)
      .optional()
      .describe('可选的超时时间，单位毫秒'),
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
    parallel: z
      .boolean()
      .optional()
      .describe(
        '显式允许该命令与其他 parallel=true 的独立短命令并发执行；不要用于写文件、危险命令、长期服务或互相依赖的命令'
      ),
    allowRepeat: z
      .boolean()
      .optional()
      .describe('仅当用户明确要求重复运行同一验证命令时传 true；默认避免重复验证。'),
  }),
  permissions: ['process:exec'],
  isConcurrencySafe: isParallelCommandExecutionSafe,
  execute: async ({ command, cwd, timeoutMs, background, maxOutputChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 先做策略分析，判断是否危险、是否可能长期运行、涉及哪些端口。
    const plan = analyzeCommandExecution(command)
    const shouldRunInBackground =
      background === true || (background !== false && plan.shouldStartInBackground)

    // 如果要后台启动，必须确认当前系统运行时允许 background commands。
    if (shouldRunInBackground && !ctx.system.canStartBackgroundCommands()) {
      throw new AppError('PERMISSION', '当前未允许模型启动长期运行的命令。')
    }

    // 危险命令或长期驻留命令需要用户确认；无 execution 时无法弹确认，直接报错。
    if (plan.shouldRequestConfirmation) {
      if (!ctx.execution) {
        throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求命令确认。')
      }

      await ctx.execution.awaitConfirmation(
        buildBackgroundCommandConfirmationMessage(
          command,
          plan,
          '当前工作区',
          shouldRunInBackground
        ),
        ctx.abortSignal
      )
    }

    // allowDangerous 参数来自策略分析，workspace 层据此决定是否放行危险命令。
    const result = await ctx.workspace.runCommand(
      command,
      { cwd, timeoutMs, background: shouldRunInBackground, maxOutputChars },
      plan.isDangerous
    )
    if (!result.backgroundProcess) {
      return result
    }

    // 后台命令补充端口、原因和是否自动转后台，便于 UI 后续展示/停止。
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

/** 工作区执行类工具出口。 */
const codingExecuteTools = {
  run_command: runCommand,
  run_verification_plan: runVerificationPlan,
}

export { codingExecuteTools }
