/**
 * @test-meta
 * title: 编码上下文协调器
 * summary: 主进程 · 智能体：验证编码上下文协调器的核心行为与回归场景。
 * area: main
 */
import { strict as assert } from 'node:assert'

import { test } from 'bun:test'

import { CodingContextCoordinator } from '@velaros/agent-runtime'
import type { MemoryRecord, MemorySearchResult } from '@velaros/core/types'

function createMemory(id: string): MemoryRecord {
  return {
    id,
    kind: 'session',
    title: id,
    summary: 'memory',
    content: 'memory',
    source: 'agent:coding-session',
    tags: [],
    metadata: { workspaceRoot: '/repo' },
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: '',
    embeddingProvider: '',
    embeddingModel: '',
    archived: false,
    createdAt: 1779321600000,
    updatedAt: 1779321600000,
    lastAccessedAt: 1779321600000,
  }
}

function createSearchMemory(id: string, score = 0.1): MemorySearchResult {
  return {
    ...createMemory(id),
    score,
    matchType: 'text',
    snippet: `snippet:${id}`,
  }
}

function createCoordinator(options: {
  taskPathHints?: string[]
  symbolHints?: string[]
  memorySearchResults?: MemorySearchResult[]
  counters: Record<string, number>
}): CodingContextCoordinator {
  const counters = options.counters
  const bump = (key: string): void => {
    counters[key] = (counters[key] ?? 0) + 1
  }

  return new CodingContextCoordinator(
    {
      getProjectMemoryId: () => 'project:/repo',
      getTaskMemoryId: () => 'task:/repo:test',
      getTaskPathHints: () => options.taskPathHints ?? [],
      getTaskSymbolHints: () => options.symbolHints ?? [],
      buildRecallQuery: () => 'recall query',
      rankSessionMemories: <TMemory extends MemoryRecord>(memories: TMemory[]) => memories,
    } as any,
    {
      getMemory: async (id: string) => {
        bump('getMemory')
        return createMemory(id)
      },
      searchMemories: async (_query, searchOptions) => {
        bump('searchMemories')
        bump(`searchMemoriesLimit:${searchOptions.limit ?? 'none'}`)
        return options.memorySearchResults ?? [createSearchMemory('session:1')]
      },
    },
    {
      searchKnowledge: async (_query, searchOptions) => {
        bump('searchKnowledge')
        bump(`searchKnowledgeLimit:${searchOptions.limit ?? 'none'}`)
        return []
      },
    },
    {
      getRootPath: () => '/repo',
      listChangedFiles: async () => {
        bump('listChangedFiles')
        return []
      },
      getKernel: async () => {
        bump('getKernel')
        return {
          search: async () => {
            bump('kernelSearch')
            return { hits: [{ path: 'src/foo.ts' }] }
          },
        }
      },
      suggestVerification: async () => {
        bump('suggestVerification')
        return { goal: 'quick', suggestions: [] }
      },
    }
  )
}

test('CodingContextCoordinator skips deep recall for internal lightweight tasks', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({ counters })

  const signals = await coordinator.collectSignals(
    [{ role: 'user', content: '发个任务试试看，只读探针，不要修改文件。' }],
    {
      maxSteps: 1,
      developerContext: 'dev-workbench',
    }
  )

  assert.ok(signals)
  assert.equal(signals.projectMemory, null)
  assert.equal(signals.taskMemory, null)
  assert.equal(signals.knowledgeHits.length, 0)
  assert.equal(signals.codeKnowledgeHits.length, 0)
  assert.equal(signals.recentSessions.length, 0)
  assert.equal(counters.getMemory ?? 0, 0)
  assert.equal(counters.getKernel ?? 0, 0)
  assert.equal(counters.searchMemories ?? 0, 0)
  assert.equal(counters.searchKnowledge ?? 0, 0)
})

test('CodingContextCoordinator skips semantic recall for trivial chat input', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({ counters })

  const signals = await coordinator.collectSignals([{ role: 'user', content: '你好' }], {
    maxSteps: 12,
  })

  assert.ok(signals)
  assert.equal(signals.projectMemory, null)
  assert.equal(signals.taskMemory, null)
  assert.equal(signals.knowledgeHits.length, 0)
  assert.equal(signals.codeKnowledgeHits.length, 0)
  assert.equal(signals.recentSessions.length, 0)
  assert.equal(counters.searchMemories ?? 0, 0)
  assert.equal(counters.searchKnowledge ?? 0, 0)
})

