import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import {
  RequiredStringSchema,
  EmptyArgsSchema,
  single,
  tuple,
} from '../../../main/platform/adapters/ipc/schemaPrimitives'

export const MemoryIpcRequestArgSchemas = {
  [IpcChannel.Memory_SetSessionCapture]: z.tuple([
    RequiredStringSchema,
    z.boolean().nullable(),
  ]),
  [IpcChannel.Memory_ConsolidateNow]: EmptyArgsSchema,
  [IpcChannel.Memory_RebuildDerivedIndexes]: EmptyArgsSchema,
  [IpcChannel.Memory_ExcludeSession]: single(RequiredStringSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
