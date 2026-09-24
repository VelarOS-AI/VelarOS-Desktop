import { ReasoningLevelValues } from '@velaros-ai/agent/protocol'
import { z } from 'zod'
import type { IpcRequestArgsSchema } from './types'

export const UnknownRecordSchema = z.record(z.string(), z.unknown())
export const LooseRecordSchema = z.looseObject({})
export const RequiredStringSchema = z.string().min(1)
export const OptionalStringSchema = z.string().nullish()
export const OptionalNumberSchema = z.number().finite().nullish()
export const ReasoningLevelSchema = z.enum(ReasoningLevelValues)
export const SessionRequestSchema = z.looseObject({
  sessionId: RequiredStringSchema,
})
export const OptionalSessionRequestSchema = SessionRequestSchema.optional()

export const EmptyArgsSchema = z.tuple([])

/** 单个必填参数的元组 schema。 */
export function single<T extends z.ZodTypeAny>(schema: T): IpcRequestArgsSchema {
  return z.tuple([schema])
}

/** 单个可选参数的元组 schema。 */
export function optionalSingle<T extends z.ZodTypeAny>(schema: T): IpcRequestArgsSchema {
  return z.union([EmptyArgsSchema, z.tuple([schema.optional()])])
}

/** 保持通道参数的元组顺序。 */
export function tuple<const Items extends readonly [z.ZodTypeAny, ...z.ZodTypeAny[]]>(
  items: Items
): IpcRequestArgsSchema {
  return z.tuple(items)
}

/** 附加必填会话身份。 */
export function withSession<Shape extends z.ZodRawShape>(
  shape: Shape
): z.ZodObject<
  Shape & {
    sessionId: typeof RequiredStringSchema
  }
> {
  return z.looseObject({
    sessionId: RequiredStringSchema,
    ...shape,
  }) as z.ZodObject<Shape & { sessionId: typeof RequiredStringSchema }>
}
