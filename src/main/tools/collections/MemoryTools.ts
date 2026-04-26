import { z } from 'zod'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryKind } from '@shared/types'
import type { VelaTool } from '../ToolTypes'

const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
])

const saveMemory: VelaTool<{
  kind: MemoryKind
  title: string
  summary?: string
  content: string
  source?: string
  tags?: string[]
  metadata?: Record<string, unknown>
}> = {
  description:
    '把可长期复用的信息保存到记忆中。' +
    '适用于稳定的用户偏好、项目事实、决策和任务上下文。' +
    '不要保存无意义寒暄或一次性填充内容。',
  schema: z.object({
    kind: memoryKindSchema.describe('记忆类型：session、user、project 或 task'),
    title: z.string().min(1).describe('记忆的简短标题'),
    summary: z.string().optional().describe('可选的简明摘要'),
    content: z.string().min(1).describe('需要持久化保存的完整内容'),
    source: z.string().optional().describe('可选来源，例如 "chat" 或 "user request"'),
    tags: z.array(z.string()).optional().describe('便于后续检索的可选标签'),
    metadata: z.record(z.string(), z.unknown()).optional().describe('可选的结构化元数据'),
  }),
  permissions: ['memory:write'],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memory = await ctx.memory.upsertMemory({
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      content: input.content,
      source: input.source,
      tags: input.tags,
      metadata: input.metadata,
    })

    return {
      saved: true,
      memory,
    }
  },
}

const searchMemories: VelaTool<{
  query: string
  kinds?: Array<typeof MemoryKinds[keyof typeof MemoryKinds]>
  limit?: number
}> = {
  description:
    '按语义和文本相关性搜索已保存的记忆。' +
    '当答案可能已经在记忆里时，先用它搜索，不要直接再次询问用户。',
  schema: z.object({
    query: z.string().min(1).describe('描述你想召回哪条记忆的搜索语句'),
    kinds: z.array(memoryKindSchema).optional().describe('用于限制范围的可选记忆类型'),
    limit: z.number().int().positive().max(20).optional().describe('返回结果的最大数量'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ query, kinds, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const results = await ctx.memory.searchMemories(query, { kinds, limit })
    return {
      count: results.length,
      results,
    }
  },
}

const getMemory: VelaTool<{ id: string }> = {
  description:
    '按精确 id 获取单条记忆。' +
    '当 search_memories 返回候选后，如果你需要完整记录，就使用这个工具。',
  schema: z.object({
    id: z.string().min(1).describe('精确的记忆 id'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ id }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memory = await ctx.memory.getMemory(id)
    return { memory }
  },
}

export const memoryTools = {
  save_memory: saveMemory,
  search_memories: searchMemories,
  get_memory: getMemory,
}
