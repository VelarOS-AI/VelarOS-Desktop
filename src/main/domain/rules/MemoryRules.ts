import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { EmptyArgsSchema, RequiredStringSchema, single } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'

/** 长期记忆设置页的请求形状；作用域取自作用域列表，条目 id 的格式由记忆库自己核对。 */
export const MemoryIpcRequestArgSchemas = {
  [IpcChannel.Memory_ListScopes]: EmptyArgsSchema,
  [IpcChannel.Memory_ListEntries]: single(z.looseObject({ scope: RequiredStringSchema })),
  [IpcChannel.Memory_RemoveEntry]: single(
    z.looseObject({ scope: RequiredStringSchema, id: RequiredStringSchema })
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
