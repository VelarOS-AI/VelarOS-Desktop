import { IpcChannel } from '@velaros/ipc'
import { z } from 'zod'

import { TaskNameLimit, TaskPromptLimit } from '@shared/ScheduledTaskSchedule'

import { EmptyArgsSchema, single } from '../../adapters/ipc/schemaPrimitives'

const taskId = z.uuid()
const draft = z.strictObject({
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

export const ScheduledTaskRequestSchemas = {
  [IpcChannel.ScheduledTasks_List]: EmptyArgsSchema,
  [IpcChannel.ScheduledTasks_Command]: single(
    z.discriminatedUnion('action', [
      z.strictObject({ action: z.literal('save'), id: taskId.optional(), draft }),
      z.strictObject({
        action: z.enum(['enable', 'pause', 'trial', 'run', 'cancel', 'delete']),
        id: taskId,
      }),
    ])
  ),
}
