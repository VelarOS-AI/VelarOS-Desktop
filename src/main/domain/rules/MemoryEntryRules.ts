// 核对长期记忆输入，生成与登录状态无关的记忆范围。
import { createHash } from 'node:crypto'

import type { MemoryProviderId, MemoryReference } from '@velaros/ipc'
import { z } from 'zod'

import { AppError } from '@velaros-ai/velaros/core/error'

import type { MemoryOwner } from '../types/MemoryTypes'

const MemoryOriginSchema = z.strictObject({
  teamId: z.string().min(1).max(200).optional(),
  sessionId: z.string().min(1).max(200).optional(),
  taskId: z.string().min(1).max(200).optional(),
})

export const MemoryInputSchema = z.strictObject({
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
  origin: MemoryOriginSchema.optional(),
})

export const MemoryPageSchema = z.strictObject({
  page: z.number().int().positive().default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
})

export const MemoryQuerySchema = z.string().trim().min(1).max(2_000)

const MemoryOwnerSchema = z.strictObject({
  kind: z.enum(['user', 'person']),
  id: z.uuid(),
})

const MemoryReferenceSchema = z.strictObject({
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  source: z.string().min(1),
  id: z.string().min(1).max(200),
})

/** 保留成员已有命名空间；本机用户以资料 ID 使用独立命名空间。 */
export function memoryNamespace(owner: MemoryOwner): string {
  const { kind, id } = MemoryOwnerSchema.parse(owner)
  return `velaros-${kind}-${fingerprint([id])}`
}

export function memorySource(
  provider: MemoryProviderId,
  namespace: string,
  connection: string
): string {
  return `${provider}:${fingerprint([namespace, connection])}`
}

export function assertMemoryReference(reference: MemoryReference, source: string): MemoryReference {
  const parsed = MemoryReferenceSchema.parse(reference)
  if (parsed.source !== source)
    throw new AppError('FORBIDDEN', 'Memory reference belongs to a different source')
  return parsed
}

function fingerprint(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}
