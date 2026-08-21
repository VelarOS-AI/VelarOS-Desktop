import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../../../main/tools/ToolDescription'
import { defineVelaTool } from '../../../../main/tools/ToolTypes'

const sendSystemNotification = defineVelaTool<{
  title: string
  body?: string
  urgency?: 'normal' | 'attention'
}>({
  name: 'system:notify',
  role: 'control',
  category: 'interaction',
  summary: '在用户不在 VelarOS 前台时发送一条 OS 系统通知。',
  suitable: [
    '后台执行、定时任务或提醒类任务已经完成或失败，需要用户在其他应用中看到短提醒。',
    '用户明确要求通过系统通知提醒自己。',
  ],
  forbidden: [
    '不要发送普通进度刷屏通知。',
    '不要把长总结、transcript 或敏感正文塞进通知。',
    '需要用户回答问题时使用用户动作卡，不要用通知代替交互。',
  ],
  protocol: [
    '标题保持短而具体，正文只放必要上下文。',
    '如果返回 permission-denied，跳过通知，不要反复重试。',
  ],
  usage: ['传 title，可选 body 和 urgency。'],
  examples: [
    {
      title: '定时任务已完成',
      body: '每日仓库巡检完成。',
      urgency: 'normal',
    },
  ],
  notes: ['VelarOS 在前台时通知会被抑制。'],
  schema: z.object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe(parameterDescription({ description: '系统通知标题。' })),
    body: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe(parameterDescription({ description: '系统通知正文。' })),
    urgency: z
      .enum(['normal', 'attention'])
      .optional()
      .describe(parameterDescription({ description: '提醒强度。' })),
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

const systemNotificationTools = {
  'system:notify': sendSystemNotification,
}

export { systemNotificationTools }
