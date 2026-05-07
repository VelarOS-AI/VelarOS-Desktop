import { z } from 'zod'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryKind, MemoryRecord, MemorySearchResult } from '@shared/types'
import type { VelaTool } from '../../ToolTypes'

const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
])

type MemoryRecallInput = {
  query: string
  kinds?: MemoryKind[]
  limit?: number
}

type BrowseMemoryInput = {
  kind?: MemoryKind
  limit?: number
  includeArchived?: boolean
}

type LookupEntityInput = {
  name: string
  entity_type?: string
  limit?: number
}

interface RichMemoryRecord {
  id: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  createdAt: number
  updatedAt: number
  score?: number
  snippet?: string
}

function compactMemory(memory: MemoryRecord | MemorySearchResult): RichMemoryRecord {
  const search = memory as MemorySearchResult
  return {
    id: memory.id,
    kind: memory.kind,
    title: memory.title,
    summary: memory.summary,
    content: memory.content,
    source: memory.source,
    tags: memory.tags,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    score: typeof search.score === 'number' ? search.score : undefined,
    snippet: typeof search.snippet === 'string' ? search.snippet : undefined,
  }
}

const recallMemory: VelaTool<MemoryRecallInput> = {
  description:
    'Recall saved memories that may be relevant to the current task. ' +
    'This is a richer AirJelly-compatible alias over the memory search system.',
  schema: z.object({
    query: z.string().min(1).max(500).describe('What to recall from memory.'),
    kinds: z.array(memoryKindSchema).max(4).optional().describe('Optional memory kinds to search.'),
    limit: z.number().int().positive().max(20).optional().describe('Maximum memories to return.'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ query, kinds, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const results = await ctx.memory.searchMemories(query, { kinds, limit })
    return {
      query,
      count: results.length,
      memories: results.map(compactMemory),
    }
  },
}

const browseMemory: VelaTool<BrowseMemoryInput> = {
  description: 'Browse recent saved memories by kind without requiring a semantic query.',
  schema: z.object({
    kind: memoryKindSchema.optional().describe('Optional memory kind to browse.'),
    limit: z.number().int().positive().max(50).optional().describe('Maximum memories to return.'),
    includeArchived: z.boolean().optional().describe('Include archived memories when true.'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ kind, limit, includeArchived }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memories = await ctx.memory.listMemories({
      kinds: kind ? [kind] : undefined,
      limit: limit ?? 20,
      includeArchived,
    })
    return {
      count: memories.length,
      memories: memories.map(compactMemory),
    }
  },
}

const lookupEntity: VelaTool<LookupEntityInput> = {
  description:
    'Look up saved memory about a named person, project, product, organization, or other entity.',
  schema: z.object({
    name: z.string().min(1).max(200).describe('Entity name to look up.'),
    entity_type: z.string().min(1).max(80).optional().describe('Optional entity type hint.'),
    limit: z.number().int().positive().max(20).optional().describe('Maximum memories to return.'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ name, entity_type, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const query = [entity_type, name].filter(Boolean).join(' ')
    const results = await ctx.memory.searchMemories(query, { limit: limit ?? 8 })
    return {
      entity: name,
      entityType: entity_type ?? null,
      count: results.length,
      memories: results.map(compactMemory),
    }
  },
}

const getUserProfile: VelaTool<Record<string, never>> = {
  description:
    'Return saved user-profile memories such as preferences, stable facts, and working style.',
  schema: z.object({}),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memories = await ctx.memory.listMemories({ kinds: [MemoryKinds.USER], limit: 20 })
    return {
      count: memories.length,
      profile: memories
        .map((memory) => memory.summary || memory.content || memory.title)
        .filter((value) => !value.isBlank)
        .join('\n'),
      memories: memories.map(compactMemory),
    }
  },
}

const memoryRecallTools = {
  recall_memory: recallMemory,
  browse_memory: browseMemory,
  lookup_entity: lookupEntity,
  get_user_profile: getUserProfile,
}

export { memoryRecallTools }
