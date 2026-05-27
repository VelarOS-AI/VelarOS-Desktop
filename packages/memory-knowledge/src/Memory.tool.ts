import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type {
  MemoryKind,
  MemoryRecord,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { MemoryReadCapability, MemoryWriteCapability } from './Capabilities'
import type { VelaTool } from './Types'
import { AutoMergeCandidateLimit, AutoMergeConfidenceThreshold, applyMemoryScopeMetadata, buildMemorySearchQuery, buildMergedMemoryInput, buildSessionMemoryMetadata, calculateOverlapScore, calculateTagOverlapScore, compactRelatedMemory, containsComparableText, ensureMemoryScopeCompatible, extractMemoryTokens, findAutoMergeCandidate, getActiveWorkspaceRoot, memoryKindSchema, mergeMemoryContent, mergeMemoryMetadata, mergeMemorySummary, mergeUniqueStrings, normalizeMemoryKeyText, normalizeMemoryMatchText, readStringMetadata, resolveMemoryMergeDecision, resolveSaveMemoryScope, resolveSearchMemoryScope, scoreMemoryMergeCandidate, shouldDefaultWorkspaceScopeForKind, shouldDefaultWorkspaceScopeForSearch } from './MemoryTools'
import type { ArchiveMemoryInput, MemoryMergeDecision, MemoryScope, MemoryToolContext, SaveMemoryInput, SearchMemoriesInput } from './MemoryTools'

const saveMemory: VelaTool<SaveMemoryInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description: '保存可长期复用的信息到记忆。',
    suitable: ['需要保存稳定用户偏好、项目事实、决策、纠错或任务上下文。'],
    forbidden: ['不要保存无意义寒暄、一次性填充内容或未经确认的临时猜测。'],
    protocol: ['保存前先考虑是否已有同主题记忆；找到候选时传 mergeWithMemoryId 合并。'],
    usage: ['传 kind、title 和 content；项目或任务记忆按需传 workspaceRoot、taskKey。'],
    examples: ['保存项目决策：save_memory({ kind: "project", title: "API auth decision", content: "..." })。'],
    notes: ['未传 mergeWithMemoryId 时也会自动查找高置信候选，减少重复记忆。'],
  }),
  schema: z.object({
    kind: memoryKindSchema.describe(
      parameterDescription({
        description: '记忆类型。',
        values: [
          'session：当前会话相关记忆。',
          'user：稳定用户偏好或个人事实。',
          'project：项目级事实或决策。',
          'task：项目内具体任务上下文。',
        ],
      })
    ),
    title: z.string().min(1).describe(
      parameterDescription({
        description: '记忆的简短标题。',
      })
    ),
    summary: z.string().optional().describe(
      parameterDescription({
        description: '可选的简明摘要。',
      })
    ),
    content: z.string().min(1).describe(
      parameterDescription({
        description: '需要持久化保存的完整内容。',
      })
    ),
    source: z.string().optional().describe(
      parameterDescription({
        description: '可选来源。',
        notes: ['例如 chat 或 user request。'],
      })
    ),
    tags: z.array(z.string()).optional().describe(
      parameterDescription({
        description: '便于后续检索的可选标签。',
      })
    ),
    metadata: z.record(z.string(), z.unknown()).optional().describe(
      parameterDescription({
        description: '可选的结构化元数据。',
      })
    ),
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选的项目工作区根目录。',
          notes: ['session、project、task 记忆省略时默认使用当前激活工作区。'],
        })
      ),
    taskKey: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选任务键。',
          usage: ['用于把同一项目内的任务记忆限定到具体任务主题。'],
        })
      ),
    mergeWithMemoryId: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '要合并更新的已有记忆 id。',
          usage: ['如果 search_memories 已找到同主题记忆，传入该 id。'],
        })
      ),
    upsertByTitle: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '是否按相同 kind 和 title 合并更新。',
          notes: ['兼容旧流程，默认 false。'],
        })
      ),
  }),
  permissions: ['memory:write'],
  capabilities: MemoryWriteCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scope = resolveSaveMemoryScope(input, ctx)
    const metadata = applyMemoryScopeMetadata(
      buildSessionMemoryMetadata(input.metadata, ctx.sessionId),
      scope
    )
    const { decision, candidates, searched } = await resolveMemoryMergeDecision(input, ctx, scope)

    const memoryInput = decision
      ? buildMergedMemoryInput(input, decision.existing, metadata, ctx.sessionId)
      : {
          kind: input.kind,
          title: input.title,
          summary: input.summary,
          content: input.content,
          source: input.source,
          tags: input.tags,
          metadata,
        }

    const memory = await ctx.memory.upsertMemory(memoryInput)

    return {
      saved: true,
      action: decision?.action ?? 'created',
      searchedBeforeWrite: searched,
      mergedMemoryId: toNullable(decision?.existing.id),
      mergeReason: toNullable(decision?.reason),
      mergeConfidence: toNullable(decision?.confidence),
      relatedCandidates: candidates.slice(0, 3).map(compactRelatedMemory),
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      memory,
    }
  },
}

