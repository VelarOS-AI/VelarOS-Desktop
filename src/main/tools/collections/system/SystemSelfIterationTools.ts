import { z } from 'zod'
import { AppError } from '@shared/error'
import type { ToolContext, ToolSelfIterationApi, VelaTool } from '../../ToolTypes'

// 所有 self-iteration 工具都依赖可选的分身调度 API，统一在这里做存在性检查。
function requireSelfIteration(ctx: ToolContext): ToolSelfIterationApi {
  if (!ctx.selfIteration) {
    // 运行时没有注入能力时直接报错，避免每个工具里重复判空。
    throw new AppError('VALIDATION', '当前运行时没有可用的分身调度能力。')
  }

  return ctx.selfIteration
}

function isSelfIterationWorkbench(ctx: ToolContext): boolean {
  return ctx.developerContext === 'self-iteration-workbench'
}

function requireSelfIterationExecution(ctx: ToolContext): NonNullable<ToolContext['execution']> {
  if (!ctx.execution) {
    throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求开发确认。')
  }

  return ctx.execution
}

function formatTargetChatConfirmationMessage(input: { message: string; purpose?: string }): string {
  return [
    '自我迭代开发确认',
    '类型：主机与分身对话验证',
    `目的：${input.purpose?.trim() || '验证分身运行目标中的改动是否生效。'}`,
    '批准后，主机才会把下面的验证指令发送给隔离分身；该批准不会被全局自动批准设置代替。',
    '',
    '分身验证指令：',
    input.message,
  ].join('\n')
}

// 只读诊断分身运行目标，确认它是否可用、健康、已启动。
const diagnoseSelfIterationTarget: VelaTool<Record<string, never>> = {
  description:
    '查看开发工作台分身运行目标的状态与健康诊断。只读，不会启动分身。' +
    '适合先判断是否已经有可用分身，再决定是否按需启动。',
  schema: z.object({}),
  permissions: [],
  isAvailable: isSelfIterationWorkbench,
  isConcurrencySafe: () => true,
  // 诊断不启动进程，只把当前目标状态返回。
  execute: async (_input, ctx) => requireSelfIteration(ctx).diagnoseTarget(),
}

// 启动分身运行目标，通常用于隔离验证、复现或自测。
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
  isAvailable: isSelfIterationWorkbench,
  isConcurrencySafe: () => false,
  execute: async ({ command, runId, objective, useWorktree }, ctx) =>
    // 默认使用隔离 worktree，避免分身验证影响主工作区。
    requireSelfIteration(ctx).startTarget({
      command,
      runId,
      objective,
      useWorktree: useWorktree ?? true,
    }),
}

// 检查已启动分身页面，按需返回截图、DOM 摘要和控制台信息。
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
  isAvailable: isSelfIterationWorkbench,
  isConcurrencySafe: () => false,
  execute: async ({ pageId, includeScreenshot, includeDom, includeConsole }, ctx) =>
    // 三类证据默认都打开；调用方可以关掉某些字段来减少返回体。
    requireSelfIteration(ctx).inspectTarget({
      pageId,
      includeScreenshot: includeScreenshot ?? true,
      includeDom: includeDom ?? true,
      includeConsole: includeConsole ?? true,
    }),
}

// 向分身发送验证/复现指令，让分身在隔离目标里执行并回传结果。
const chatWithSelfIterationTarget: VelaTool<{
  message: string
  purpose?: string
  pageId?: string
  waitForCompletion?: boolean
  timeoutMs?: number
}> = {
  description:
    '向已启动的分身聊天运行时发送验证或复现问题，并返回分身回复与运行摘要。' +
    '用于让分身在隔离分支中执行验证、说明结果，再把结果交还给主模型决策下一步。' +
    '调用前会弹出自我迭代专属确认卡片，必须由开发者人工批准，不能被全局自动批准设置代替。',
  schema: z.object({
    message: z.string().min(1).describe('要发给分身的验证、复现或检查指令。'),
    purpose: z.string().optional().describe('本次主机-分身对话验证的简短目的。'),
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
  isAvailable: isSelfIterationWorkbench,
  isConcurrencySafe: () => false,
  execute: async ({ message, purpose, pageId, waitForCompletion, timeoutMs }, ctx) => {
    const decision = await requireSelfIterationExecution(ctx).awaitConfirmationDecision(
      formatTargetChatConfirmationMessage({ message, purpose }),
      ctx.abortSignal,
      { requireManualApproval: true }
    )
    if (!decision.approved) {
      return {
        approved: false,
        skipped: true,
        sent: false,
        message:
          decision.message?.trim() ||
          '开发者未批准本次主机与分身对话验证，已跳过发送。',
      }
    }

    // 默认等待本轮完成，便于主模型拿到确定的验证结论再继续。
    return requireSelfIteration(ctx).chatWithTarget({
      message,
      pageId,
      waitForCompletion: waitForCompletion ?? true,
      timeoutMs,
    })
  },
}

// 停止分身运行目标，通常在验证完成或目标卡住时调用。
const stopSelfIterationTarget: VelaTool<{
  force?: boolean
}> = {
  description: '停止当前开发工作台分身运行目标。仅在验证结束、分身卡死或用户要求停止时调用。',
  schema: z.object({
    force: z.boolean().optional().describe('是否强制停止；默认 false。'),
  }),
  permissions: ['process:exec'],
  isAvailable: isSelfIterationWorkbench,
  isConcurrencySafe: () => false,
  // force=true 时由底层运行时执行更强硬的停止策略。
  execute: async ({ force }, ctx) => requireSelfIteration(ctx).stopTarget({ force }),
}

// self-iteration 工具注册表。
const systemSelfIterationTools = {
  diagnose_self_iteration_target: diagnoseSelfIterationTarget,
  start_self_iteration_target: startSelfIterationTarget,
  inspect_self_iteration_target: inspectSelfIterationTarget,
  chat_with_self_iteration_target: chatWithSelfIterationTarget,
  stop_self_iteration_target: stopSelfIterationTarget,
}

export { systemSelfIterationTools }