test('CodingContextCoordinator disables recall for fast thinking depth', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({
    counters,
    taskPathHints: ['src/foo.ts'],
    symbolHints: ['Foo'],
  })

  const signals = await coordinator.collectSignals(
    [{ role: 'user', content: '结合之前的记忆，分析 src/foo.ts 的复杂问题。' }],
    {
      maxSteps: 12,
      thinkingDepth: 'fast',
    }
  )

  assert.ok(signals)
  assert.equal(signals.projectMemory, null)
  assert.equal(signals.taskMemory, null)
  assert.equal(signals.structuralPaths.length, 0)
  assert.equal(signals.knowledgeHits.length, 0)
  assert.equal(signals.codeKnowledgeHits.length, 0)
  assert.equal(signals.recentSessions.length, 0)
  assert.equal(counters.getMemory ?? 0, 0)
  assert.equal(counters.getKernel ?? 0, 0)
  assert.equal(counters.searchMemories ?? 0, 0)
  assert.equal(counters.searchKnowledge ?? 0, 0)
})

test('CodingContextCoordinator uses scoped recall for small path-bound tasks', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({
    counters,
    taskPathHints: ['src/foo.ts'],
    symbolHints: ['Foo'],
  })

  const signals = await coordinator.collectSignals(
    [{ role: 'user', content: '看一下 src/foo.ts 的状态，先不要修改。' }],
    { maxSteps: 4 }
  )

  assert.ok(signals)
  assert.ok(signals.projectMemory)
  assert.ok(signals.taskMemory)
  assert.deepEqual(signals.structuralPaths, ['src/foo.ts'])
  assert.equal(signals.knowledgeHits.length, 0)
  assert.equal(signals.codeKnowledgeHits.length, 0)
  assert.equal(signals.recentSessions.length, 0)
  assert.equal(counters.getMemory, 2)
  assert.equal(counters.getKernel, 1)
  assert.equal(counters.searchMemories ?? 0, 0)
  assert.equal(counters.searchKnowledge ?? 0, 0)
})

test('CodingContextCoordinator scopes internal small-budget tasks without semantic recall', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({ counters })

  const signals = await coordinator.collectSignals(
    [{ role: 'user', content: '确认内部 AI 链路是否能启动。' }],
    {
      maxSteps: 4,
      developerContext: 'dev-workbench',
    }
  )

  assert.ok(signals)
  assert.ok(signals.projectMemory)
  assert.ok(signals.taskMemory)
  assert.equal(signals.knowledgeHits.length, 0)
  assert.equal(signals.codeKnowledgeHits.length, 0)
  assert.equal(signals.recentSessions.length, 0)
  assert.equal(counters.getMemory, 2)
  assert.equal(counters.getKernel ?? 0, 0)
  assert.equal(counters.searchMemories ?? 0, 0)
  assert.equal(counters.searchKnowledge ?? 0, 0)
})

test('CodingContextCoordinator keeps deep recall when the prompt asks for memory', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({
    counters,
    taskPathHints: ['src/foo.ts'],
    symbolHints: ['Foo'],
  })

  await coordinator.collectSignals(
    [{ role: 'user', content: '结合上次的记忆，继续排查 src/foo.ts。' }],
    { maxSteps: 1 }
  )

  assert.equal(counters.getMemory, 2)
  assert.equal(counters.getKernel, 1)
  assert.equal(counters.searchMemories, 1)
  assert.equal(counters.searchKnowledge, 2)
  assert.equal(counters['searchMemoriesLimit:8'], 1)
  assert.equal(counters['searchKnowledgeLimit:6'], 1)
  assert.equal(counters['searchKnowledgeLimit:7'], 1)
})

test('CodingContextCoordinator promotes recall for deep thinking depth', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({ counters })

  await coordinator.collectSignals(
    [
      {
        role: 'user',
        content: '请实现按钮状态文案调整，并保持现有交互一致。这个任务只涉及普通功能实现。',
      },
    ],
    {
      maxSteps: 12,
      thinkingDepth: 'deep',
    }
  )

  assert.equal(counters.getMemory, 2)
  assert.equal(counters.searchMemories, 1)
  assert.equal(counters.searchKnowledge, 2)
  assert.equal(counters['searchMemoriesLimit:8'], 1)
  assert.equal(counters['searchKnowledgeLimit:6'], 1)
  assert.equal(counters['searchKnowledgeLimit:7'], 1)
})

test('CodingContextCoordinator filters weak session memories after semantic recall', async () => {
  const counters: Record<string, number> = {}
  const coordinator = createCoordinator({
    counters,
    memorySearchResults: [
      createSearchMemory('session:weak', 0.001),
      createSearchMemory('session:strong', 0.2),
    ],
  })

  const signals = await coordinator.collectSignals(
    [{ role: 'user', content: '排查当前项目的复杂问题。' }],
    {
      maxSteps: 12,
    }
  )

  assert.ok(signals)
  assert.deepEqual(
    signals.recentSessions.map((memory) => memory.id),
    ['session:strong']
  )
})
