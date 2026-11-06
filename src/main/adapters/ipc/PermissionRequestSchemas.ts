import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

/** 原生权限请求独立于能力的安装来源，始终验证固定权限身份。 */
export const PermissionIpcRequestArgSchemas = {
  [IpcChannel.System_ListCapabilityPermissions]: EmptyArgsSchema,
  [IpcChannel.System_RequestCapabilityPermission]: single(
    z.object({ id: z.enum(['screen-recording', 'accessibility']) }).strict()
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
