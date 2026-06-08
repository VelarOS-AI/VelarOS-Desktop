/**
 * @test-meta
 * title: 记忆维护服务
 * summary: 领域 · 记忆：验证记忆维护服务的核心行为与回归场景。
 * area: domain
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryMaintenance } from '@velaros/memory-knowledge'

import { MemoryConfig } from '@velaros/core/constants/storage'
import type { MemoryRecord } from '@velaros/core/types'

function createMemoryRecord(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const now = Date.now()

  return {
    id: 'memory-1',
    kind: 'session',
    title: '记忆',
    summary: '摘要',
    content: '内容',
    source: 'agent:coding-session',
    tags: [],
    metadata: {},
    indexStatus: 'ready',
    indexError: '',
    chunkCount: 1,
    indexTextHash: 'hash',
    embeddingProvider: 'openai',
    embeddingModel: 'text-embedding-3-small',
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastAccessedAt: now,
    ...overrides,
  }
}

test('runStartupMaintenance archives stale coding session memories in batch order', async () => {
  const now = Date.now()
  let receivedSource = ''
  let receivedCutoff = 0
  let receivedLimit = 0
  const archivedIds: string[] = []

  const repository = {
    listStaleSessionMemories: (source: string, cutoffTimestamp: number, limit: number) => {
      receivedSource = source
      receivedCutoff = cutoffTimestamp
      receivedLimit = limit

      return [
        createMemoryRecord({ id: 'stale-1' }),
        createMemoryRecord({ id: 'stale-2' }),
      ]
    },
  } as const

  const memoryMutationService = {
    setMemoryArchived: async (memoryId: string, archived: boolean) => {
      assert.equal(archived, true)
      archivedIds.push(memoryId)
    },
  } as const

  const service = new MemoryMaintenance(
    repository as any,
    memoryMutationService as any,
    {} as any,
    {} as any,
  )

  const result = await service.runStartupMaintenance(now)

  assert.equal(receivedSource, 'agent:coding-session')
  assert.equal(
    receivedCutoff,
    now - (MemoryConfig.SESSION_AUTO_ARCHIVE_DAYS * 24 * 60 * 60 * 1000),
  )
  assert.equal(receivedLimit, MemoryConfig.SESSION_AUTO_ARCHIVE_BATCH_LIMIT)
  assert.deepEqual(archivedIds, ['stale-1', 'stale-2'])
  assert.deepEqual(result, {
    archivedSessionMemories: 2,
    failedArchives: 0,
  })
})

test('runStartupMaintenance reports archive failures without aborting the batch', async () => {
  const archivedIds: string[] = []

  const repository = {
    listStaleSessionMemories: () => [
      createMemoryRecord({ id: 'stale-1' }),
      createMemoryRecord({ id: 'stale-2' }),
    ],
  } as const

  const memoryMutationService = {
    setMemoryArchived: async (memoryId: string) => {
      if (memoryId === 'stale-1') {
        archivedIds.push(memoryId)
        return
      }

      throw new Error('archive failed')
    },
  } as const

  const service = new MemoryMaintenance(
    repository as any,
    memoryMutationService as any,
    {} as any,
    {} as any,
  )

  const result = await service.runStartupMaintenance(Date.now())

  assert.deepEqual(archivedIds, ['stale-1'])
  assert.deepEqual(result, {
    archivedSessionMemories: 1,
    failedArchives: 1,
  })
})
