import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Field, FixedSizeList, Float32, Float64, Schema, Utf8 } from 'apache-arrow'
import * as lancedb from '@lancedb/lancedb'
import '../../../../shared/extensions'
import { MemoryVectorHelper } from '../../../../main/storage/memory/utils/MemoryVectorHelper'
import {
  buildBooleanArchivedSchema,
  hasBooleanArchivedField,
  normalizeArchivedRows,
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

test('MemoryVectorSchemaHelper rewrites legacy archived floats into bool rows and bitmap indexes', async () => {
  const databasePath = mkdtempSync(join(tmpdir(), 'vela-memory-vector-'))

  try {
    const connection = await lancedb.connect(databasePath)
    const legacySchema = new Schema([
      new Field('chunk_id', new Utf8(), true),
      new Field('memory_id', new Utf8(), true),
      new Field('kind', new Utf8(), true),
      new Field('archived', new Float64(), true),
      new Field('chunk_index', new Float64(), true),
      new Field('content', new Utf8(), true),
      new Field('updated_at', new Float64(), true),
      new Field(
        'vector',
        new FixedSizeList(3, new Field('item', new Float32(), true)),
        true,
      ),
    ])

    const legacyRows = [
      {
        chunk_id: 'chunk-1',
        memory_id: 'memory-1',
        kind: 'knowledge',
        archived: 0,
        chunk_index: 0,
        content: 'keep me searchable',
        updated_at: 1,
        vector: [1, 0, 0],
      },
      {
        chunk_id: 'chunk-2',
        memory_id: 'memory-2',
        kind: 'knowledge',
        archived: 1,
        chunk_index: 0,
        content: 'hide me from active search',
        updated_at: 2,
        vector: [1, 0, 0],
      },
    ]

    const legacyTable = await connection.createTable('memory_chunks', legacyRows, {
      schema: legacySchema,
    })
    const currentSchema = await legacyTable.schema()
    assert.equal(hasBooleanArchivedField(currentSchema), false)

    const migratedRows = normalizeArchivedRows(await legacyTable.query().toArray())
    const migratedSchema = buildBooleanArchivedSchema(currentSchema)

    assert.ok(migratedRows.every((row) => Array.isArray(row.vector)))

    legacyTable.close()

    const migratedTable = await connection.createTable('memory_chunks', migratedRows, {
      mode: 'overwrite',
      schema: migratedSchema,
    })
    await migratedTable.createIndex('archived', {
      config: lancedb.Index.bitmap(),
      replace: false,
      waitTimeoutSeconds: 30,
    })

    const helper = new MemoryVectorHelper()
    const activeRows = await migratedTable
      .query()
      .where(helper.buildSearchWhereClause({}))
      .toArray()
    const indices = await migratedTable.listIndices()
    const nextSchema = await migratedTable.schema()

    assert.equal(hasBooleanArchivedField(nextSchema), true)
    assert.deepEqual(
      migratedRows.map((row) => [row.memory_id, row.archived]).sort(),
      [
        ['memory-1', false],
        ['memory-2', true],
      ],
    )
    assert.deepEqual(activeRows.map((row) => row.memory_id), ['memory-1'])
    assert.deepEqual(
      indices.map((index) => [index.columns[0], index.indexType]),
      [['archived', 'Bitmap']],
    )

    migratedTable.close()
    connection.close()
  } finally {
    rmSync(databasePath, { recursive: true, force: true })
  }
})
