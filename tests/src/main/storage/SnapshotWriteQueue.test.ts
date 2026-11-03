import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/velaros/core/error'

import { createSnapshotWriteQueue } from '../../../../src/main/infrastructure/storage/SnapshotWriteQueue'

void test('close drains staged work before deletion and rejects late writes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'snapshot-close-'))
  const queue = createSnapshotWriteQueue()
  let release!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const ready = new Promise<void>((resolve) => {
    entered = resolve
  })
  let afterCommit = false
  try {
    const pending = queue.run('a', async (batch) => {
      await batch.stageJson(join(directory, 'snapshot.json'), { value: 'stale' })
      batch.afterCommit(() => {
        afterCommit = true
      })
      entered()
      await gate
    })
    await ready
    let drained = false
    const closing = queue.close('a').then(() => {
      drained = true
    })
    await queue.run('b', async () => {})
    assert.equal(drained, false)
    release()
    assert.equal(await pending, false)
    await closing
    assert.deepEqual(await readdir(directory), [])
    assert.equal(afterCommit, false)
    assert.equal(
      await queue.run('a', async () => {
        assert.fail('must not prepare')
      }),
      false
    )
    const closed = (error: unknown) =>
      error instanceof AppError && error.code === 'STORAGE_RESOURCE_CLOSED'
    assert.throws(() => queue.runSync('a', () => {}), closed)
  } finally {
    release()
    await rm(directory, { recursive: true, force: true })
  }
})
