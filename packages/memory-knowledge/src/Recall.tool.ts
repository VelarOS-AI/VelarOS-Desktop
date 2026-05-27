import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryKind, MemoryRecord, MemorySearchResult } from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { MemoryReadCapability } from './Capabilities'
import type { VelaTool } from './Types'
import { compactMemory, memoryKindSchema, resolveMemoryRecallScope, shouldDefaultWorkspaceScope } from './RecallTools'
import type { BrowseMemoryInput, LookupEntityInput, MemoryRecallInput, MemoryRecallScope, RichMemoryRecord } from './RecallTools'

/** 按语义查询召回相关记忆。 */
const recallMemory: VelaTool<MemoryRecallInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description: '召回可能相关的已保存记忆。',
    suitable: ['需要按当前任务语义召回记忆，并保留 score、snippet 等搜索信息。'],
    forbidden: ['不要用它保存或修改记忆。'],
    usage: ['传 query；按需传 kinds、workspaceRoot、taskKey 和 limit。'],
    examples: ['召回偏好：recall_memory({ query: "user coding preferences", kinds: ["user"] })。'],
    notes: ['这是面向 rich-output 的记忆搜索别名。'],
  }),
  schema: z.object({
    query: z.string().min(1).max(500).describe(
      parameterDescription({
        description: '要从记忆中召回的内容。',
      })
    ),
    kinds: z.array(memoryKindSchema).max(4).optional().describe(
      parameterDescription({
        description: '可选的记忆类型过滤。',
        values: [
          'session：会话记忆。',
          'user：用户记忆。',
          'project：项目记忆。',
          'task：任务记忆。',
        ],
      })
    ),
    limit: z.number().int().positive().max(20).optional().describe(
      parameterDescription({
        description: '最多返回多少条记忆。',
      })
    ),
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选项目工作区根目录。',
          usage: ['用于 project/task 范围召回。'],
        })
      ),
    taskKey: z.string().optional().describe(
      parameterDescription({
        description: '可选任务键。',
        usage: ['用于 task 范围召回。'],
      })
    ),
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
    description: '按类型浏览最近保存的记忆。',
    suitable: ['需要不用语义 query 直接查看近期记忆。'],
    forbidden: ['不要用它做相关性搜索；搜索用 recall_memory 或 search_memories。'],
    usage: ['可传 kind、limit、workspaceRoot 或 taskKey。'],
    examples: ['浏览项目记忆：browse_memory({ kind: "project", limit: 10 })。'],
    notes: ['kind 为空时浏览所有类型。'],
  }),
  schema: z.object({
    kind: memoryKindSchema.optional().describe(
      parameterDescription({
        description: '可选的记忆类型。',
        values: [
          'session：会话记忆。',
          'user：用户记忆。',
          'project：项目记忆。',
          'task：任务记忆。',
        ],
      })
    ),
    limit: z.number().int().positive().max(50).optional().describe(
      parameterDescription({
        description: '最多返回多少条记忆。',
      })
    ),
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选项目工作区根目录。',
          usage: ['用于 project/task 范围浏览。'],
        })
      ),
    taskKey: z.string().optional().describe(
      parameterDescription({
        description: '可选任务键。',
        usage: ['用于 task 范围浏览。'],
      })
    ),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ kind, limit, workspaceRoot, taskKey }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const kinds = optionalWhenLazy(kind, () => [kind!])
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
    description: '按实体名查找相关记忆。',
    suitable: ['需要查找人物、项目、产品、组织或其他命名实体的已保存信息。'],
    forbidden: ['不要用它保存新的实体信息。'],
    usage: ['传 name；可用 entity_type 提示实体类别。'],
    examples: ['查项目记忆：lookup_entity({ name: "VelarOS", entity_type: "project" })。'],
    notes: ['entity_type 只作为搜索提示，不是结构化过滤。'],
  }),
  schema: z.object({
    name: z.string().min(1).max(200).describe(
      parameterDescription({
        description: '要查找的实体名称。',
      })
    ),
    entity_type: z.string().min(1).max(80).optional().describe(
      parameterDescription({
        description: '可选实体类型提示。',
      })
    ),
    limit: z.number().int().positive().max(20).optional().describe(
      parameterDescription({
        description: '最多返回多少条记忆。',
      })
    ),
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选项目工作区根目录。',
          usage: ['查找项目范围实体时使用。'],
        })
      ),
    taskKey: z.string().optional().describe(
      parameterDescription({
        description: '可选任务键。',
        usage: ['查找任务范围实体时使用。'],
      })
    ),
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
    description: '返回已保存的用户画像记忆。',
    suitable: ['需要读取用户偏好、稳定事实或工作风格。'],
    forbidden: ['不要用它读取项目或任务上下文。'],
    usage: ['无需参数。'],
    examples: ['读取用户画像：get_user_profile({})。'],
    notes: ['只汇总 user 类型记忆。'],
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
