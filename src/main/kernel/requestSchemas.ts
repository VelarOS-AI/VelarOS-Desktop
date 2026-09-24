import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../platform/adapters/ipc/types'
import { z } from 'zod'
import { RequiredStringSchema, single } from '../platform/adapters/ipc/schemaPrimitives'

export const ResourcesIpcRequestArgSchemas = {
  [IpcChannel.System_DownloadOfficialMod]: single(
    z.object({ id: z.string().trim().min(1).max(160) })
  ),
  [IpcChannel.System_RevokeModPermission]: single(
    z.object({
      modId: RequiredStringSchema,
      permission: RequiredStringSchema,
    })
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
