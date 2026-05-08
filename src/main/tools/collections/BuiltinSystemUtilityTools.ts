import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../ToolTypes'

/** 用 Electron shell 在系统默认浏览器中打开外部 URL。 */
async function openExternalUrl(url: string): Promise<void> {
  // Electron 在不同打包/测试环境下可能挂在默认导出或命名导出上。
  const electron = await import('electron')
  const shell = electron.shell ?? (electron.default as typeof electron | undefined)?.shell
  if (!shell) {
    throw new AppError('VALIDATION', '当前运行环境无法打开外部 URL。')
  }

  await shell.openExternal(url)
}

/** 构建系统工具安装申请的确认文案。 */
function buildSystemToolInstallApplicationMessage(input: {
  label: string
  command: string
  reason: string
  installCommand: string
}): string {
  // 多行文案直接交给 confirmation UI 展示，让用户能看到安装命令和用途。
  return [
    '系统工具安装申请',
    '',
    `工具：${input.label}`,
    `缺失命令：${input.command}`,
    `用途：${input.reason}`,
    '',
    '安装命令：',
    input.installCommand,
    '',
    '同意后会立即执行这条命令，并把安装结果回传给模型。',
    '拒绝后模型会尝试其他完成方式；如果没有可行替代，会说明原因并结束本次对话。',
  ].join('\n')
}

/** 申请安装缺失系统工具的通用工具。 */
const suggestSystemToolInstall: VelaTool<{ command: string; reason: string }> = {
  description:
    '向用户提交一条系统工具安装申请，并暂停等待用户同意或拒绝。' +
    '只有当某个未安装的系统命令明显是当前任务最合适的工具时使用；不要为了普通偏好或可轻松绕开的情况使用。' +
    '申请会展示安装命令和用途；用户同意后直接执行稳定安装命令，并把成功或失败结果回给模型。' +
    '用户拒绝且没有说明时，判断能否用其他方式完成；若不能，向用户说明并结束本次对话。',
  schema: z.object({
    command: z.string().min(1).max(80).describe('缺失但适合当前任务的命令名，例如 rg、python3、uv'),
    reason: z.string().min(1).max(300).describe('为什么这个工具对当前任务很合适'),
  }),
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ command, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    // 安装申请必须能暂停等待用户确认，所以需要 execution 上下文。
    if (!ctx.execution) {
      throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法提交安装申请。')
    }

    // 先检查命令是否已经可用，避免重复打扰用户。
    const inspection = await ctx.system.inspectEnvironment([command])
    const available = inspection.commands.find((entry) => entry.available)

    if (available) {
      return {
        suggested: false,
        available: true,
        command: available.name,
        path: available.path,
        message: `${available.name} 已经可用，无需安装建议。`,
      }
    }

    // 根据当前是否有工作区决定安装建议范围。
    const suggestion = ctx.system.createSystemToolInstallSuggestion({
      command,
      reason,
      scope: ctx.hasWorkspaceRoot() ? 'workspace' : 'system',
    })

    if (!suggestion) {
      return {
        suggested: false,
        available: false,
        command,
        message: `当前还没有 ${command} 的自动安装建议定义；请改用 ask_user 和用户确认替代方案。`,
      }
    }

    // 有建议但当前平台没有自动安装命令时，引导模型改走询问用户。
    if (!suggestion.installCommand) {
      return {
        suggested: false,
        available: false,
        command,
        label: suggestion.label,
        message: `当前平台暂没有 ${suggestion.label} 的自动安装命令；请改用 ask_user 和用户确认替代方案。`,
      }
    }

    // 真正安装前必须让用户看到命令并确认。
    const decision = await ctx.execution.awaitConfirmationDecision(
      buildSystemToolInstallApplicationMessage({
        label: suggestion.label,
        command: suggestion.command,
        reason,
        installCommand: suggestion.installCommand,
      }),
      ctx.abortSignal
    )

    // 用户拒绝时返回结构化结果，让模型判断是否还有替代方案。
    if (!decision.approved) {
      return {
        suggested: true,
        available: false,
        approved: false,
        command,
        label: suggestion.label,
        installCommand: suggestion.installCommand,
        reason,
        rejectionMessage: decision.message,
        message: decision.message?.trim()
          ? `用户拒绝安装该系统工具，并说明：${decision.message.trim()}`
          : '用户拒绝安装该系统工具。请判断是否可以用其他方式完成当前任务；如果不能，请向用户说明原因并结束本次对话。',
      }
    }

    // 用户同意后执行安装，并把安装命令结果一并返回。
    try {
      const installResult = await ctx.system.installSystemTool({
        suggestionId: suggestion.id,
      })

      return {
        suggested: true,
        available: false,
        approved: true,
        command,
        label: suggestion.label,
        installCommand: suggestion.installCommand,
        reason,
        installed: installResult.installed,
        path: installResult.path,
        message: installResult.message,
        commandResult: installResult.commandResult,
      }
    } catch (error) {
      // 安装失败也返回普通工具结果，避免模型循环重试同一个安装。
      const appError = AppError.from(error)
      return {
        suggested: true,
        available: false,
        approved: true,
        command,
        label: suggestion.label,
        installCommand: suggestion.installCommand,
        reason,
        installed: false,
        path: null,
        error: appError.message,
        message: `${suggestion.label} 安装失败：${appError.message}`,
      }
    }
  },
}

/** 在系统默认浏览器中打开 URL。 */
const openUrl: VelaTool<{ url: string }> = {
  description: '在系统默认浏览器中打开 URL。除非用户明确表示用外部浏览器打开，否则禁止使用该方法。',
  schema: z.object({
    url: z.string().url().describe('仅当用户明确表示用外部浏览器打开时，传入要打开的 URL。'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => false,
  execute: async ({ url }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // openExternal 是系统副作用，工具本身不读取页面内容。
    await openExternalUrl(url)
    return { opened: url }
  },
}

export { openUrl, suggestSystemToolInstall }
