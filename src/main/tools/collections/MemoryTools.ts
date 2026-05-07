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

function buildSessionMemoryMetadata(
  metadata: Record<string, unknown> | undefined,
  sessionId: string
): Record<string, unknown> {
  const normalizedSessionId = sessionId.trim()
  if (normalizedSessionId.isBlank) {
    return metadata ?? {}
  }

  return {
    ...metadata,
    sessionId:
      typeof metadata?.sessionId === 'string' && !metadata.sessionId.isBlank
        ? metadata.sessionId
        : normalizedSessionId,
    sourceSessionId:
      typeof metadata?.sourceSessionId === 'string' && !metadata.sourceSessionId.isBlank
        ? metadata.sourceSessionId
        : normalizedSessionId,
  }
}

const saveMemory: VelaTool<{
  kind: MemoryKind
  title: string
  summary?: string
  content: string
  source?: string
  tags?: string[]
  metadata?: Record<string, unknown>
  upsertByTitle?: boolean
}> = {
  description:
    '把可长期复用的信息保存到记忆中。' +
    '适用于稳定的用户偏好、项目事实、决策和任务上下文。' +
    '不要保存无意义寒暄或一次性填充内容。' +
    '保存前建议先用 search_memories 确认是否已有同内容记忆；如需覆盖同 kind+title 的已有记忆，传 upsertByTitle=true。',
  schema: z.object({
    kind: memoryKindSchema.describe('记忆类型：session、user、project 或 task'),
    title: z.string().min(1).describe('记忆的简短标题'),
    summary: z.string().optional().describe('可选的简明摘要'),
    content: z.string().min(1).describe('需要持久化保存的完整内容'),
    source: z.string().optional().describe('可选来源，例如 "chat" 或 "user request"'),
    tags: z.array(z.string()).optional().describe('便于后续检索的可选标签'),
    metadata: z.record(z.string(), z.unknown()).optional().describe('可选的结构化元数据'),
    upsertByTitle: z
      .boolean()
      .optional()
      .describe(
        '为 true 时若已存在相同 kind+title 的记忆则覆盖更新，避免重复堆积；默认 false（新建）'
      ),
  }),
  permissions: ['memory:write'],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    let upsertId: string | undefined
    if (input.upsertByTitle) {
      const existing = await ctx.memory.listMemories({ kinds: [input.kind] })
      const match = existing.find(
        (m) => m.title.trim().toLowerCase() === input.title.trim().toLowerCase()
      )
      upsertId = match?.id
    }

    const memory = await ctx.memory.upsertMemory({
      id: upsertId,
      kind: input.kind,
      title: input.title,
      summary: input.summary,
      content: input.content,
      source: input.source,
      tags: input.tags,
      metadata: buildSessionMemoryMetadata(input.metadata, ctx.sessionId),
    })

    return {
      saved: true,
      memory,
    }
  },
}

const searchMemories: VelaTool<{
  query: string
  kinds?: Array<(typeof MemoryKinds)[keyof typeof MemoryKinds]>
  limit?: number
  createdAfter?: string
}> = {
  description:
    '按语义和文本相关性搜索已保存的记忆。' +
    '当答案可能已经在记忆里时，先用它搜索，不要直接再次询问用户。' +
    '记忆积累后可能存在过期条目，需要只召回近期记忆时可传 createdAfter 过滤。',
  schema: z.object({
    query: z.string().min(1).describe('描述你想召回哪条记忆的搜索语句'),
    kinds: z.array(memoryKindSchema).optional().describe('用于限制范围的可选记忆类型'),
    limit: z.number().int().positive().max(20).optional().describe('返回结果的最大数量'),
    createdAfter: z
      .string()
      .optional()
      .describe(
        '可选的时间下限，ISO 8601 日期字符串（如 "2025-01-01"）；只返回在此时间之后创建的记忆'
      ),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ query, kinds, limit, createdAfter }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const createdAfterMs = createdAfter ? new Date(createdAfter).getTime() : undefined
    const results = await ctx.memory.searchMemories(query, {
      kinds,
      limit,
      createdAfter: Number.isNaN(createdAfterMs) ? undefined : createdAfterMs,
    })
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
