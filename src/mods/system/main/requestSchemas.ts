import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import {
  RequiredStringSchema,
  SessionRequestSchema,
  EmptyArgsSchema,
  optionalSingle,
  single,
  withSession,
} from '../../../main/platform/adapters/ipc/schemaPrimitives'

export const SystemPathActionRequestSchema = withSession({
  path: RequiredStringSchema,
})

export const SystemToolInstallRequestSchema = z.looseObject({
  suggestionId: RequiredStringSchema,
})

export const SystemBackgroundTaskTerminateRequestSchema = withSession({
  taskId: RequiredStringSchema,
  sessionId: z.string().optional(),
  force: z.boolean().optional(),
})

export const SystemSessionBackgroundTasksTerminateRequestSchema = SessionRequestSchema.optional()

export const SystemIpcRequestArgSchemas = {
  [IpcChannel.System_InstallTool]: single(SystemToolInstallRequestSchema),
  [IpcChannel.System_OpenPath]: single(SystemPathActionRequestSchema),
  [IpcChannel.System_RefreshShellEnvironment]: EmptyArgsSchema,
  [IpcChannel.System_RevealPath]: single(SystemPathActionRequestSchema),
  [IpcChannel.System_TerminateBackgroundTask]: single(SystemBackgroundTaskTerminateRequestSchema),
  [IpcChannel.System_TerminateSessionBackgroundTasks]: optionalSingle(
    SystemSessionBackgroundTasksTerminateRequestSchema
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
