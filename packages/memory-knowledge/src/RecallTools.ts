import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryKind, MemoryRecord, MemorySearchResult } from '@velaros/core/types'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { MemoryReadCapability } from './Capabilities'
import type { VelaTool } from './Types'

/** 可查询/浏览的记忆类型 schema。 */
const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
])

/** 语义召回记忆入参。 */
type MemoryRecallInput = {
  query: string
  kinds?: MemoryKind[]
  limit?: number
  workspaceRoot?: string
  taskKey?: string
}

/** 浏览近期记忆入参。 */
type BrowseMemoryInput = {
  kind?: MemoryKind
  limit?: number
  workspaceRoot?: string
  taskKey?: string
}

/** 按实体名查记忆入参。 */
type LookupEntityInput = {
  name: string
  entity_type?: string
  limit?: number
  workspaceRoot?: string
  taskKey?: string
}

interface MemoryRecallScope {
  workspaceRoot?: string
  taskKey?: string
}

/** rich-output 侧返回的紧凑记忆结构。 */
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

/** 将普通 MemoryRecord 或搜索结果统一压缩成工具输出结构。 */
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
    score: isNumber(search.score) ? search.score : undefined,
    snippet: isString(search.snippet) ? search.snippet : undefined,
  }
}

function shouldDefaultWorkspaceScope(kinds: MemoryKind[] | undefined): boolean {
  return (
    !!kinds?.length &&
    kinds.every(
      (kind) =>
        kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
    )
  )
}

function resolveMemoryRecallScope(
  input: { kinds?: MemoryKind[]; workspaceRoot?: string; taskKey?: string },
  ctx: Parameters<VelaTool<MemoryRecallInput>['execute']>[1]
): MemoryRecallScope {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const activeWorkspaceRoot = shouldDefaultWorkspaceScope(input.kinds)
    ? (ctx.system.getOverview().activeWorkspaceRoot?.trim() ?? '')
    : ''
  const workspaceRoot = explicitWorkspaceRoot || activeWorkspaceRoot
  const taskKey = input.taskKey?.trim()

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

/** 按语义查询召回相关记忆。 */
const recallMemory: VelaTool<MemoryRecallInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description:
      'Recall saved memories that may be relevant to the current task. ' +
      'This is a richer AirJelly-compatible alias over the memory search system.',
  }),
  schema: z.object({
    query: z.string().min(1).max(500).describe('What to recall from memory.'),
    kinds: z.array(memoryKindSchema).max(4).optional().describe('Optional memory kinds to search.'),
    limit: z.number().int().positive().max(20).optional().describe('Maximum memories to return.'),
    workspaceRoot: z
      .string()
      .optional()
      .describe('Optional project workspace root for project/task scoped recall.'),
    taskKey: z.string().optional().describe('Optional task key for task-scoped recall.'),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ query, kinds, limit, workspaceRoot, taskKey }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scope = resolveMemoryRecallScope({ kinds, workspaceRoot, taskKey }, ctx)
    // searchMemories 会返回 score/snippet，compactMemory 会保留这些搜索字段。
    const results = await ctx.memory.searchMemories(query, {
      kinds,
      limit,
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
    })
    return {
      query,
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      count: results.length,
      memories: results.map(compactMemory),
    }
  },
}

/** 不需要语义 query，直接浏览最近保存的记忆。 */
const browseMemory: VelaTool<BrowseMemoryInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description: 'Browse recent saved memories by kind without requiring a semantic query.',
  }),
  schema: z.object({
    kind: memoryKindSchema.optional().describe('Optional memory kind to browse.'),
    limit: z.number().int().positive().max(50).optional().describe('Maximum memories to return.'),
    workspaceRoot: z
      .string()
      .optional()
      .describe('Optional project workspace root for project/task scoped browsing.'),
    taskKey: z.string().optional().describe('Optional task key for task-scoped browsing.'),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ kind, limit, workspaceRoot, taskKey }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const kinds = kind ? [kind] : undefined
    const scope = resolveMemoryRecallScope({ kinds, workspaceRoot, taskKey }, ctx)
    // kind 为空时浏览所有类型；默认限制 20 条。
    const memories = await ctx.memory.listMemories({
      kinds,
      limit: limit ?? 20,
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
    })
    return {
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      count: memories.length,
      memories: memories.map(compactMemory),
    }
  },
}

/** 用实体名和可选类型拼成搜索 query 进行记忆查找。 */
const lookupEntity: VelaTool<LookupEntityInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description:
      'Look up saved memory about a named person, project, product, organization, or other entity.',
  }),
  schema: z.object({
    name: z.string().min(1).max(200).describe('Entity name to look up.'),
    entity_type: z.string().min(1).max(80).optional().describe('Optional entity type hint.'),
    limit: z.number().int().positive().max(20).optional().describe('Maximum memories to return.'),
    workspaceRoot: z
      .string()
      .optional()
      .describe('Optional project workspace root when looking up project-scoped entities.'),
    taskKey: z.string().optional().describe('Optional task key for task-scoped entity lookup.'),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ name, entity_type, limit, workspaceRoot, taskKey }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scope = resolveMemoryRecallScope({ workspaceRoot, taskKey }, ctx)
    // entity_type 只是搜索提示，不参与结构化过滤。
    const query = [entity_type, name].filter(Boolean).join(' ')
    const results = await ctx.memory.searchMemories(query, {
      limit: limit ?? 8,
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
    })
    return {
      entity: name,
      entityType: toNullable(entity_type),
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      count: results.length,
      memories: results.map(compactMemory),
    }
  },
}

/** 汇总 user 类型记忆，形成轻量用户画像。 */
const getUserProfile: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'memory',
    description:
      'Return saved user-profile memories such as preferences, stable facts, and working style.',
  }),
  schema: z.object({}),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 用户画像只取 USER 记忆，避免混入 session/task 临时上下文。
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

/** memory 召回类工具出口。 */
const memoryRecallTools = {
  recall_memory: recallMemory,
  browse_memory: browseMemory,
  lookup_entity: lookupEntity,
  get_user_profile: getUserProfile,
}

export { memoryRecallTools }
