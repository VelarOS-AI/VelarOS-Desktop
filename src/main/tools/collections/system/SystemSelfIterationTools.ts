import { z } from 'zod'
import { AppError } from '@shared/error'
import type { ToolContext, ToolSelfIterationApi, VelaTool } from '../../ToolTypes'

function requireSelfIteration(ctx: ToolContext): ToolSelfIterationApi {
  if (!ctx.selfIteration) {
    throw new AppError('VALIDATION', '当前运行时没有可用的分身调度能力。')
  }

  return ctx.selfIteration
}

const diagnoseSelfIterationTarget: VelaTool<Record<string, never>> = {
  description:
    '查看开发工作台分身运行目标的状态与健康诊断。只读，不会启动分身。' +
    '适合先判断是否已经有可用分身，再决定是否按需启动。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => requireSelfIteration(ctx).diagnoseTarget(),
}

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
  isConcurrencySafe: () => false,
  execute: async ({ command, runId, objective, useWorktree }, ctx) =>
    requireSelfIteration(ctx).startTarget({
      command,
      runId,
      objective,
      useWorktree: useWorktree ?? true,
    }),
}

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
  isConcurrencySafe: () => false,
  execute: async ({ pageId, includeScreenshot, includeDom, includeConsole }, ctx) =>
    requireSelfIteration(ctx).inspectTarget({
      pageId,
      includeScreenshot: includeScreenshot ?? true,
      includeDom: includeDom ?? true,
      includeConsole: includeConsole ?? true,
    }),
}

const chatWithSelfIterationTarget: VelaTool<{
  message: string
  pageId?: string
  waitForCompletion?: boolean
  timeoutMs?: number
}> = {
  description:
    '向已启动的分身聊天运行时发送验证或复现问题，并返回分身回复与运行摘要。' +
    '用于让分身在隔离分支中执行验证、说明结果，再把结果交还给主模型决策下一步。',
  schema: z.object({
    message: z.string().min(1).describe('要发给分身的验证、复现或检查指令。'),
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
  isConcurrencySafe: () => false,
  execute: async ({ message, pageId, waitForCompletion, timeoutMs }, ctx) =>
    requireSelfIteration(ctx).chatWithTarget({
      message,
      pageId,
      waitForCompletion: waitForCompletion ?? true,
      timeoutMs,
    }),
}

const stopSelfIterationTarget: VelaTool<{
  force?: boolean
}> = {
  description: '停止当前开发工作台分身运行目标。仅在验证结束、分身卡死或用户要求停止时调用。',
  schema: z.object({
    force: z.boolean().optional().describe('是否强制停止；默认 false。'),
  }),
  permissions: ['process:exec'],
  isConcurrencySafe: () => false,
  execute: async ({ force }, ctx) => requireSelfIteration(ctx).stopTarget({ force }),
}

const systemSelfIterationTools = {
  diagnose_self_iteration_target: diagnoseSelfIterationTarget,
  start_self_iteration_target: startSelfIterationTarget,
  inspect_self_iteration_target: inspectSelfIterationTarget,
  chat_with_self_iteration_target: chatWithSelfIterationTarget,
  stop_self_iteration_target: stopSelfIterationTarget,
}

export { systemSelfIterationTools }
