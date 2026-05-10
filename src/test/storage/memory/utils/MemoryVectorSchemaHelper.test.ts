import assert from 'node:assert/strict'
import { test } from 'bun:test'
import '../../../../shared/extensions'
import { MemoryVectorHelper } from '../../../../main/storage/memory/utils/MemoryVectorHelper'
import {
  findSingleColumnIndex,
  isMatchingScalarIndexType,
} from '../../../../main/storage/memory/utils/MemoryVectorSchemaHelper'

test('MemoryVectorHelper builds bool-based active search filters', () => {
  const helper = new MemoryVectorHelper()

  assert.equal(helper.buildSearchWhereClause({}), 'archived = false')
  assert.equal(
    helper.buildSearchWhereClause({
      kinds: ['knowledge'],
      memoryIds: ['memory-1'],
    }),
    "archived = false AND kind IN ('knowledge') AND memory_id IN ('memory-1')",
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
