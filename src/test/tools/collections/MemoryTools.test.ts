/**
 * @test-meta
 * title: 记忆工具
 * summary: 工具 · 集合工具集合：记忆工具的模式定义、执行与返回格式。
 * area: tools
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryKinds, MemoryMatchTypes } from '@velaros/core/constants/storage'
import type { MemoryRecord, MemorySearchResult, MemoryUpsertInput } from '@velaros/core/types'
import { AutoMergeCandidateLimit, memoryTools } from '@velaros/memory'

function createMemoryRecord(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.now()

  return {
    id: 'memory-1',
    kind: MemoryKinds.PREFERENCE,
    title: '用户偏好：回答风格',
    summary: '用户喜欢简洁回答。',
    content: '用户喜欢简洁回答。',
    source: 'chat',
    tags: ['style'],
    metadata: {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: 'openai',
    embeddingModel: 'text-embedding-3-small',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    ...overrides,
  }
}

function createSearchResult(
  memory: MemoryRecord,
  overrides: Partial<MemorySearchResult> = {}
): MemorySearchResult {
  return {
    ...memory,
    score: 0.94,
    matchType: MemoryMatchTypes.TEXT,
    snippet: memory.summary,
    ...overrides,
  }
}

function createSavedRecord(input: MemoryUpsertInput): MemoryRecord {
  return createMemoryRecord({
    id: input.id ?? 'new-memory',
    kind: input.kind,
    title: input.title,
    summary: input.summary ?? '',
    content: input.content,
    source: input.source ?? '',
    tags: input.tags ?? [],
    metadata: input.metadata ?? {},
  })
}

function createToolContext(
  memory: Record<string, unknown>,
  activeWorkspaceRoot = '/work/project-a'
) {
  return {
    abortSignal: new AbortController().signal,
    sessionId: 'session-1',
    memoryScope: `project:${activeWorkspaceRoot}`,
    memory,
    system: {
      getOverview: () => ({
        activeWorkspaceRoot,
      }),
    },
  } as any
}

test('save_memory searches and auto-merges a high-confidence related memory', async () => {
  const existing = createMemoryRecord()
  const searchQueries: string[] = []
  const upserts: MemoryUpsertInput[] = []
  const ctx = createToolContext({
    searchMemories: async (query: string) => {
      searchQueries.push(query)
      return [createSearchResult(existing)]
    },
    listMemories: async () => [],
    getMemory: async () => existing,
    upsertMemory: async (input: MemoryUpsertInput) => {
      upserts.push(input)
      return createSavedRecord(input)
    },
  })

  const result = (await memoryTools.save_memory.execute(
    {
      kind: MemoryKinds.PREFERENCE,
      title: '用户偏好：回答风格',
      summary: '用户喜欢先给结论，并保持回答简洁。',
      content: '用户希望回答先给结论，再补充必要细节。',
      tags: ['style', 'concise'],
    },
    ctx
  )) as {
    action: string
    searchedBeforeWrite: boolean
    mergedMemoryId: Nullable<string>
    relatedCandidates: Array<{ id: string }>
  }

  assert.equal(searchQueries.length, 1)
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0]?.id, existing.id)
  assert.match(upserts[0]?.content ?? '', /用户喜欢简洁回答/)
  assert.match(upserts[0]?.content ?? '', /用户希望回答先给结论/)
  assert.deepEqual(upserts[0]?.tags, ['style', 'concise'])
  assert.equal(result.action, 'merged')
  assert.equal(result.searchedBeforeWrite, true)
  assert.equal(result.mergedMemoryId, existing.id)
  assert.equal(result.relatedCandidates[0]?.id, existing.id)
})

test('save_memory merges the explicit memory selected from prior search', async () => {
  const existing = createMemoryRecord({
    id: 'user-style-memory',
    metadata: { sourceSessionId: 'original-session' },
  })
  let searchCount = 0
  const upserts: MemoryUpsertInput[] = []
  const ctx = createToolContext({
    searchMemories: async () => {
      searchCount += 1
      return []
    },
    listMemories: async () => [],
    getMemory: async (id: string) => {
      assert.equal(id, existing.id)
      return existing
    },
    upsertMemory: async (input: MemoryUpsertInput) => {
      upserts.push(input)
      return createSavedRecord(input)
    },
  })

  const result = (await memoryTools.save_memory.execute(
    {
      kind: MemoryKinds.PREFERENCE,
      title: '用户偏好：回答风格',
      summary: '用户偏好高密度、少铺垫的回答。',
      content: '用户不喜欢泛泛的开场白，倾向于直接进入可执行结论。',
      tags: ['style'],
      mergeWithMemoryId: existing.id,
    },
    ctx
  )) as {
    action: string
    searchedBeforeWrite: boolean
    mergeReason: Nullable<string>
  }

  assert.equal(upserts[0]?.id, existing.id)
  assert.equal(upserts[0]?.metadata?.sourceSessionId, 'original-session')
  assert.equal(upserts[0]?.metadata?.lastMergedSessionId, 'session-1')
  assert.equal(searchCount, 1)
  assert.equal(result.action, 'merged')
  assert.equal(result.searchedBeforeWrite, true)
  assert.equal(result.mergeReason, 'explicit-merge-id')
})

test('save_memory creates a new memory only after duplicate search finds no candidate', async () => {
  const upserts: MemoryUpsertInput[] = []
  const ctx = createToolContext({
    searchMemories: async () => [],
    listMemories: async () => [],
    getMemory: async () => {
      throw new Error('getMemory should not be called')
    },
    upsertMemory: async (input: MemoryUpsertInput) => {
      upserts.push(input)
      return createSavedRecord(input)
    },
  })

  const result = (await memoryTools.save_memory.execute(
    {
      kind: MemoryKinds.FACT,
      title: '项目事实：默认包管理器',
      summary: '项目使用 bun 执行脚本。',
      content: '这个项目的 packageManager 是 bun，验证命令应优先使用 bun run。',
      tags: ['project', 'tooling'],
    },
    ctx
  )) as {
    action: string
    searchedBeforeWrite: boolean
    mergedMemoryId: Nullable<string>
  }

  assert.equal(upserts.length, 1)
  assert.equal(upserts[0]?.id, undefined)
  assert.equal(upserts[0]?.metadata?.workspaceRoot, '/work/project-a')
  assert.equal(result.action, 'created')
  assert.equal(result.searchedBeforeWrite, true)
  assert.equal(result.mergedMemoryId, null)
})

test('save_memory stamps source session and workspace root metadata for project memory', async () => {
  const upserts: MemoryUpsertInput[] = []
  const ctx = createToolContext(
    {
      searchMemories: async () => [],
      listMemories: async () => [],
      getMemory: async () => {
        throw new Error('getMemory should not be called')
      },
      upsertMemory: async (input: MemoryUpsertInput) => {
        upserts.push(input)
        return createSavedRecord(input)
      },
    },
    '/work/project-a'
  )

  await memoryTools.save_memory.execute(
    {
      kind: MemoryKinds.FACT,
      title: '项目事实：上下文隔离',
      content: '项目记忆按 workspaceRoot 跨会话共享。',
    },
    ctx
  )

  // 空间作用域：project 记忆盖 scope=project:<root>（跨会话按 repo 共享），并保留来源会话与 workspaceRoot。
  assert.equal(upserts[0]?.metadata?.scope, 'project:/work/project-a')
  assert.equal(upserts[0]?.metadata?.sourceSessionId, 'session-1')
  assert.equal(upserts[0]?.metadata?.workspaceRoot, '/work/project-a')
  assert.equal(upserts[0]?.metadata?.workspaceContextId, undefined)
})

test('save_memory scopes project memory lookup to the active workspace by default', async () => {
  const searchOptions: unknown[] = []
  const upserts: MemoryUpsertInput[] = []
  const ctx = createToolContext({
    searchMemories: async (_query: string, options: unknown) => {
      searchOptions.push(options)
      return []
    },
    listMemories: async () => [],
    getMemory: async () => {
      throw new Error('getMemory should not be called')
    },
    upsertMemory: async (input: MemoryUpsertInput) => {
      upserts.push(input)
      return createSavedRecord(input)
    },
  })

  const result = (await memoryTools.save_memory.execute(
    {
      kind: MemoryKinds.FACT,
      title: '任务决策：记忆区域自治',
      summary: '任务记忆按项目工作区隔离。',
      content: '检索和合并 task/project 记忆时默认限制到当前激活 workspaceRoot。',
      taskKey: 'memory-autonomy',
    },
    ctx
  )) as {
    workspaceRoot: Nullable<string>
    taskKey: Nullable<string>
  }

  assert.deepEqual(searchOptions[0], {
    kinds: [MemoryKinds.FACT],
    limit: AutoMergeCandidateLimit,
    workspaceRoot: '/work/project-a',
    taskKey: 'memory-autonomy',
  })
  assert.equal(upserts[0]?.metadata?.workspaceRoot, '/work/project-a')
  assert.equal(upserts[0]?.metadata?.taskKey, 'memory-autonomy')
  assert.equal(result.workspaceRoot, '/work/project-a')
  assert.equal(result.taskKey, 'memory-autonomy')
})

test('search_memories defaults project and task recall to the active workspace', async () => {
  const searchOptions: unknown[] = []
  const ctx = createToolContext({
    searchMemories: async (_query: string, options: unknown) => {
      searchOptions.push(options)
      return []
    },
  })

  const result = (await memoryTools.search_memories.execute(
    {
      query: '区域自治',
      kinds: [MemoryKinds.FACT, MemoryKinds.FACT],
      taskKey: 'memory-autonomy',
      limit: 3,
    },
    ctx
  )) as {
    workspaceRoot: Nullable<string>
    taskKey: Nullable<string>
  }

  assert.deepEqual(searchOptions[0], {
    kinds: [MemoryKinds.FACT, MemoryKinds.FACT],
    limit: 3,
    workspaceRoot: '/work/project-a',
    taskKey: 'memory-autonomy',
    createdAfter: undefined,
  })
  assert.equal(result.workspaceRoot, '/work/project-a')
  assert.equal(result.taskKey, 'memory-autonomy')
})

test('search_memories absorbs browse entity lookup and user profile recall modes', async () => {
  const projectMemory = createMemoryRecord({
    id: 'project-memory',
    kind: MemoryKinds.FACT,
    title: 'VelarOS auth',
    summary: 'VelarOS auth decision.',
    content: 'VelarOS uses the shared auth gateway.',
  })
  const userMemory = createMemoryRecord({
    id: 'user-memory',
    kind: MemoryKinds.PREFERENCE,
    title: '用户偏好',
    summary: '用户喜欢先给结论。',
    content: '用户喜欢先给结论，再补充细节。',
  })
  const searchCalls: Array<{ query: string; options: unknown }> = []
  const listCalls: unknown[] = []
  const ctx = createToolContext({
    searchMemories: async (query: string, options: unknown) => {
      searchCalls.push({ query, options })
      return [createSearchResult(projectMemory)]
    },
    listMemories: async (options: unknown) => {
      listCalls.push(options)
      return options && typeof options === 'object' && (options as any).kinds?.includes(MemoryKinds.PREFERENCE)
        ? [userMemory]
        : [projectMemory]
    },
  })

  assert.equal(
    memoryTools.search_memories.schema.safeParse({
      mode: 'browse',
      kind: MemoryKinds.FACT,
      limit: 5,
    }).success,
    true
  )
  assert.equal(
    memoryTools.search_memories.schema.safeParse({
      mode: 'entity',
      entityName: 'VelarOS',
      entityType: 'project',
    }).success,
    true
  )
  assert.equal(memoryTools.search_memories.schema.safeParse({ mode: 'profile' }).success, true)

  const browse = (await memoryTools.search_memories.execute(
    {
      mode: 'browse',
      kind: MemoryKinds.FACT,
      limit: 5,
    } as any,
    ctx
  )) as { mode: string; memories: Array<{ id: string }> }
  const entity = (await memoryTools.search_memories.execute(
    {
      mode: 'entity',
      entityName: 'VelarOS',
      entityType: 'project',
      limit: 4,
    } as any,
    ctx
  )) as { mode: string; results: Array<{ id: string }> }
  const profile = (await memoryTools.search_memories.execute(
    {
      mode: 'profile',
    } as any,
    ctx
  )) as { mode: string; profile: string; memories: Array<{ id: string }> }

  assert.equal(browse.mode, 'browse')
  assert.deepEqual(listCalls[0], {
    kinds: [MemoryKinds.FACT],
    limit: 5,
    workspaceRoot: '/work/project-a',
    taskKey: undefined,
  })
  assert.equal(browse.memories[0]?.id, projectMemory.id)

  assert.equal(entity.mode, 'entity')
  assert.deepEqual(searchCalls[0], {
    query: 'project VelarOS',
    options: {
      limit: 4,
      workspaceRoot: undefined,
      taskKey: undefined,
    },
  })
  assert.equal(entity.results[0]?.id, projectMemory.id)

  assert.equal(profile.mode, 'profile')
  assert.deepEqual(listCalls[1], { kinds: [MemoryKinds.PREFERENCE, MemoryKinds.FEEDBACK], limit: 20 })
  assert.match(profile.profile, /先给结论/)
  assert.equal(profile.memories[0]?.id, userMemory.id)
})

test('save_memory accepts feedback/reference kinds and keeps them globally scoped', async () => {
  for (const kind of [MemoryKinds.FEEDBACK, MemoryKinds.REFERENCE] as const) {
    const searchOptions: unknown[] = []
    const upserts: MemoryUpsertInput[] = []
    const ctx = createToolContext({
      searchMemories: async (_query: string, options: unknown) => {
        searchOptions.push(options)
        return []
      },
      listMemories: async () => [],
      getMemory: async () => {
        throw new Error('getMemory should not be called')
      },
      upsertMemory: async (input: MemoryUpsertInput) => {
        upserts.push(input)
        return createSavedRecord(input)
      },
    })

    assert.equal(memoryTools.save_memory.schema.safeParse({ kind, title: 't', content: 'c' }).success, true)

    const result = (await memoryTools.save_memory.execute(
      { kind, title: `标题-${kind}`, content: `内容-${kind}` },
      ctx
    )) as { action: string; workspaceRoot: Nullable<string> }

    // feedback/reference 与 user 一样是全局记忆，保存/查重不应默认绑定到当前工作区。
    assert.equal((searchOptions[0] as { workspaceRoot?: string })?.workspaceRoot, undefined)
    assert.equal(upserts[0]?.kind, kind)
    assert.equal(upserts[0]?.metadata?.workspaceRoot, undefined)
    assert.equal(result.action, 'created')
    assert.equal(result.workspaceRoot, null)
  }
})

test('search_memories accepts feedback/reference kind filters', async () => {
  assert.equal(
    memoryTools.search_memories.schema.safeParse({
      query: '该怎么写测试',
      kinds: [MemoryKinds.FEEDBACK, MemoryKinds.REFERENCE],
    }).success,
    true
  )
  assert.equal(
    memoryTools.search_memories.schema.safeParse({
      mode: 'browse',
      kind: MemoryKinds.FEEDBACK,
    }).success,
    true
  )
})

test('archive_memory soft-deletes a memory without exposing hard delete', async () => {
  const archived = createMemoryRecord({ archived: true })
  const archiveCalls: Array<{ id: string; archived: boolean }> = []
  const ctx = createToolContext({
    setMemoryArchived: async (id: string, value: boolean) => {
      archiveCalls.push({ id, archived: value })
      return archived
    },
  })

  const result = (await memoryTools.archive_memory.execute(
    {
      id: archived.id,
      reason: '重复记忆',
    },
    ctx
  )) as {
    archived: boolean
    softDelete: boolean
    memory: MemoryRecord
  }

  assert.equal(archiveCalls.length, 1)
  assert.deepEqual(archiveCalls[0], { id: archived.id, archived: true })
  assert.equal(result.archived, true)
  assert.equal(result.softDelete, true)
  assert.equal(result.memory.archived, true)
  assert.equal((memoryTools as any).delete_memory, undefined)
})

test('get_memory hides archived memories from model tools', async () => {
  const archived = createMemoryRecord({ archived: true })
  const ctx = createToolContext({
    getMemory: async () => archived,
  })

  await assert.rejects(
    () => memoryTools.get_memory.execute({ id: archived.id }, ctx),
    /已归档/
  )
})
