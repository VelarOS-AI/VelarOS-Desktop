import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../../../main/platform/adapters/ipc/types'
import { z } from 'zod'
import { WorkspaceSpaceKindValues } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  OptionalNumberSchema,
  OptionalStringSchema,
  ReasoningLevelSchema,
  RequiredStringSchema,
  single,
} from '../../../../main/platform/adapters/ipc/schemaPrimitives'

export const ScheduledTaskSpaceSchema = z.enum(WorkspaceSpaceKindValues)

export const PromptFeaturesSchema = z.array(RequiredStringSchema).optional()

export const ExecutionModesSchema = z.array(z.enum(['goal', 'plan'])).optional()

export const ScheduledTaskScheduleSchema = z.discriminatedUnion('kind', [
  z.looseObject({
    kind: z.literal('interval'),
    everyMs: z.number().positive(),
  }),
  z.looseObject({
    kind: z.literal('daily'),
    minuteOfDay: z.number().int().min(0).max(1439),
  }),
  z.looseObject({
    kind: z.literal('rrule'),
    rrule: RequiredStringSchema,
    timezone: RequiredStringSchema,
    startAt: z.number().finite(),
    endAt: OptionalNumberSchema,
    description: z.string().optional(),
  }),
])

export const ScheduledTaskCreateRequestSchema = z.looseObject({
  idempotencyKey: RequiredStringSchema.nullish(),
  name: RequiredStringSchema,
  prompt: z.string(),
  schedule: ScheduledTaskScheduleSchema,
  space: ScheduledTaskSpaceSchema.optional(),
  workspaceRoot: OptionalStringSchema,
  browserUrl: RequiredStringSchema.nullish(),
  provider: RequiredStringSchema.nullish(),
  model: RequiredStringSchema.nullish(),
  reasoningLevel: ReasoningLevelSchema.nullish(),
  promptFeatures: PromptFeaturesSchema,
  executionModes: ExecutionModesSchema,
  enabled: z.boolean().optional(),
})

export const ScheduledTaskUpdateRequestSchema = z.looseObject({
  id: RequiredStringSchema,
  name: z.string().optional(),
  prompt: z.string().optional(),
  schedule: ScheduledTaskScheduleSchema.optional(),
  space: ScheduledTaskSpaceSchema.optional(),
  workspaceRoot: OptionalStringSchema,
  browserUrl: RequiredStringSchema.nullish(),
  provider: RequiredStringSchema.nullish(),
  model: RequiredStringSchema.nullish(),
  reasoningLevel: ReasoningLevelSchema.nullish(),
  promptFeatures: PromptFeaturesSchema,
  executionModes: ExecutionModesSchema,
  enabled: z.boolean().optional(),
})

export const GenerateScheduleRuleRequestSchema = z.looseObject({
  input: RequiredStringSchema,
  timezone: z.string().optional(),
  startAt: z.number().finite().optional(),
})

export const SchedulerIpcRequestArgSchemas = {
  [IpcChannel.Scheduler_CreateTask]: single(ScheduledTaskCreateRequestSchema),
  [IpcChannel.Scheduler_DeleteTask]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_GenerateRule]: single(GenerateScheduleRuleRequestSchema),
  [IpcChannel.Scheduler_RunNow]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_TerminateRun]: single(RequiredStringSchema),
  [IpcChannel.Scheduler_UpdateTask]: single(ScheduledTaskUpdateRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
