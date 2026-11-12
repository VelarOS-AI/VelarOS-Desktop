import { isAbsolute } from 'node:path'

import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

const Id = z.string().min(1).max(214)

/** 安装来源只能二选一，调用方不能在请求中放宽宿主确认策略。 */
export const FeatureIpcRequestArgSchemas = {
  [IpcChannel.Features_List]: EmptyArgsSchema,
  [IpcChannel.Features_ReadInstructions]: single(
    z.object({ id: Id, generation: z.string().uuid() }).strict()
  ),
  [IpcChannel.Features_Install]: single(
    z
      .object({
        requestId: z.string().uuid(),
        path: z.string().min(1).max(4096).refine(isAbsolute).optional(),
        distributionId: z.string().min(1).max(128).optional(),
        allowDependencyScripts: z.boolean().optional(),
      })
      .strict()
      .refine(
        (value) => !!value.path !== !!value.distributionId,
        'Choose exactly one Feature source'
      )
  ),
  [IpcChannel.Features_CancelInstall]: single(z.object({ requestId: z.string().uuid() }).strict()),
  [IpcChannel.Features_Remove]: single(z.object({ id: Id }).strict()),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
