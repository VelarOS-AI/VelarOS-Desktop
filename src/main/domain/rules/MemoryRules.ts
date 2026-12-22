import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { single } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'

/** 空人员 ID 访问本机用户记忆；删除必须携带原提供方来源。 */
export const MemoryIpcRequestArgSchemas = {
  [IpcChannel.Memory_VerifyApiKey]: single(z.string().trim().min(1).max(2048)),
  [IpcChannel.Memory_ListEntries]: single(
    z.strictObject({
      personId: z.uuid().nullable(),
      page: z.number().int().positive().optional(),
      pageSize: z.number().int().min(1).max(100).optional(),
    })
  ),
  [IpcChannel.Memory_RemoveEntry]: single(
    z
      .strictObject({
        personId: z.uuid().nullable(),
        source: z.string().min(1).max(256),
        id: z.string().min(1).max(200),
        revision: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      })
      .refine(({ source, revision }) => !source.startsWith('local:') || !!revision)
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
