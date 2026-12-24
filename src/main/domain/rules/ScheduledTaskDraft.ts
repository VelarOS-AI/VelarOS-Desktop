/** 桌面表单与项目草稿共用计划、名称和任务内容的校验。 */
import { z } from 'zod'
import { TaskNameLimit, TaskPromptLimit } from '@shared/ScheduledTaskSchedule'

export const ScheduledTaskDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(TaskNameLimit),
  prompt: z.string().trim().min(1).max(TaskPromptLimit),
  locale: z.enum(['zh-CN', 'en-US']).optional(),
  schedule: z
    .strictObject({
      start: z.iso.datetime({ local: true, precision: -1 }).refine((start) => start.length === 16),
      frequency: z.enum(['once', 'daily', 'weekly']),
      weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    })
    .refine(
      ({ frequency, weekdays }) =>
        !weekdays || (frequency === 'weekly' && new Set(weekdays).size === weekdays.length)
    ),
})
