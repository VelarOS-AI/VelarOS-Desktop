import { IpcChannel, type ScheduledTaskDraft } from '@velaros/ipc'
import { z } from 'zod'

import { EmptyArgsSchema, single } from '../../adapters/ipc/schemaPrimitives'

const taskId = z.uuid()
const draft = z.strictObject({
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(24000),
  workflow: z.enum(['compose', 'review']),
  enabled: z.boolean(),
  schedule: z.strictObject({
    start: z.iso.datetime({ local: true, precision: -1 }).refine((start) => start.length === 16),
    frequency: z.enum(['once', 'daily', 'weekly']),
  }),
})

export const ScheduledTaskRequestSchemas = {
  [IpcChannel.ScheduledTasks_List]: EmptyArgsSchema,
  [IpcChannel.ScheduledTasks_Command]: single(
    z.discriminatedUnion('action', [
      z.strictObject({ action: z.literal('save'), id: taskId.optional(), draft }),
      z.strictObject({
        action: z.enum(['enable', 'pause', 'run', 'cancel', 'delete']),
        id: taskId,
      }),
    ])
  ),
}

/** 计算严格晚于基准的下一次触发时刻。每日和每周沿用最初的墙钟时间。 */
export function nextScheduledOccurrence(
  { start, frequency }: ScheduledTaskDraft['schedule'],
  after: number
): Nullable<number> {
  const first = new Date(start)
  if (!Number.isFinite(first.getTime())) return null
  if (first.getTime() > after) return first.getTime()
  if (frequency === 'once') return null

  const dateKey = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  const step = frequency === 'daily' ? 1 : 7
  const days = (dateKey(new Date(after)) - dateKey(first)) / 86400000
  const offset = Math.max(0, Math.floor(days / step) * step)
  // 从原日期和墙钟时间推算，避免一次夏令时跳时改变后续时间。
  const wall = start.slice(11).split(':').map(Number)
  const occurrence = (days: number) =>
    new Date(
      first.getFullYear(),
      first.getMonth(),
      first.getDate() + days,
      wall[0],
      wall[1]
    ).getTime()
  const current = occurrence(offset)
  return current > after ? current : occurrence(offset + step)
}
