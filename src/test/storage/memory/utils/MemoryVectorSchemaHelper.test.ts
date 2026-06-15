/**
 * @test-meta
 * title: 记忆模式辅助逻辑
 * summary: 持久化 · 记忆持久化：记忆模式辅助逻辑的读写、路径与存储契约。
 * area: storage
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildVectorStoreStats,
  findSingleColumnIndex,
  isMatchingScalarIndexType,
  MemoryVectorQuery,
} from '@velaros/memory'

test('MemoryVectorQuery builds bool-based active search filters', () => {
  const helper = new MemoryVectorQuery()

  assert.equal(helper.buildSearchWhereClause({}), 'archived = false')
  assert.equal(
    helper.buildSearchWhereClause({
      kinds: ['project'],
      memoryIds: ['memory-1'],
    }),
    "archived = false AND kind IN ('project') AND memory_id IN ('memory-1')",
  )
})

test('MemoryVectorSchemaHelper matches current scalar index descriptors', () => {
  const indices = [
    { name: 'idx_memory_id', indexType: 'BTree', columns: ['memory_id'] },
    { name: 'idx_archived', indexType: 'Bitmap', columns: ['archived'] },
    { name: 'idx_composite', indexType: 'BTree', columns: ['kind', 'archived'] },
  ]

  assert.deepEqual(findSingleColumnIndex(indices, 'archived'), indices[1])
  assert.equal(findSingleColumnIndex(indices, 'kind'), null)
  assert.equal(isMatchingScalarIndexType('BTree', 'btree'), true)
  assert.equal(isMatchingScalarIndexType('Bitmap', 'bitmap'), true)
  assert.equal(isMatchingScalarIndexType('BTree', 'bitmap'), false)
})

test('shared vector stats helper maps LanceDB index descriptors', () => {
  const stats = buildVectorStoreStats({
    path: '/tmp/lance',
    tableName: 'memory_chunks',
    rowCount: 12,
    dimensions: 1536,
    indices: [
      { name: 'idx_memory_id', indexType: 'BTree', columns: ['memory_id'] },
      { name: 'idx_vector', indexType: 'IvfPq', columns: ['vector'] },
    ],
  })

  assert.deepEqual(stats, {
    path: '/tmp/lance',
    tableName: 'memory_chunks',
    rowCount: 12,
    dimensions: 1536,
    indices: [
      { name: 'idx_memory_id', type: 'BTree', columns: ['memory_id'] },
      { name: 'idx_vector', type: 'IvfPq', columns: ['vector'] },
    ],
  })
})
