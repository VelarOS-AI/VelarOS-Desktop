import { IpcChannel } from '@velaros/ipc'
import { z } from 'zod'

import { ScheduledTaskDraftSchema } from './ScheduledTaskDraft'

import { EmptyArgsSchema, single } from '../../adapters/ipc/schemaPrimitives'

const taskId = z.uuid()
export const ScheduledTaskRequestSchemas = {
  [IpcChannel.ScheduledTasks_List]: EmptyArgsSchema,
  [IpcChannel.ScheduledTasks_Command]: single(
    z.discriminatedUnion('action', [
      z.strictObject({
        action: z.literal('save'),
        id: taskId.optional(),
        draft: ScheduledTaskDraftSchema,
      }),
      z.strictObject({
        action: z.enum(['enable', 'pause', 'trial', 'run', 'cancel', 'delete']),
        id: taskId,
      }),
    ])
  ),
}