const searchMemories: VelaTool<SearchMemoriesInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description: '按语义和文本相关性搜索已保存记忆。',
    suitable: ['答案可能已在记忆里，或保存前需要查找同主题记忆。'],
    forbidden: ['不要在未搜索记忆时重复询问用户已保存的信息。'],
    usage: ['传 query；按需用 kinds、workspaceRoot、taskKey 或 createdAfter 缩小范围。'],
    examples: ['搜索项目事实：search_memories({ query: "auth decision", kinds: ["project"], limit: 5 })。'],
    notes: ['只检索 project/task 且省略 workspaceRoot 时会默认使用当前激活工作区。'],
  }),
  schema: z.object({
    query: z.string().min(1).describe(
      parameterDescription({
        description: '描述要召回记忆的搜索语句。',
      })
    ),
    kinds: z.array(memoryKindSchema).optional().describe(
      parameterDescription({
        description: '用于限制范围的可选记忆类型。',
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
        description: '返回结果的最大数量。',
      })
    ),
    workspaceRoot: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选项目工作区根目录。',
          usage: ['用于只召回该项目范围内的 project、task 或 session 记忆。'],
        })
      ),
    taskKey: z.string().optional().describe(
      parameterDescription({
        description: '可选任务键。',
        usage: ['用于只召回同一任务主题的记忆。'],
      })
    ),
    createdAfter: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '可选的创建时间下限。',
          usage: ['传 ISO 8601 日期字符串，只返回此时间之后创建的记忆。'],
          notes: ['例如 2025-01-01。'],
        })
      ),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ query, kinds, limit, createdAfter, workspaceRoot, taskKey }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // createdAfter 用毫秒时间戳传给 memory 层；非法日期视为未设置过滤。
    const createdAfterMs = optionalWhenLazy(createdAfter, () => new Date(createdAfter as string).getTime())
    const scope = resolveSearchMemoryScope({ kinds, workspaceRoot, taskKey }, ctx)
    const results = await ctx.memory.searchMemories(query, {
      kinds,
      limit,
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
      createdAfter: optionalWhen(!(Number.isNaN(createdAfterMs)), createdAfterMs),
    })
    return {
      count: results.length,
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      results,
    }
  },
}

const getMemory: VelaTool<{ id: string }> = {
  description: toolDescription({
    categoryId: 'memory',
    description: '按精确 id 获取单条记忆。',
    suitable: ['search_memories 返回候选后，需要读取完整记录。'],
    forbidden: ['不要用它搜索未知记忆；搜索用 search_memories。'],
    usage: ['传精确 id。'],
    examples: ['读取记忆：get_memory({ id: "mem_123" })。'],
    notes: ['已归档记忆不可见。'],
  }),
  schema: z.object({
    id: z.string().min(1).describe(
      parameterDescription({
        description: '精确的记忆 id。',
      })
    ),
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async ({ id }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 精确读取用于补全 search_memories 返回的候选详情。
    const memory = await ctx.memory.getMemory(id)
    if (memory.archived) {
      throw new Error('该记忆已归档，模型不可见；如需恢复或真删除，请让用户在记忆管理页面处理。')
    }
    return { memory }
  },
}

const archiveMemory: VelaTool<ArchiveMemoryInput> = {
  description: toolDescription({
    categoryId: 'memory',
    description: '归档一条记忆。',
    suitable: ['需要让某条记忆对模型默认不可见。'],
    forbidden: ['不要把归档描述成真删除。'],
    usage: ['传记忆 id；可传 reason 说明本次归档原因。'],
    examples: ['归档过期记忆：archive_memory({ id: "mem_123", reason: "outdated" })。'],
    notes: ['归档是软删除；真正删除只能由用户在记忆管理页面执行。'],
  }),
  schema: z.object({
    id: z.string().min(1).describe(
      parameterDescription({
        description: '要归档的记忆 id。',
      })
    ),
    reason: z.string().max(500).optional().describe(
      parameterDescription({
        description: '可选归档原因。',
        notes: ['仅用于本次工具结果说明。'],
      })
    ),
  }),
  permissions: ['memory:write'],
  capabilities: MemoryWriteCapability,
  isConcurrencySafe: () => false,
  execute: async ({ id, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memory = await ctx.memory.setMemoryArchived(id, true)
    return {
      archived: true,
      softDelete: true,
      reason: toNullable(reason),
      message:
        '记忆已归档。归档是软删除：该记忆默认不可见，也不会参与搜索、召回、画像或自动上下文；真正删除需要用户在记忆管理页面手动执行。',
      memory,
    }
  },
}

/** memory 类别公开工具集合。 */
const memoryTools = {
  save_memory: saveMemory,
  search_memories: searchMemories,
  get_memory: getMemory,
  archive_memory: archiveMemory,
}
export { memoryTools }
