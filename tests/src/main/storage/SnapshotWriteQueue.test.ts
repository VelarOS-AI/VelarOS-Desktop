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

void test('close drains an active reader but refuses its response and queued readers before new IO', async () => {
  const queue = createSnapshotWriteQueue()
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const reading = queue.read('session', async () => {
    entered.resolve()
    await release.promise
    return 'the admitted root'
  })
  const interrupted = assert.rejects(reading, { code: 'STORAGE_RESOURCE_CLOSED' })
  await entered.promise
  let queuedReadStarted = false
  const queued = queue.read('session', async () => {
    queuedReadStarted = true
    return 'must not read'
  })
  const rejected = assert.rejects(queued, { code: 'STORAGE_RESOURCE_CLOSED' })
  let closed = false
  const closing = queue.close('session').then(() => {
    closed = true
  })
  assert.equal(queue.isDeleted('session'), false)
  await queue.run('other', async () => {})
  assert.equal(closed, false)
  release.resolve()
  await Promise.all([interrupted, rejected, closing])
  assert.equal(queuedReadStarted, false)
  assert.equal(queue.isDeleted('session'), false)
  await assert.rejects(
    queue.read('session', async () => 'late'),
    { code: 'STORAGE_RESOURCE_CLOSED' }
  )
})
