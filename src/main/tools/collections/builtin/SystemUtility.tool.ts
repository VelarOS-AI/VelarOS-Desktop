import { z } from 'zod'

import { AppError } from '@shared/error'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'
import { buildSystemToolInstallApplicationMessage } from './SystemUtility'

/** 申请安装缺失系统工具的通用工具。 */
const suggestSystemToolInstall: VelaTool<{ command: string; reason: string }> = {
  description: toolDescription({
    categoryId: 'general',
    description: '向用户提交系统工具安装申请。',
    suitable: ['某个未安装系统命令明显是当前任务最合适的工具。'],
    forbidden: ['不要为了普通偏好或可轻松绕开的情况申请安装。'],
    protocol: ['先确认命令不可用；提交申请；用户拒绝后评估替代方案。'],
    usage: ['传缺失命令名和具体用途 reason。'],
    examples: ['申请安装 ripgrep：suggest_system_tool_install({ command: "rg", reason: "需要快速搜索代码" })。'],
    notes: ['用户同意后会执行稳定安装命令，并返回安装结果。'],
  }),
  schema: z.object({
    command: z.string().min(1).max(80).describe(
      parameterDescription({
        description: '缺失但适合当前任务的命令名。',
        notes: ['例如 rg、python3、uv。'],
      })
    ),
    reason: z.string().min(1).max(300).describe(
      parameterDescription({
        description: '为什么这个工具对当前任务很合适。',
      })
    ),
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
        message: `当前还没有 ${command} 的自动安装建议定义；请改用 show_user_action_cards 向用户收集替代方案。`,
      }
    }

    // 有建议但当前平台没有自动安装命令时，引导模型改走用户动作卡。
    if (!suggestion.installCommand) {
      return {
        suggested: false,
        available: false,
        command,
        label: suggestion.label,
        message: `当前平台暂没有 ${suggestion.label} 的自动安装命令；请改用 show_user_action_cards 向用户收集替代方案。`,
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
      ctx.abortSignal,
      { approvalRisk: 'high' }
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
const systemUtilityTools = {
  suggest_system_tool_install: suggestSystemToolInstall,
}

export { systemUtilityTools }
