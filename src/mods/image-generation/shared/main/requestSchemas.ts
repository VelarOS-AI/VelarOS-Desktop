import {
  IpcChannel,
  ImageGenerationProviderIds,
  MediaGenerationKinds,
  VideoGenerationProviderIds,
  type IpcRequestChannel,
} from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import { single } from '../../../../main/platform/adapters/ipc/schemaPrimitives'

export const MediaGenerationCredentialStatusRequestSchema = z.object({
  kind: z.enum(MediaGenerationKinds),
})

export const MediaGenerationSetApiKeyRequestSchema = z
  .object({
    kind: z.enum(MediaGenerationKinds),
    provider: z.union([z.enum(ImageGenerationProviderIds), z.enum(VideoGenerationProviderIds)]),
    apiKey: z.string().max(8_192),
  })
  .superRefine((value, context) => {
    const allowed =
      value.kind === 'image'
        ? (ImageGenerationProviderIds as readonly string[])
        : (VideoGenerationProviderIds as readonly string[])
    if (!allowed.includes(value.provider))
      context.addIssue({
        code: 'custom',
        path: ['provider'],
        message: `Provider ${value.provider} does not support ${value.kind} generation.`,
      })
  })

export const MediaIpcRequestArgSchemas = {
  [IpcChannel.MediaGeneration_GetCredentialStatus]: single(
    MediaGenerationCredentialStatusRequestSchema
  ),
  [IpcChannel.MediaGeneration_SetApiKey]: single(MediaGenerationSetApiKeyRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
