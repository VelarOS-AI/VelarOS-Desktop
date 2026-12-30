import { isAbsolute } from 'node:path'

import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { FeatureActionTextLimit } from '@velaros/ipc/feature-actions'
import { FeatureContributionPoints } from '@velaros/ipc/feature-contract'
import { z } from 'zod'

import { FeatureVersion } from '../../domain/rules/FeatureRules'
import { commonTools } from '../../domain/rules/CommonTools'
import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

const Id = z.string().min(1).max(214)

/** 安装来源只能选一种，调用方不能在请求中放宽宿主确认策略。 */
export const FeatureIpcRequestArgSchemas = {
  [IpcChannel.Features_List]: EmptyArgsSchema,
  [IpcChannel.Features_RefreshDistributions]: EmptyArgsSchema,
  [IpcChannel.Features_GetInstallProgress]: EmptyArgsSchema,
  [IpcChannel.Features_InvokeAction]: single(
    z.strictObject({
      id: Id,
      actionId: Id,
      generation: z.uuid(),
      sessionId: z.string().min(1).max(256),
      slot: z.enum(FeatureContributionPoints.actionSlots),
      text: z.string().max(FeatureActionTextLimit),
    })
  ),
  [IpcChannel.Features_SetEnabled]: single(z.object({ id: Id, enabled: z.boolean() }).strict()),
  [IpcChannel.Features_ReadInstructions]: single(
    z.object({ id: Id, generation: z.string().uuid() }).strict()
  ),
  [IpcChannel.Features_Export]: single(z.strictObject({ id: Id, generation: z.uuid().nullable() })),
  [IpcChannel.Features_Install]: single(
    z
      .object({
        requestId: z.string().uuid(),
        path: z.string().min(1).max(4096).refine(isAbsolute).optional(),
        codexDirectory: z.string().min(1).max(4096).refine(isAbsolute).optional(),
        distributionId: Id.optional(),
        updateVersion: FeatureVersion.optional(),
        localToolId: Id.refine((id) => commonTools.has(id)).optional(),
        allowDependencyScripts: z.boolean().optional(),
      })
      .strict()
      .refine(
        (value) => !value.updateVersion || !!value.distributionId,
        'Only distributions support updates'
      )
      .refine(
        (value) =>
          [value.path, value.codexDirectory, value.distributionId, value.localToolId].filter(
            Boolean
          ).length === 1,
        'Choose exactly one Feature source'
      )
  ),
  [IpcChannel.Features_SetDownloadPaused]: single(
    z.strictObject({ requestId: z.uuid(), paused: z.boolean() })
  ),
  [IpcChannel.Features_CancelInstall]: single(z.object({ requestId: z.string().uuid() }).strict()),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
