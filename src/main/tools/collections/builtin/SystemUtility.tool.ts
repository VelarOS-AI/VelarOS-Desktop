import { z } from 'zod'

import { AppError } from '@velaros/core/error'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

import { buildSystemToolInstallApplicationMessage } from './SystemUtility'

/** 申请安装缺失系统工具的通用工具。 */
const suggestSystemToolInstall = defineVelaTool<{ command: string; reason: string }>({
  name: 'suggest_system_tool_install',
  role: 'inspect',
  category: 'general',
  summary: '向用户提交系统工具安装申请。',
  suitable: ['某个未安装系统命令明显是当前任务最合适的工具。'],
  forbidden: ['不要为了普通偏好或可轻松绕开的情况申请安装。'],
  protocol: ['先确认命令不可用；提交申请；用户拒绝后评估替代方案。'],
  usage: ['传缺失命令和 reason；仅预定义命令会生成安装建议。'],
  examples: [
    { command: 'rg', reason: '需要快速搜索代码' },
    { command: 'pv', reason: '需要监控长时间文件流进度' },
    { command: 'gh', reason: '需要使用 GitHub CLI 完成远端 Git 认证' },
  ],
  notes: [
    '用户同意后会执行当前系统适配的稳定安装命令，并返回安装结果。',
    '未知命令返回 suggested:false；勿猜包名或安装命令。',
  ],
  schema: z.object({
    command: z.string().min(1).max(80).describe(
      parameterDescription({
        description: '缺失但适合当前任务的命令名。',
        notes: ['例如 rg、python3、uv、gh。'],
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
    const execution = ctx.execution!

    // 先检查命令是否已经可用，避免重复打扰用户。
    const inspection = await ctx.system.inspectEnvironment([command])
    const available = inspection.commands.find((entry) => entry.available)

    if (available) return {
        suggested: false,
        available: true,
        command: available.name,
        path: available.path,
        message: `${available.name} 已经可用，无需安装建议。`,
      }

    // 根据当前是否有工作区决定安装建议范围。
    const suggestion = ctx.system.createSystemToolInstallSuggestion({
      command,
      reason,
      scope: ctx.hasWorkspaceRoot() ? 'workspace' : 'system',
    })

    if (!suggestion) return {
        suggested: false,
        available: false,
        command,
        message: `当前仅支持预定义常用命令的自动安装建议，尚未为 ${command} 定义稳定安装方案；请改用 show_user_action_cards 向用户收集替代方案。`,
      }

    // 有建议但当前平台没有自动安装命令时，引导模型改走用户动作卡。
    if (!suggestion.installCommand) return {
        suggested: false,
        available: false,
        command,
        label: suggestion.label,
        message: `当前平台暂没有 ${suggestion.label} 的自动安装命令；请改用 show_user_action_cards 向用户收集替代方案。`,
      }

    // 真正安装前必须让用户看到命令并确认。
    const decision = await execution.awaitConfirmationDecision(
      buildSystemToolInstallApplicationMessage({
        label: suggestion.label,
        command: suggestion.command,
        reason,
        installCommand: suggestion.installCommand,
      }),
      ctx.abortSignal,
      {
        approvalRisk: 'high',
        riskScope: `system-install:${suggestion.command}`,
      }
    )

    // 用户拒绝时返回结构化结果，让模型判断是否还有替代方案。
    if (!decision.approved) return {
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
})

/** 通过主进程系统通知中心向用户发送短提醒。 */
const sendSystemNotification = defineVelaTool<{
  title: string
  body?: string
  urgency?: 'normal' | 'attention'
}>({
  name: 'send_system_notification',
  role: 'control',
  category: 'system-control',
  summary: '在用户不在 VelarOS 前台时发送一条 OS 系统通知。',
  suitable: [
    '后台执行、定时任务或提醒类任务已经完成/失败，需要用户在其他应用中看到短提醒。',
    '用户明确要求通过系统通知提醒自己。',
  ],
  forbidden: [
    '不要发送普通进度刷屏通知。',
    '不要把长总结、transcript 或敏感正文塞进通知。',
    '需要用户回答问题时使用用户动作卡，不要用通知代替交互。',
  ],
  protocol: [
    '标题保持短而具体。',
    '正文只放必要上下文；服务层会再次截断。',
    '工具会自动固定 source=tool；不要在正文里伪造来源。',
    '如果返回 permission-denied，说明系统通知未授权，跳过通知，不要反复重试。',
  ],
  usage: ['传 title，可选 body 和 urgency。'],
  examples: [
    {
      title: '定时任务已完成',
      body: '每日仓库巡检完成。',
      urgency: 'normal',
    },
    {
      title: '后台执行需要处理',
      body: '构建失败，请回到 VelarOS 查看详情。',
      urgency: 'attention',
    },
  ],
  notes: [
    '如果 VelarOS 当前在前台，通知会被服务层抑制并返回 app-focused。',
    '如果返回 permission-denied，当前系统通知权限不可用，agent 应跳过通知落点。',
  ],
  schema: z.object({
    title: z.string().trim().min(1).max(120).describe(
      parameterDescription({
        description: '系统通知标题。',
        notes: ['不能为空；保持短句。'],
      })
    ),
    body: z.string().trim().max(500).optional().describe(
      parameterDescription({
        description: '系统通知正文。',
        notes: ['只写必要上下文；不要放长输出。'],
      })
    ),
    urgency: z.enum(['normal', 'attention']).optional().describe(
      parameterDescription({
        description: '提醒强度。',
        values: ['normal：普通提醒', 'attention：失败或需要用户注意'],
      })
    ),
  }),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return ctx.system.sendNotification({
      source: 'tool',
      title: input.title.trim(),
      body: input.body?.trim() || undefined,
      urgency: input.urgency ?? 'normal',
    })
  },
})

const systemUtilityTools = {
  suggest_system_tool_install: suggestSystemToolInstall,
  send_system_notification: sendSystemNotification,
}

export { systemUtilityTools }
