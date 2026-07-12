import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import {
  GLOBAL_MEMORY_SCOPE,
  isGlobalMemoryKind,
  SYSTEM_MEMORY_SCOPE,
} from '@velaros/core/memory/memoryScope'
import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'

import { MemoryReadCapability, MemoryWriteCapability } from '../../Capabilities'
import { defineMemoryTool } from '../../Types'

import { compactMemory, compactRelatedMemory } from './format'
import { buildMergedMemoryInput, resolveMemoryMergeDecision } from './merge'
import type { ArchiveMemoryInput, SaveMemoryInput, SearchMemoriesInput } from './schema'
import { memoryKindSchema } from './schema'
import {
  applyMemoryScopeMetadata,
  buildSessionMemoryMetadata,
  resolveSaveMemoryScope,
  resolveSearchMemoryScope,
} from './scope'

const saveMemory = defineMemoryTool<SaveMemoryInput>({
  name: 'save_memory',
  role: 'memory',
  category: 'memory',
  summary: '保存可长期复用的信息到记忆。',
  suitable: ['需要保存稳定用户偏好、项目事实、决策、对你工作方式的反馈、外部资源指针或任务上下文。'],
  forbidden: [
    '不要保存无意义寒暄、一次性填充内容或未经确认的临时猜测。',
    '不要保存可从代码、git 历史或 CLAUDE.md 派生的信息（代码结构、架构、过往修复、文件布局）——这些用 grep/git 就能查到。',
    '不要把只在当前会话有用的信息写进记忆：拆解步骤/进度用 tasks，方案对齐用 plan，记忆只留对未来会话仍有价值的内容。',
  ],
  protocol: [
    '保存前先用 search_memories 查是否已有同主题记忆；找到候选时传 mergeWithMemoryId 合并，避免重复记忆。',
    '按主题语义组织，而非按时间顺序堆叠；保持 title 与 content 同步，发现过时就更新或归档。',
    'feedback 记忆要写清 Why（为什么这样要求）与 How to apply（以后如何执行），而不只是结论。',
  ],
  usage: ['传 kind、title 和 content；作用域由当前空间自动决定，无需手动指定，可选 taskKey 做聚类。'],
  examples: [
    // 项目/任务/会话中的客观事实、决策、结论都用 fact；作用域按当前空间自动归集。
    {
      kind: 'fact',
      title: 'API auth decision',
      content: '统一用短期 JWT + 刷新令牌；登录走 /auth/session，令牌存 httpOnly cookie。',
    },
    // 稳定用户偏好
    {
      kind: 'preference',
      title: '偏好简洁中文回复',
      content: '用户偏好简短中文回答，先给结论再给理由，不要冗长铺垫。',
    },
    // 工作方式反馈：写清 Why 与 How to apply
    {
      kind: 'feedback',
      title: '改动前先跑测试',
      content:
        '用户要求改代码前先运行相关测试确认基线。\nWhy：避免把已存在的失败误当成本次改动引入。\nHow to apply：编辑前先跑一次目标测试，记录结果，改完再对比。',
      tags: ['workflow', 'testing'],
    },
    // 外部资源指针
    {
      kind: 'reference',
      title: '部署面板',
      content: '生产部署状态看板：https://dash.example.com/deploys',
      source: 'user request',
    },
    // 合并更新已有记忆：先 search_memories 拿到 id，再传 mergeWithMemoryId
    {
      kind: 'fact',
      title: 'API auth decision',
      content: '补充：刷新令牌有效期 30 天，轮换后旧令牌立即失效。',
      mergeWithMemoryId: 'mem_123',
    },
    // 可复用的操作流程/配方用 procedure；日常任务可带 taskKey 聚类。
    {
      kind: 'procedure',
      title: '迁移脚本执行步骤',
      content: '先跑 users 表迁移，再处理 orders 表外键顺序；每步后校验行数。',
      taskKey: 'db-migration',
    },
  ],
  notes: ['未传 mergeWithMemoryId 时也会自动查找高置信候选，减少重复记忆。'],
  schema: z.object({
    kind: memoryKindSchema.describe(
      parameterDescription({
        description: '记忆类型。',
        values: [
          'session：当前会话相关记忆。',
          'user：稳定用户偏好或个人事实（用户是谁、角色、长期偏好）。',
          'project：项目级事实或决策。',
          'task：项目内具体任务上下文。',
          'feedback：用户对你工作方式的纠正或确认（含 Why 与 How to apply），用于指导以后的行为。',
          'reference：指向外部资源的指针（dashboard、ticket、文档、URL 等）。',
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
    const scope = await resolveSaveMemoryScope(input, ctx)
    // 空间作用域：全局类型统一归 global，其余盖当前空间实体 scope（缺省 system 池）。
    const scopeId = isGlobalMemoryKind(input.kind)
      ? GLOBAL_MEMORY_SCOPE
      : ctx.memoryScope?.trim() || SYSTEM_MEMORY_SCOPE
    const metadata = {
      ...applyMemoryScopeMetadata(
        buildSessionMemoryMetadata(input.metadata, ctx.sessionId, ctx.sessionLineage),
        scope
      ),
      scope: scopeId,
    }
    const { decision, candidates, searched } = await resolveMemoryMergeDecision(input, ctx, scope)

    const memoryInput = decision
      ? buildMergedMemoryInput(
          {
            kind: input.kind,
            title: input.title,
            summary: input.summary,
            content: input.content,
            source: input.source,
            tags: input.tags,
            metadata,
          },
          decision.existing,
          decision
        )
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
})

const searchMemories = defineMemoryTool<SearchMemoriesInput>({
  name: 'search_memories',
  role: 'memory',
  category: 'memory',
  summary: '统一搜索、浏览、实体查找和用户画像记忆。',
  suitable: ['答案可能已在记忆里，或保存前需要查找同主题记忆。', '需要浏览近期记忆、查实体或读取用户偏好画像。'],
  forbidden: ['不要在未搜索记忆时重复询问用户已保存的信息。'],
  usage: ['语义搜索传 query；浏览传 mode=browse；实体查找传 mode=entity + entityName；用户画像传 mode=profile。'],
  examples: [
    { query: "auth decision", kinds: ["fact"], limit: 5 },
    { mode: "browse", kind: "fact", limit: 10 },
    { mode: "entity", entityName: "VelarOS", entityType: "project" },
    { mode: "profile" },
  ],
  notes: ['检索 fact/procedure 且省略 workspaceRoot 时默认使用当前激活工作区作用域。'],
  schema: z.object({
    mode: z
      .enum(['search', 'browse', 'entity', 'profile'])
      .optional()
      .describe(
        parameterDescription({
          description: '记忆查询模式。',
          values: [
            'search：按 query 做语义和文本搜索。',
            'browse：不传语义 query，按类型浏览近期记忆。',
            'entity：按实体名查找相关记忆。',
            'profile：读取 user 与 feedback 记忆形成用户与协作画像。',
          ],
          notes: ['默认根据参数推断：有 entityName 用 entity；有 query 用 search；否则 browse。'],
        })
      ),
    query: z.string().min(1).max(500).optional().describe(
      parameterDescription({
        description: '描述要召回记忆的搜索语句。',
        notes: ['search 模式必填；browse/profile 模式不需要。'],
      })
    ),
    kind: memoryKindSchema.optional().describe(
      parameterDescription({
        description: '用于 browse 的单个记忆类型过滤。',
        values: [
          'session：会话记忆。',
          'user：用户记忆。',
          'project：项目记忆。',
          'task：任务记忆。',
          'feedback：工作方式反馈记忆。',
          'reference：外部资源指针记忆。',
        ],
      })
    ),
    kinds: z.array(memoryKindSchema).optional().describe(
      parameterDescription({
        description: '用于 search 的可选记忆类型过滤。',
        values: [
          'session：会话记忆。',
          'user：用户记忆。',
          'project：项目记忆。',
          'task：任务记忆。',
          'feedback：工作方式反馈记忆。',
          'reference：外部资源指针记忆。',
        ],
      })
    ),
    entityName: z.string().min(1).max(200).optional().describe(
      parameterDescription({
        description: 'entity 模式要查找的实体名称。',
      })
    ),
    entityType: z.string().min(1).max(80).optional().describe(
      parameterDescription({
        description: 'entity 模式的可选实体类型提示。',
        notes: ['只作为搜索 query 的提示，不是结构化过滤。'],
      })
    ),
    limit: z
      .number()
      .transform((value) => Math.min(50, Math.max(1, Math.round(value))))
      .optional()
      .describe(
        parameterDescription({
          description: '返回结果的最大数量。',
          notes: ['上限 50，超出自动钳制。'],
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
  }).superRefine((input, refinementContext) => {
    const mode = input.mode ?? (input.entityName ? 'entity' : input.query ? 'search' : 'browse')
    if (mode === 'search' && !input.query?.trim()) {
      refinementContext.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['query'],
        message: 'search 模式必须提供 query。',
      })
    }
    if (mode === 'entity' && !input.entityName?.trim()) {
      refinementContext.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['entityName'],
        message: 'entity 模式必须提供 entityName。',
      })
    }
  }),
  permissions: ['memory:read'],
  capabilities: MemoryReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const mode = input.mode ?? (input.entityName ? 'entity' : input.query ? 'search' : 'browse')

    if (mode === 'profile') {
      const memories = await ctx.memory.listMemories({
        kinds: [MemoryKinds.PREFERENCE, MemoryKinds.FEEDBACK],
        limit: 20,
      })
      return {
        mode,
        count: memories.length,
        profile: memories
          .map((memory) => memory.summary || memory.content || memory.title)
          .filter((value) => !value.isBlank)
          .join('\n'),
        memories: memories.map(compactMemory),
      }
    }

    if (mode === 'browse') {
      const kinds = input.kinds ?? optionalWhenLazy(input.kind, () => [input.kind!])
      const scope = await resolveSearchMemoryScope(
        { kinds, workspaceRoot: input.workspaceRoot, taskKey: input.taskKey },
        ctx
      )
      const memories = await ctx.memory.listMemories({
        kinds,
        limit: input.limit ?? 20,
        workspaceRoot: scope.workspaceRoot,
        taskKey: scope.taskKey,
      })
      return {
        mode,
        workspaceRoot: toNullable(scope.workspaceRoot),
        taskKey: toNullable(scope.taskKey),
        count: memories.length,
        memories: memories.map(compactMemory),
      }
    }

    if (mode === 'entity') {
      const scope = await resolveSearchMemoryScope(
        { workspaceRoot: input.workspaceRoot, taskKey: input.taskKey },
        ctx
      )
      const entityName = input.entityName!.trim()
      const entityType = input.entityType?.trim()
      const query = [entityType, entityName].filter(Boolean).join(' ')
      const results = await ctx.memory.searchMemories(query, {
        limit: input.limit ?? 8,
        workspaceRoot: scope.workspaceRoot,
        taskKey: scope.taskKey,
      })
      return {
        mode,
        entity: entityName,
        entityType: toNullable(entityType),
        workspaceRoot: toNullable(scope.workspaceRoot),
        taskKey: toNullable(scope.taskKey),
        count: results.length,
        results,
      }
    }

    const { query, kinds, limit, createdAfter, workspaceRoot, taskKey } = input
    // createdAfter 用毫秒时间戳传给 memory 层；非法日期视为未设置过滤。
    const createdAfterMs = optionalWhenLazy(createdAfter, () => new Date(createdAfter as string).getTime())
    const scope = await resolveSearchMemoryScope({ kinds, workspaceRoot, taskKey }, ctx)
    const results = await ctx.memory.searchMemories(query!.trim(), {
      kinds,
      limit,
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
      createdAfter: optionalWhen(!(Number.isNaN(createdAfterMs)), createdAfterMs),
    })
    return {
      mode: 'search',
      query: query!.trim(),
      count: results.length,
      workspaceRoot: toNullable(scope.workspaceRoot),
      taskKey: toNullable(scope.taskKey),
      memories: results.map(compactMemory),
      results,
    }
  },
})

const getMemory = defineMemoryTool<{ id: string }>({
  name: 'get_memory',
  role: 'memory',
  category: 'memory',
  summary: '按精确 id 获取单条记忆。',
  suitable: ['search_memories 返回候选后，需要读取完整记录。'],
  forbidden: ['不要用它搜索未知记忆；搜索用 search_memories。'],
  usage: ['传精确 id。'],
  examples: [{ id: "mem_123" }],
  notes: ['已归档记忆不可见。'],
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
})

const archiveMemory = defineMemoryTool<ArchiveMemoryInput>({
  name: 'archive_memory',
  role: 'memory',
  category: 'memory',
  summary: '归档一条记忆。',
  suitable: ['需要让某条记忆对模型默认不可见。'],
  forbidden: ['不要把归档描述成真删除。'],
  usage: ['传记忆 id；可传 reason 说明本次归档原因。'],
  examples: [{ id: "mem_123", reason: "outdated" }],
  notes: ['归档是软删除；真正删除只能由用户在记忆管理页面执行。'],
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
})

/** memory 类别公开工具集合。 */
const memoryTools = {
  save_memory: saveMemory,
  search_memories: searchMemories,
  get_memory: getMemory,
  archive_memory: archiveMemory,
}
export { memoryTools }
