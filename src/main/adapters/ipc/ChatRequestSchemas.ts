import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from './types'
import { z } from 'zod'
import { isBlank } from '@velaros-ai/core'
import {
  LooseRecordSchema,
  OptionalStringSchema,
  RequiredStringSchema,
  SessionRequestSchema,
  single,
  withSession,
} from './schemaPrimitives'

export const HookTaskSubmissionSchema = z.object({
  commandId: RequiredStringSchema,
  deliveryId: RequiredStringSchema,
})

export const ChatSendRequestSchema = z
  .looseObject({
    sessionId: RequiredStringSchema,
    hookSubmission: HookTaskSubmissionSchema.optional(),
    messages: z.array(
      z.looseObject({
        messageId: z.string().optional(),
        role: z.enum(['user', 'assistant']),
        textBlocks: z.array(z.string()),
        toolCalls: z.array(LooseRecordSchema),
      })
    ),
  })
  .superRefine((request, context) => {
    if (!request.hookSubmission) return
    const latestUser = [...request.messages].reverse().find((message) => message.role === 'user')
    if (
      latestUser?.messageId !== request.hookSubmission.commandId ||
      !latestUser.textBlocks.some((text) => !isBlank(text))
    )
      context.addIssue({
        code: 'custom',
        message: 'Hook submission must include its command input.',
      })
  })

export const ExecutionProvideInputRequestSchema = withSession({
  answer: z.string(),
})

export const ExecutionProvideGuidanceRequestSchema = withSession({
  message: LooseRecordSchema,
})

export const ExecutionResolveConfirmationRequestSchema = withSession({
  confirmationId: z.string().min(1).optional(),
  approved: z.boolean(),
  rejectionMessage: OptionalStringSchema,
  userActionCardResults: z.array(LooseRecordSchema).nullish(),
})

export const ChatUpdateGoalLifecycleRequestSchema = withSession({
  baseRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  action: z.enum(['resume', 'pause', 'block', 'complete', 'cancel', 'remove']),
})

export const ChatIpcRequestArgSchemas = {
  [IpcChannel.Chat_Send]: single(ChatSendRequestSchema),
  [IpcChannel.Chat_HookTaskFailed]: single(
    HookTaskSubmissionSchema.extend({
      error: RequiredStringSchema,
    })
  ),
  [IpcChannel.Chat_ListWorkingNotes]: single(
    withSession({
      after: z.string().max(96).optional(),
      limit: z.number().int().min(1).max(64).optional(),
    })
  ),
  [IpcChannel.Chat_ReadWorkingNote]: single(
    withSession({
      key: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/),
      revision: z.number().int().min(1),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(32000).optional(),
    })
  ),
  [IpcChannel.Chat_SetWorkingNoteResident]: single(
    withSession({
      key: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/),
      baseRevision: z.number().int().min(1),
      resident: z.boolean(),
    })
  ),
  [IpcChannel.Chat_UpdateGoalLifecycle]: single(ChatUpdateGoalLifecycleRequestSchema),
  [IpcChannel.Chat_GetGoalLifecycle]: single(SessionRequestSchema),
  [IpcChannel.Execution_ProvideGuidance]: single(ExecutionProvideGuidanceRequestSchema),
  [IpcChannel.Execution_ProvideInput]: single(ExecutionProvideInputRequestSchema),
  [IpcChannel.Execution_ResolveConfirmation]: single(ExecutionResolveConfirmationRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
