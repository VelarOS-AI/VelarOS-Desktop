import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { PluginIdSchema, PluginPermissionSchema } from '../../domain/rules/PluginRules'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

/** 插件安装、启停和权限请求统一经过可信 renderer 边界。 */
export const PluginIpcRequestArgSchemas = {
  [IpcChannel.Plugins_List]: EmptyArgsSchema,
  [IpcChannel.Plugins_Install]: single(
    z.object({ id: PluginIdSchema, requestId: z.string().uuid() }).strict()
  ),
  [IpcChannel.Plugins_CancelInstall]: single(z.object({ requestId: z.string().uuid() }).strict()),
  [IpcChannel.Plugins_SetEnabled]: single(
    z.object({ id: PluginIdSchema, enabled: z.boolean() }).strict()
  ),
  [IpcChannel.Plugins_Remove]: single(z.object({ id: PluginIdSchema }).strict()),
  [IpcChannel.System_ListCapabilityPermissions]: EmptyArgsSchema,
  [IpcChannel.System_RequestCapabilityPermission]: single(
    z.object({ id: PluginPermissionSchema }).strict()
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
