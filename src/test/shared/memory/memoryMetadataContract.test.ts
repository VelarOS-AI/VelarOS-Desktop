/**
 * @test-meta
 * title: 元数据契约
 * summary: 共享 · 记忆：验证元数据契约的核心行为与回归场景。
 * area: shared
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createDefaultMemoryPromotionMeta,
  normalizeMemoryPromotionMetaForWrite,
  parseMemoryPromotionMeta,
  withMemoryPromotionMetadata,
} from '@velaros/core/memory/memoryMetadataContract'

import { MemoryPromotionStates } from '@velaros/core/constants/storage'

test('parseMemoryPromotionMeta returns null for missing or invalid blocks', () => {
  assert.equal(parseMemoryPromotionMeta(undefined), null)
  assert.equal(parseMemoryPromotionMeta({}), null)
  assert.equal(parseMemoryPromotionMeta({ memoryPromotion: 'x' }), null)
  assert.equal(
    parseMemoryPromotionMeta({ memoryPromotion: { schemaVersion: 2, state: 'none' } }),
    null
  )
})

test('parseMemoryPromotionMeta accepts valid none and linked shapes', () => {
  assert.deepEqual(
    parseMemoryPromotionMeta({
      memoryPromotion: {
        schemaVersion: 1,
        state: 'none',
        knowledgeDocumentIds: [],
      },
    }),
    {
      schemaVersion: 1,
      state: MemoryPromotionStates.NONE,
      knowledgeDocumentIds: [],
    }
  )

  assert.deepEqual(
    parseMemoryPromotionMeta({
      memoryPromotion: {
        schemaVersion: 1,
        state: 'linked',
        knowledgeDocumentIds: ['kn-1', 'kn-2'],
        workspaceRoot: '/repo',
        updatedAt: 12,
        note: 'synced',
      },
    }),
    {
      schemaVersion: 1,
      state: MemoryPromotionStates.LINKED,
      knowledgeDocumentIds: ['kn-1', 'kn-2'],
      workspaceRoot: '/repo',
      updatedAt: 12,
      note: 'synced',
    }
  )
})

test('parseMemoryPromotionMeta rejects state/document rules', () => {
  assert.equal(
    parseMemoryPromotionMeta({
      memoryPromotion: { schemaVersion: 1, state: 'linked', knowledgeDocumentIds: [] },
    }),
    null
  )
  assert.equal(
    parseMemoryPromotionMeta({
      memoryPromotion: { schemaVersion: 1, state: 'none', knowledgeDocumentIds: ['x'] },
    }),
    null
  )
})

test('withMemoryPromotionMetadata merges normalized promotion', () => {
  const next = withMemoryPromotionMetadata(
    { workspaceRoot: '/w', other: 1 },
    {
      schemaVersion: 1,
      state: MemoryPromotionStates.CANDIDATE,
      knowledgeDocumentIds: [],
      updatedAt: 99,
    }
  )
  assert.equal(next.other, 1)
  assert.equal(next.workspaceRoot, '/w')
  assert.deepEqual(next.memoryPromotion, {
    schemaVersion: 1,
    state: MemoryPromotionStates.CANDIDATE,
    knowledgeDocumentIds: [],
    updatedAt: 99,
  })
})

test('normalizeMemoryPromotionMetaForWrite dedupes document ids', () => {
  const normalized = normalizeMemoryPromotionMetaForWrite({
    schemaVersion: 1,
    state: MemoryPromotionStates.LINKED,
    knowledgeDocumentIds: [' a ', 'a', 'b'],
  })
  assert.deepEqual(normalized.knowledgeDocumentIds, ['a', 'b'])
})

test('createDefaultMemoryPromotionMeta is stable none', () => {
  assert.deepEqual(createDefaultMemoryPromotionMeta(), {
    schemaVersion: 1,
    state: MemoryPromotionStates.NONE,
    knowledgeDocumentIds: [],
  })
})
