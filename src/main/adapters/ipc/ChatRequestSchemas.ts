import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { isBlank } from '@velaros-ai/core'
import { ReasoningLevels } from '@velaros-ai/model/contracts'
import { SkillLimits } from '@velaros-ai/velaros/skills/contracts'

import {
  LooseRecordSchema,
  RequiredStringSchema,
  SessionRequestSchema,
  single,
  withSession,
} from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

const HookTaskSubmissionSchema = z.object({
  commandId: RequiredStringSchema,
  deliveryId: RequiredStringSchema,
})

const ChatSendRequestSchema = z
  .looseObject({
    sessionId: RequiredStringSchema,
    hookSubmission: HookTaskSubmissionSchema.optional(),
    reasoningLevel: z.enum(ReasoningLevels).optional(),
    skills: z
      .array(
        z
          .object({
            name: z.string().min(1).max(214),
            generation: z.string().uuid(),
            grants: z
              .array(
                z
                  .string()
                  .regex(
                    /^(?:skill:[a-z][a-z0-9-]*|velaros:[a-z][a-z0-9-]*|project:language:[a-z][a-z0-9-]*)$/u
                  )
              )
              .max(SkillLimits.capabilities),
          })
          .strict()
      )
      .max(SkillLimits.selection)
      .optional(),
    message: z.looseObject({
      messageId: z.string().optional(),
      role: z.literal('user'),
      textBlocks: z.array(z.string()),
      toolCalls: z.array(LooseRecordSchema),
    }),
  })
  .superRefine((request, context) => {
    if (!request.hookSubmission) return
    if (
      request.message.messageId !== request.hookSubmission.commandId ||
      !request.message.textBlocks.some((text) => !isBlank(text))
    )
      context.addIssue({
        code: 'custom',
        message: 'Hook submission must include its command input.',
      })
  })

const ExecutionProvideInputRequestSchema = withSession({
  answer: z.string(),
})

const ExecutionProvideGuidanceRequestSchema = withSession({
  message: LooseRecordSchema,
})

/** 交互卡上的一项值：文字、数、真假，或选项 id 列表。 */
const InteractionValueSchema = z.union([
  z.string().max(8000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(200)).max(8),
])

const ExecutionAnswerInteractionRequestSchema = withSession({
  requestId: RequiredStringSchema,
  answer: z.strictObject({
    choices: z.array(z.string().max(200)).max(8).optional(),
    text: z.string().max(60_000).optional(),
    values: z.record(z.string().max(200), InteractionValueSchema).optional(),
    approved: z.boolean().optional(),
    declined: z.boolean().optional(),
    reason: z.string().max(8000).optional(),
  }),
})

const ChatUpdateGoalLifecycleRequestSchema = withSession({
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
  [IpcChannel.Chat_GetDebugTrace]: single(
    withSession({
      branch: z.string().min(1).max(512).optional(),
      after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    })
  ),
  [IpcChannel.Chat_UpdateGoalLifecycle]: single(ChatUpdateGoalLifecycleRequestSchema),
  [IpcChannel.Chat_GetGoalLifecycle]: single(SessionRequestSchema),
  [IpcChannel.Execution_ProvideGuidance]: single(ExecutionProvideGuidanceRequestSchema),
  [IpcChannel.Execution_ProvideInput]: single(ExecutionProvideInputRequestSchema),
  [IpcChannel.Execution_AnswerInteraction]: single(ExecutionAnswerInteractionRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
