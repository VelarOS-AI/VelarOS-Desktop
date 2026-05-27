import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { isString } from '@velaros/core/typeGuards'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
  isParallelCommandExecutionSafe,
} from '@velaros/core/utils/CommandExecutionPolicy'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import { codingToolHelper } from './Tool'
import type { VelaTool, WorkspaceToolContext } from './Types'

/** 执行项目验证计划。 */
const runVerificationPlan: VelaTool<{
  cwd?: string
  changedPaths?: string[]
  goal?: 'quick' | 'standard' | 'thorough'
  maxCommands?: number
  stopOnFailure?: boolean
  allowRepeat?: boolean
}> = {
  description: toolDescription({
    categoryId: 'workspace-execute',
    description:
      '基于项目脚本和改动路径执行一套面向项目的验证计划。' +
      '当你希望 Agent 真正执行推荐检查，而不只是给建议时使用它。' +
      '验证通常应放在完成实现并检查 diff 后的最终收尾阶段，不要在每次小改后反复运行。' +
      '不传 maxCommands 时会执行全部推荐命令（最多 10 条），耗时较长；快速验证建议传 maxCommands: 3。',
  }),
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
  capabilities: {
    effectKind: 'execute',
    readScopes: ['workspace'],
    filesystem: { read: 'workspace', write: 'none' },
    workspace: {
      requiresActiveProject: true,
      requiresWorkspaceSwitchForExternalCwd: true,
      mutation: 'none',
      arbitraryRead: true,
    },
    process: { execution: 'input-dependent' },
    concurrency: 'unsafe',
    phaseHints: ['Verify'],
    reason: 'workspace verification command execution',
  },
  isConcurrencySafe: () => false,
  execute: async ({ cwd, changedPaths, goal, maxCommands, stopOnFailure }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    if (await shouldPrepareExternalProjectMutation(ctx, cwd)) {
      const authorization = await prepareWorkspaceMutation(ctx, {
        cwd,
        operation: '执行项目验证计划',
      })
      if (authorization) {
        return buildWorkspaceMutationSkippedResult(authorization)
      }
    }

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
  description: toolDescription({
    categoryId: 'workspace-execute',
    description:
      '在工作区或任意目录运行 shell 命令，统一替代原来的工作区命令和系统命令。\n' +
      '【发现文件/目录】在已挂载仓库内优先使用路径列出与 query/glob 过滤；不要随意用 Shell 的 find 代替路径发现，除非内置过滤不够用或用户明确要求命令行遍历。\n' +
      'cwd 不传时默认使用当前活跃工作区根目录；cwd 指向其它项目时会先进入/切换到该工作区并请求授权，cwd 不是跨工作区访问豁免。\n' +
      '用它当：构建、测试、类型检查、lint、git 操作（git status/log/show）、包管理、启动 dev server、系统命令——一切 shell 能做的事。\n' +
      '验证命令只在收尾阶段运行一次，不在每次小改后反复运行。\n' +
      '默认每路 stdout/stderr 保留最多 20000 字符；输出较多时显式传 maxOutputChars（最大 50000）。\n' +
      '返回 truncated=true 时必须补读：以更大的 maxOutputChars 重跑，或通过读文件能力读取 logPath。\n' +
      '命令成功退出即确认执行完成，无需再次运行同一命令验证结果。',
  }),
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
  capabilities: {
    effectKind: 'execute',
    readScopes: ['workspace', 'system'],
    filesystem: { read: 'workspace', write: 'workspace' },
    workspace: {
      requiresActiveProject: true,
      requiresWorkspaceSwitchForExternalCwd: true,
      mutation: 'command-dependent',
      arbitraryRead: true,
    },
    process: { execution: 'input-dependent' },
    concurrency: 'input-dependent',
    phaseHints: ['Verify'],
    reason: 'workspace shell command execution',
  },
  isConcurrencySafe: isParallelCommandExecutionSafe,
  execute: async ({ command, cwd, timeoutMs, background, maxOutputChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 先做策略分析，判断是否危险、是否可能长期运行、涉及哪些端口。
    const plan = analyzeCommandExecution(command)
    const shouldRunInBackground =
      background || ((background ?? true) && plan.shouldStartInBackground)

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
        ctx.abortSignal,
        { approvalRisk: plan.isDangerous ? 'high' : 'low' }
      )
    }

    if (await shouldPrepareCommandWorkspaceMutation(ctx, command, cwd)) {
      const authorization = await prepareWorkspaceMutation(ctx, {
        cwd,
        operation: `运行可能修改文件的命令：${command}`,
      })
      if (authorization) {
        return buildWorkspaceMutationSkippedResult(authorization)
      }
    }

    const run = () =>
      ctx.workspace.runCommand(
        command,
        { timeoutMs, background: shouldRunInBackground, maxOutputChars },
        plan.isDangerous
      )
    // allowDangerous 参数来自策略分析，workspace 层据此决定是否放行危险命令。
    const result = cwd ? await runWithDirectory(ctx, cwd, run) : await run()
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
        autoStarted: plan.shouldStartInBackground && !background,
      },
    }
  },
}

