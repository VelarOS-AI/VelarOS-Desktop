import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import { RequiredStringSchema, optionalSingle, single } from '../../adapters/ipc/schemaPrimitives'

/** 控制台操作针对一条任务；没给会话时按发送窗口的会话算。 */
const ConsoleTaskShape = {
  taskId: RequiredStringSchema,
  sessionId: z.string().optional(),
}

/** 后台任务页、侧栏与命令台的请求形状；没给会话时按发送窗口的会话算。 */
export const BackgroundTasksIpcRequestArgSchemas = {
  [IpcChannel.System_ListBackgroundTasks]: optionalSingle(
    z.looseObject({
      sessionId: z.string().optional(),
      sessionIds: z.array(RequiredStringSchema).optional(),
      taskId: z.string().optional(),
      filter: z.string().optional(),
      limit: z.number().int().positive().optional(),
      onlyRunning: z.boolean().optional(),
    })
  ),
  [IpcChannel.System_TerminateBackgroundTask]: single(
    z.looseObject({
      taskId: RequiredStringSchema,
      sessionId: z.string().optional(),
      force: z.boolean().optional(),
    })
  ),
  [IpcChannel.System_TerminateSessionBackgroundTasks]: optionalSingle(
    z.looseObject({ sessionId: z.string().optional(), force: z.boolean().optional() })
  ),
  [IpcChannel.System_StartConsoleCommand]: single(
    z.looseObject({ sessionId: z.string().optional(), command: RequiredStringSchema })
  ),
  [IpcChannel.System_ReadConsoleOutput]: single(
    z.looseObject({ ...ConsoleTaskShape, cursor: z.number().int().nonnegative().optional() })
  ),
  [IpcChannel.System_WriteConsoleInput]: single(
    z.looseObject({ ...ConsoleTaskShape, text: z.string(), submit: z.boolean().optional() })
  ),
  [IpcChannel.System_InterruptConsole]: single(z.looseObject(ConsoleTaskShape)),
  [IpcChannel.System_ResizeConsole]: single(
    z.looseObject({
      ...ConsoleTaskShape,
      cols: z.number().int().positive(),
      rows: z.number().int().positive(),
    })
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
