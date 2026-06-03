/**
 * @test-meta
 * title: FilePersistence
 * summary: 共享工具：验证原子文件写入在并发保存场景下不会复用临时文件。
 * area: shared
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { writeTextFileAtomically } from '@velaros/core/utils/FilePersistence'

test('writeTextFileAtomically lets concurrent writes to one target settle without tmp collisions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-file-persistence-'))
  const filePath = join(directory, 'chat-state-v1.json')
  const payloads = Array.from({ length: 100 }, (_, index) =>
    JSON.stringify({
      index,
      body: 'x'.repeat(200_000),
    })
  )

  try {
    const results = await Promise.allSettled(
      payloads.map((payload) => writeTextFileAtomically(filePath, payload))
    )
    const failures = results.filter((result) => result.status === 'rejected')

    assert.deepEqual(
      failures,
      [],
      failures.map((failure) => String(failure.reason)).join('\n')
    )

    const finalContent = await readFile(filePath, 'utf-8')
    assert.ok(payloads.includes(finalContent))

    const leftoverFiles = await readdir(directory)
    assert.deepEqual(
      leftoverFiles.filter((fileName) => fileName.includes('.tmp')),
      []
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
