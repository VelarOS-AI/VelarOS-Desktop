import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import {
  OptionalStringSchema,
  RequiredStringSchema,
  SessionRequestSchema,
  EmptyArgsSchema,
  single,
} from '../../../../main/platform/adapters/ipc/schemaPrimitives'

export const FlaggedIpcRequestArgSchemas = {
  [IpcChannel.Chat_FlaggedTaskList]: single(SessionRequestSchema),
  [IpcChannel.Chat_FlaggedTaskListAll]: EmptyArgsSchema,
  [IpcChannel.Chat_FlaggedTaskListByRoot]: single(
    z.looseObject({ workspaceRoot: OptionalStringSchema })
  ),
  [IpcChannel.Chat_FlaggedTaskDetail]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskAccept]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskAcceptMany]: single(
    z.looseObject({ taskIds: z.array(RequiredStringSchema).max(200) })
  ),
  [IpcChannel.Chat_FlaggedTaskDismiss]: single(z.looseObject({ taskId: RequiredStringSchema })),
  [IpcChannel.Chat_FlaggedTaskRestore]: single(z.looseObject({ taskId: RequiredStringSchema })),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
