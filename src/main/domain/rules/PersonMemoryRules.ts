// 核对人员记忆输入并生成不含凭据的本机人物归属。
import { createHash } from 'node:crypto'

import type { PersonMemoryProviderId, PersonMemoryReference } from '@velaros/ipc'
import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { PersonMemoryOwner } from '../types/PersonMemoryTypes'

const PersonMemoryOriginSchema = z.strictObject({
  teamId: z.string().min(1).max(200).optional(),
  sessionId: z.string().min(1).max(200).optional(),
  taskId: z.string().min(1).max(200).optional(),
})

export const PersonMemoryInputSchema = z.strictObject({
  content: z.string().trim().min(1).max(20_000),
  type: z.enum(['user', 'feedback', 'work', 'reference']).default('work'),
  title: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\r\n]+$/)
    .optional(),
  description: z
    .string()
    .trim()
    .max(200)
    .regex(/^[^\r\n]*$/)
    .default(''),
  tags: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(32)
        .regex(/^[^,\r\n]+$/)
    )
    .max(8)
    .default([]),
  origin: PersonMemoryOriginSchema.optional(),
})

export const PersonMemoryCaptureSchema = z
  .strictObject({
    messages: z
      .array(
        z.strictObject({
          role: z.enum(['user', 'assistant']),
          content: z.string().trim().min(1).max(20_000),
        })
      )
      .min(1)
      .max(100),
    origin: PersonMemoryOriginSchema.optional(),
  })
  .refine(
    (input) =>
      input.messages.reduce((total, message) => total + message.content.length, 0) <= 100_000
  )

export const PersonMemoryPageSchema = z.strictObject({
  page: z.number().int().positive().default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
})

export const PersonMemoryQuerySchema = z.string().trim().min(1).max(2_000)

const PersonMemoryOwnerSchema = z.strictObject({
  personId: z.uuid(),
})

const PersonMemoryReferenceSchema = z.strictObject({
  source: z.string().min(1),
  id: z.string().min(1).max(200),
})

/** 人物 UUID 是本机记忆主体，账号登录不改变提供方中的范围。 */
export function personMemoryNamespace(owner: PersonMemoryOwner): string {
  const { personId } = PersonMemoryOwnerSchema.parse(owner)
  return `velaros-person-${fingerprint([personId])}`
}

export function personMemorySource(
  provider: PersonMemoryProviderId,
  namespace: string,
  connection: string
): string {
  return `${provider}:${fingerprint([namespace, connection])}`
}

export function assertPersonMemoryReference(
  reference: PersonMemoryReference,
  source: string
): PersonMemoryReference {
  const parsed = PersonMemoryReferenceSchema.parse(reference)
  if (parsed.source !== source)
    throw new AppError('FORBIDDEN', 'Memory reference belongs to another provider or person')
  return parsed
}

function fingerprint(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}
