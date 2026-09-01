import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cwd } from 'node:process'
import { describe, test } from 'node:test'

import { loadOptionalLanceDb } from '../../../../../src/main/knowledge/LanceDbPlatformAdapter'

void describe('optional LanceDB platform adapter', () => {
  void test('keeps the vector layer empty when the plugin is not installed', async () => {
    const originalCwd = cwd()
    const isolatedCwd = await mkdtemp(join(tmpdir(), 'velaros-optional-lancedb-'))
    process.chdir(isolatedCwd)
    try {
      const lanceDb = await loadOptionalLanceDb()
      const connection = await lanceDb.connect(join(isolatedCwd, 'vectors'))

      assert.deepEqual(await connection.tableNames(), [])
      await assert.rejects(
        connection.createTable('knowledge', []),
        /LanceDB 向量插件尚未安装或未启用/u
      )
      connection.close()
    } finally {
      process.chdir(originalCwd)
      await rm(isolatedCwd, { recursive: true, force: true })
    }
  })
})
