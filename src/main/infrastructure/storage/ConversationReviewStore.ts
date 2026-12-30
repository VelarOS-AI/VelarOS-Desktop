import { lstat, readFile } from 'node:fs/promises'
import { z } from 'zod'
import { skillDraftSchema } from '@velaros-ai/host-runtime/SkillCapture'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'
const scopeSchema = z.enum(['project', 'person', 'user'])
const identity = { id: z.uuid(), inputId: z.string().min(1), contextId: z.uuid() }
const skillSchema = z.strictObject({
  ...identity,
  kind: z.literal('skill'),
  language: z.enum(['zh', 'en']),
  draft: skillDraftSchema,
  saved: z.boolean(),
  taskId: z.string().min(1),
  requestId: z.uuid(),
})
const memorySchema = z.strictObject({
  ...identity,
  kind: z.literal('memory'),
  scope: scopeSchema,
  owner: z.string().length(64),
  memoryId: z.string().regex(/^auto-[a-z0-9-]+$/u),
  revision: z.string().min(1),
  statement: z.string().min(1),
  prior: z
    .strictObject({
      title: z.string(),
      description: z.string(),
      tags: z.array(z.string()),
      type: z.enum(['user', 'work']),
      content: z.string(),
    })
    .nullable(),
})
const cardsSchema = z.array(z.discriminatedUnion('kind', [skillSchema, memorySchema]))
export type Card = z.infer<typeof cardsSchema>[number]
export type SkillCard = z.infer<typeof skillSchema>
export type Scope = z.infer<typeof scopeSchema>
const limit = 16 * 1024 * 1024
export async function readReviewCards(path: string, sessionId: string): Promise<Card[]> {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.size > limit)
      throw new AppError('STORAGE_READ_FAILED', 'Invalid review file')
    const content = await readFile(path, 'utf8')
    return z
      .strictObject({ version: z.literal(1), sessionId: z.literal(sessionId), cards: cardsSchema })
      .parse(JSON.parse(content)).cards
  } catch (error) {
    if (z.object({ code: z.literal('ENOENT') }).safeParse(error).success) return []
    throw error
  }
}

export async function saveReviewCards(path: string, sessionId: string, cards: Card[]) {
  const json = JSON.stringify({ version: 1, sessionId, cards: cardsSchema.parse(cards) })
  if (Buffer.byteLength(json) > limit)
    throw new AppError('LIMIT', 'Review file exceeds its size limit')
  await writeFileAtomically(path, json, { mode: 0o600 })
}
