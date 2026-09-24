import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import { SessionRequestSchema, single } from '../../../../main/platform/adapters/ipc/schemaPrimitives'

export const ExternalAgentDeviceRequestSchema = z.looseObject({ scope: z.literal('device') })

export const ExternalIpcRequestArgSchemas = {
  [IpcChannel.ExternalAgent_GetStatus]: single(SessionRequestSchema),
  [IpcChannel.ExternalAgent_StartPairing]: single(ExternalAgentDeviceRequestSchema),
  [IpcChannel.ExternalAgent_Disconnect]: single(ExternalAgentDeviceRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
