import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

import {
  PublicApiApplicationSchema,
  PublicApiIssueSchema,
} from '../../infrastructure/storage/PublicApiGrantSchema'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

export const PublicApiIpcRequestArgSchemas = {
  [IpcChannel.PublicApi_List]: EmptyArgsSchema,
  [IpcChannel.PublicApi_Issue]: single(PublicApiIssueSchema),
  [IpcChannel.PublicApi_SetScopes]: single(
    PublicApiApplicationSchema.omit({ name: true }).partial({
      resources: true,
    })
  ),
  [IpcChannel.PublicApi_Revoke]: single(PublicApiApplicationSchema.shape.appId),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
