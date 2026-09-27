import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { EmptyArgsSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

export const CloudAccountSignInRequestSchema = z.looseObject({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(1_024),
})

export const CloudAccountGoogleSignInRequestSchema = z.looseObject({})

export const CloudFeedbackSubmissionSchema = z.looseObject({
  message: z.string().trim().min(1).max(10_000),
  appVersion: z.string().trim().min(1).max(100),
  platform: z.string().trim().min(1).max(200),
  evidencePackage: z.looseObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .regex(/\.zip$/iu),
    mediaType: z.literal('application/zip'),
    bytes: z
      .instanceof(Uint8Array)
      .refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= 60 * 1_024 * 1_024),
  }),
})

export const AccountIpcRequestArgSchemas = {
  [IpcChannel.Account_SignIn]: single(CloudAccountSignInRequestSchema),
  [IpcChannel.Account_SignInGoogle]: single(CloudAccountGoogleSignInRequestSchema),
  [IpcChannel.Account_SignOut]: EmptyArgsSchema,
  [IpcChannel.Account_GetSnapshot]: EmptyArgsSchema,
  [IpcChannel.Account_GetRewards]: EmptyArgsSchema,
  [IpcChannel.Account_GetPublicModelCostCatalog]: EmptyArgsSchema,
  [IpcChannel.Account_UpdateManagedModelSelection]: single(
    z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._~:/-]*$/u)
  ),
  [IpcChannel.Account_SubmitFeedback]: single(CloudFeedbackSubmissionSchema),
  [IpcChannel.Account_OpenWebsitePage]: single(z.enum(['register', 'privacy-product-improvement'])),
  [IpcChannel.Account_OpenAccountPage]: single(z.enum(['manageDevices', 'credits'])),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
