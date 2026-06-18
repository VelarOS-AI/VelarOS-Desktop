import { randomUUID } from 'node:crypto'

import { z } from 'zod'

import type { ScheduledTaskProposal } from '@velaros/core/types'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

/**
 * 在对话中提议创建一条定时任务。
 *
 * 工具不直接落库：它产出一个 {@link ScheduledTaskProposal}，由前端渲染成**我方稳定表单卡片**
 * （非任意 HTML）。用户在卡片里复核/修改名称、提示词、调度，确认后才通过 scheduler IPC 真正创建。
 * 模型只负责预填，最终决定权与控件形态都在我方。
 *
 * 结果字段 `scheduledTaskProposal` 会被 runtime 的 notice 提取层转成独立 notice 事件，
 * 落成 `scheduled-task-proposal` 内容块（与 user-action-card / workspace-switch 同机制）。
 */
const proposeScheduledTask = defineVelaTool<{
  name: string
  prompt: string
  scheduleText?: string
  rrule?: string
  timezone?: string
  workspaceRoot?: string
}>({
  name: 'propose_scheduled_task',
  role: 'control',
  category: 'general',
  summary: '在对话中提议创建一条定时任务（弹出可编辑确认卡，用户确认后才创建）。',
  suitable: [
    '用户希望「每天/每周/每隔一段时间」自动跑一段提示词，或表达了周期性自动化意图。',
    '需要把一次性请求沉淀为可复用的定时巡检/汇报/提醒。',
  ],
  forbidden: [
    '不要用它直接创建任务——它只弹确认卡，真正创建由用户在卡片里确认。',
    '不要为只跑一次的临时请求提议定时任务。',
  ],
  protocol: [
    '优先用 scheduleText 传自然语言时间（如「每个工作日早 9 点」），卡片会自动生成 RRULE 并展示人类可读描述。',
    '若你已确切知道 RRULE，可直接传 rrule（不含 RRULE: 前缀）。rrule 与 scheduleText 同时给出时以 rrule 优先。',
    'prompt 写清任务触发时希望 agent 完成什么；name 给一个简短可识别的名称。',
  ],
  usage: ['传 name、prompt，以及 scheduleText 或 rrule 之一；可选 timezone、workspaceRoot。'],
  examples: [
    {
      name: '每日仓库巡检',
      prompt: '检查仓库 CI 状态并汇总失败原因',
      scheduleText: '每个工作日早上 9 点',
    },
    {
      name: '每小时备份提醒',
      prompt: '提醒我提交并推送当前进度',
      rrule: 'FREQ=HOURLY;INTERVAL=1',
    },
  ],
  notes: ['用户可在卡片里修改任何字段；只有点击确认才会创建任务。'],
  schema: z.object({
    name: z
      .string()
      .min(1)
      .max(120)
      .describe(parameterDescription({ description: '定时任务的简短可识别名称。' })),
    prompt: z
      .string()
      .min(1)
      .describe(
        parameterDescription({
          description: '任务触发时作为用户消息发起 agent 执行的提示词。',
        })
      ),
    scheduleText: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe(
        parameterDescription({
          description: '自然语言时间/周期描述。',
          notes: ['例如「每个工作日早 9 点」「每隔 2 小时」。卡片会据此生成 RRULE。'],
        })
      ),
    rrule: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe(
        parameterDescription({
          description: 'RFC 5545 RRULE body（不含 RRULE: 前缀）。',
          usage: ['确切知道规则时直接给出；与 scheduleText 同时给出时优先用 rrule。'],
        })
      ),
    timezone: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe(
        parameterDescription({
          description: '解释 RRULE 的 IANA 时区，如 Asia/Shanghai。',
          notes: ['省略时卡片使用宿主时区。'],
        })
      ),
    workspaceRoot: z
      .string()
      .min(1)
      .optional()
      .describe(
        parameterDescription({
          description: '关联的工作区根目录绝对路径（可选）。',
        })
      ),
  }),
  permissions: [],
  // 非阻塞：弹卡后模型可继续推进，真正创建由用户在卡片里完成。
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const proposal: ScheduledTaskProposal = {
      id: randomUUID(),
      name: input.name.trim(),
      prompt: input.prompt.trim(),
      scheduleText: input.scheduleText?.trim() || null,
      rrule: input.rrule?.trim() || null,
      timezone: input.timezone?.trim() || null,
      workspaceRoot: input.workspaceRoot?.trim() || null,
      createdAt: Date.now(),
    }
    return {
      proposed: true,
      // notice 提取层据此字段名生成 scheduled-task-proposal 通知；用户确认后由卡片创建任务。
      scheduledTaskProposal: proposal,
      message:
        '已在对话中展示定时任务确认卡。用户可复核/修改名称、提示词与调度，确认后才会创建任务。',
    }
  },
})

const scheduledTaskTools = {
  propose_scheduled_task: proposeScheduledTask,
}

export { scheduledTaskTools }
