import { IpcChannel, WebSearchProviderIds, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import { EmptyArgsSchema, single } from '../../../main/platform/adapters/ipc/schemaPrimitives'

export const WebSearchSetApiKeyRequestSchema = z.object({
  provider: z.enum(WebSearchProviderIds),
  apiKey: z.string().max(8_192),
})

export const WebSearchIpcRequestArgSchemas = {
  [IpcChannel.WebSearch_GetCredentialStatus]: EmptyArgsSchema,
  [IpcChannel.WebSearch_SetApiKey]: single(WebSearchSetApiKeyRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