async function shouldPrepareCommandWorkspaceMutation(
  ctx: WorkspaceToolContext,
  command: string,
  cwd?: string
): Promise<boolean> {
  if (!cwd?.trim() || isLikelyReadOnlyCommand(command)) {
    return false
  }

  return shouldPrepareExternalProjectMutation(ctx, cwd)
}

async function shouldPrepareExternalProjectMutation(
  ctx: Parameters<typeof prepareWorkspaceMutation>[0],
  cwd?: string
): Promise<boolean> {
  if (!cwd?.trim()) {
    return false
  }

  const targetPath = resolveCommandCwd(ctx, cwd)
  const currentRoot = resolve(ctx.workspace.getRootPath())
  if (isSameOrChild(currentRoot, targetPath)) {
    return false
  }

  return (
    isKnownUserWorkspacePath(ctx, targetPath) || (await isLikelyProjectDirectory(ctx, targetPath))
  )
}

function resolveCommandCwd(ctx: WorkspaceToolContext, cwd: string): string {
  return isAbsolute(cwd) ? resolve(cwd) : resolve(ctx.workspace.getRootPath(), cwd)
}

function isKnownUserWorkspacePath(ctx: WorkspaceToolContext, targetPath: string): boolean {
  return ctx.system
    .listWorkspaceRoots()
    .some(
      (entry) =>
        entry.source === 'user' && isString(entry.path) && isSameOrChild(entry.path, targetPath)
    )
}

async function isLikelyProjectDirectory(
  ctx: Parameters<typeof prepareWorkspaceMutation>[0],
  path: string
): Promise<boolean> {
  if (!ctx.system.discoverProjects) {
    return false
  }

  let currentPath = resolve(path)
  const rootPaths: string[] = []
  for (let depth = 0; depth < 6; depth += 1) {
    rootPaths.push(currentPath)

    const parentPath = dirname(currentPath)
    if (parentPath === currentPath) {
      break
    }
    currentPath = parentPath
  }

  const projects = await ctx.system.discoverProjects({
    rootPaths,
    maxDepth: 0,
    limit: 1,
    refresh: true,
  })
  return !projects.isEmpty
}

function isSameOrChild(rootPath: string, targetPath: string): boolean {
  const relativePath = relative(resolve(rootPath), resolve(targetPath))
  return (
    relativePath.isEmpty ||
    (relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
  )
}

function isLikelyReadOnlyCommand(command: string): boolean {
  const normalized = command.trim()
  if (
    !normalized ||
    /(?:^|[\s;&|])(?:rm|mv|cp|touch|mkdir|rmdir|chmod|chown|truncate)\b/.test(normalized)
  ) {
    return false
  }
  if (/(?:^|[\s;&|])(?:sed|perl)\b[^;&|]*\s-i(?:\s|$)/.test(normalized)) {
    return false
  }
  if (/[<>]/.test(normalized)) {
    return false
  }

  const segments = normalized.split(/\s*(?:\|\||&&|;|\|)\s*/).map((segment) => segment.trim())
  return segments.every(isLikelyReadOnlyCommandSegment)
}

function isLikelyReadOnlyCommandSegment(segment: string): boolean {
  const tokens = segment.split(/\s+/).filter(Boolean)
  if (tokens.isEmpty) {
    return false
  }

  const commandName = tokens[0]
  if (commandName === 'find' && tokens.some((token) => token === '-delete' || token === '-exec')) {
    return false
  }

  if (commandName === 'git') {
    return GitReadOnlySubcommands.has(tokens[1] ?? '')
  }

  if (commandName === 'command' && tokens[1] === '-v') {
    return true
  }

  return ReadOnlyShellCommands.has(commandName)
}

const ReadOnlyShellCommands = new Set([
  'cat',
  'du',
  'file',
  'find',
  'grep',
  'head',
  'ls',
  'pwd',
  'rg',
  'stat',
  'tail',
  'tree',
  'true',
  'wc',
  'which',
])

const GitReadOnlySubcommands = new Set([
  'diff',
  'grep',
  'log',
  'ls-files',
  'rev-parse',
  'show',
  'status',
])

/** 工作区执行类工具出口。 */
const codingExecuteTools = {
  velaros_workspace_run_command: runCommand,
  run_verification_plan: runVerificationPlan,
}

export { codingExecuteTools }
