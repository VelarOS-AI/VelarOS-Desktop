import { strict as assert } from 'node:assert'

import { test } from 'bun:test'

import { CodingContextCoordinator } from '@velaros/agent-runtime'
import type { MemoryRecord } from '@velaros/core/types'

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

function createCoordinator(options: {
  taskPathHints?: string[]
  symbolHints?: string[]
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
      rankSessionMemories: (memories: MemoryRecord[]) => memories,
    } as never,
    {
      getMemory: async (id: string) => {
        bump('getMemory')
        return createMemory(id)
      },
      searchMemories: async () => {
        bump('searchMemories')
        return [createMemory('session:1')]
      },
      upsertMemory: async () => null,
    },
    {
      searchKnowledge: async () => {
        bump('searchKnowledge')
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
      developerContext: 'self-iteration-workbench',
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
      developerContext: 'self-iteration-workbench',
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
})
