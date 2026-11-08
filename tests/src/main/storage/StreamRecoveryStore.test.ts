import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import type { ChatStreamEvent } from '@velaros/ipc/protocol'

import { StreamRecoveryStore } from '@main/application/state/StreamRecoveryStore'
import { StreamRecoveryFileName } from '@main/domain/rules/StreamingRules'

/** 回合正文快照：当前运行时正文随它整段下发。 */
function text(value: string): ChatStreamEvent {
  return { type: 'notice', kind: 'conversation-text', payload: { text: value } }
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-stream-store-'))
  const errors: unknown[] = []
  const pathOf = (id: string) => join(root, id, 'archive', StreamRecoveryFileName)
  const options = {
    pathOf,
    sessionsRoot: () => root,
    reportError: (error: unknown) => {
      errors.push(error)
    },
    batchDelayMs: 60_000,
  }
  const store = new StreamRecoveryStore(options)
  return {
    root,
    pathOf,
    store,
    options,
    errors,
    dispose: async () => {
      await Promise.allSettled([store.close()])
      await rm(root, { recursive: true, force: true })
    },
  }
}

void test('close drains pending writes without waiting for the batch timer and seals every entry', async () => {
  const f = await fixture()
  try {
    const started = f.store.start('session')
    const delta = f.store.recordEvent('session', text('durable text'))
    const ended = f.store.recordEvent('session', { type: 'end' })
    const closing = f.store.close()
    assert.equal(f.store.close(), closing)
    await assert.rejects(f.store.start('new'))
    await assert.rejects(f.store.recordEvent('session', text('late')))
    await assert.rejects(f.store.recordEvent('session', { type: 'end' }))
    await assert.rejects(f.store.getSnapshots())
    await assert.rejects(f.store.acknowledge('session', 1))
    assert.throws(() => f.store.closeSession('session'))
    await closing
    assert.equal(await started, 0)
    assert.equal((await delta).sequence, 1)
    assert.equal((await ended).sequence, 2)
    const fresh = new StreamRecoveryStore(f.options)
    try {
      const [snapshot] = await fresh.getSnapshots()
      assert.equal(snapshot.isStreaming, false)
      assert.deepEqual(snapshot.items, [
        { kind: 'event', sequence: 1, event: text('durable text') },
        { kind: 'event', sequence: 2, event: { type: 'end' } },
      ])
    } finally {
      await fresh.close()
    }
    assert.deepEqual(f.errors, [])
  } finally {
    await f.dispose()
  }
})

void test('close owns an accepted snapshot discovery and its restart repair', async () => {
  const f = await fixture()
  try {
    const writes = Promise.all([
      f.store.start('session'),
      f.store.recordEvent('session', text('saved')),
    ])
    await f.store.close()
    await writes
    const fresh = new StreamRecoveryStore(f.options)
    const read = fresh.getSnapshots()
    const closing = fresh.close()
    await closing
    const [snapshot] = await read
    assert.equal(snapshot.isStreaming, false)
    assert.equal(snapshot.latestSequence, 2)
    assert.equal(snapshot.items.at(-1)?.kind, 'event')
    const raw = await readFile(f.pathOf('session'), 'utf8')
    const persisted = JSON.parse(raw)
    assert.deepEqual(persisted.items, snapshot.items)
    assert.equal(persisted.items.at(-1).event.payload.code, 'EXECUTION_INTERRUPTED')
  } finally {
    await f.dispose()
  }
})

void test('close waits for accepted acknowledgements to atomically retain the unconfirmed suffix', async () => {
  const f = await fixture()
  try {
    const writes = Promise.all([
      f.store.start('session'),
      f.store.recordEvent('session', text('confirmed')),
      f.store.recordEvent('session', text('unconfirmed')),
      f.store.recordEvent('session', { type: 'end' }),
    ])
    await f.store.flush()
    await writes
    const ack = f.store.acknowledge('session', 1)
    await f.store.close()
    await ack
    const state = JSON.parse(await readFile(f.pathOf('session'), 'utf8'))
    assert.equal(state.acknowledgedSequence, 1)
    assert.deepEqual(
      state.items.map((item: { sequence: number }) => item.sequence),
      [2, 3]
    )
    assert.equal(state.items[0].event.payload.text, 'unconfirmed')
  } finally {
    await f.dispose()
  }
})

void test('producer, receipt and snapshot mutations cannot change the stored event', async () => {
  const f = await fixture()
  try {
    const started = f.store.start('session')
    const payload = { args: { path: 'original' } }
    const written = f.store.recordEvent('session', {
      type: 'notice',
      kind: 'conversation-script',
      payload,
    })
    payload.args.path = 'producer mutation'
    const ended = f.store.recordEvent('session', { type: 'end' })
    await f.store.flush()
    await Promise.all([started, ended])
    const receipt = await written
    assert.equal(receipt.event.type, 'notice')
    if (receipt.event.type === 'notice')
      (receipt.event.payload as typeof payload).args.path = 'receipt mutation'
    const cursors = [{ sessionId: 'session', afterSequence: 0 }]
    const read = f.store.getSnapshots(cursors)
    cursors[0].afterSequence = 2
    const [first] = await read
    const item = first.items[0]
    assert.equal(item.kind, 'event')
    if (item.kind === 'event' && item.event.type === 'notice') {
      const stored = item.event.payload as typeof payload
      assert.equal(stored.args.path, 'original')
      stored.args.path = 'snapshot mutation'
    }
    first.items.length = 0
    const [second] = await f.store.getSnapshots([{ sessionId: 'session' }])
    assert.equal(second.items.length, 2)
    assert.match(JSON.stringify(second.items[0]), /original/u)
    const nextStart = f.store.start('session')
    const appended = f.store.recordEvent('session', text('next batch'))
    const nextEnd = f.store.recordEvent('session', { type: 'end' })
    await f.store.flush()
    await Promise.all([nextStart, appended, nextEnd])
    assert.equal(second.latestSequence, 2)
    assert.equal(second.items.length, 2)
    const [latest] = await f.store.getSnapshots([{ sessionId: 'session' }])
    assert.equal(latest.latestSequence, 4)
    assert.deepEqual(latest.items.slice(0, 2), second.items)
    await f.store.acknowledge('session', 1)
    await f.store.close()
    assert.doesNotMatch(await readFile(f.pathOf('session'), 'utf8'), /mutation/u)
  } finally {
    await f.dispose()
  }
})

void test('an append failure after a durable prefix never publishes the new event', async () => {
  const f = await fixture()
  try {
    const first = Promise.all([
      f.store.start('session'),
      f.store.recordEvent('session', text('durable prefix')),
      f.store.recordEvent('session', { type: 'end' }),
    ])
    await f.store.flush()
    await first
    const path = f.pathOf('session')
    const durable = await readFile(path, 'utf8')
    await rm(path)
    await mkdir(path)
    const failed = f.store.recordEvent('session', text('must not publish'))
    const outcome = Promise.allSettled([failed])
    await assert.rejects(f.store.flush())
    assert.equal((await outcome)[0].status, 'rejected')
    await assert.rejects(f.store.getSnapshots([{ sessionId: 'session' }]))
    await rm(path, { recursive: true })
    await writeFile(path, durable)
    const fresh = new StreamRecoveryStore(f.options)
    try {
      const [snapshot] = await fresh.getSnapshots([{ sessionId: 'session' }])
      assert.equal(snapshot.latestSequence, 2)
      assert.doesNotMatch(JSON.stringify(snapshot.items), /must not publish/u)
    } finally {
      await fresh.close()
    }
  } finally {
    await f.dispose()
  }
})

void test('session deletion shares a receipt, rejects stale writers and keeps the id closed', async () => {
  const f = await fixture()
  try {
    const rejected = Promise.allSettled([
      f.store.start('session'),
      f.store.recordEvent('session', text('pending')),
    ])
    const deleting = f.store.closeSession('session')
    assert.equal(f.store.closeSession('session'), deleting)
    await deleting
    assert.ok((await rejected).every((result) => result.status === 'rejected'))
    await assert.rejects(f.store.start('session'))
    await assert.rejects(f.store.recordEvent('session', text('late')))
    assert.deepEqual(await f.store.getSnapshots([{ sessionId: 'session' }]), [])
    await assert.rejects(readFile(f.pathOf('session')), { code: 'ENOENT' })
    // 删过的 id 在这个进程里不再打开：再删一次也不会把它的日志建回来。
    await f.store.closeSession('session')
    await assert.rejects(f.store.start('session'))
    await assert.rejects(readFile(f.pathOf('session')), { code: 'ENOENT' })
  } finally {
    await f.dispose()
  }
})

void test('one failed journal cannot prevent another lane from draining before close rejects', async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.root, 'blocked'), 'not a directory')
    const failures = Promise.allSettled([
      f.store.start('blocked'),
      f.store.recordEvent('blocked', text('unsaved')),
    ])
    const success = Promise.all([
      f.store.start('healthy'),
      f.store.recordEvent('healthy', text('saved')),
      f.store.recordEvent('healthy', { type: 'end' }),
    ])
    const closing = f.store.close()
    await assert.rejects(closing, AggregateError)
    assert.equal(f.store.close(), closing)
    assert.ok((await failures).every((result) => result.status === 'rejected'))
    assert.equal((await success)[1].sequence, 1)
    assert.match(await readFile(f.pathOf('healthy'), 'utf8'), /saved/u)
    assert.ok(f.errors.length > 0)
  } finally {
    await f.dispose()
  }
})

void test('unknown persisted events reject recovery without rewriting the log', async () => {
  const f = await fixture()
  try {
    const writes = Promise.all([
      f.store.start('session'),
      f.store.recordEvent('session', text('first')),
    ])
    await f.store.close()
    await writes
    const path = f.pathOf('session')
    const bytes = `${
      (await readFile(path, 'utf8')) +
      JSON.stringify({ kind: 'delta', sequence: 2, text: 'obsolete' })
    }\n`
    await writeFile(path, bytes)
    const fresh = new StreamRecoveryStore(f.options)
    try {
      await assert.rejects(fresh.getSnapshots(), { code: 'STORAGE_READ_FAILED' })
    } finally {
      await assert.rejects(fresh.close(), AggregateError)
    }
    assert.equal(await readFile(path, 'utf8'), bytes)
  } finally {
    await f.dispose()
  }
})

void test('non-current or malformed events in a recovery header are rejected', async () => {
  const f = await fixture()
  try {
    for (const [index, item] of [
      { kind: 'retired', sequence: 1 },
      { kind: 'delta', sequence: 1, text: 'obsolete' },
      {
        kind: 'event',
        sequence: 1,
        event: { type: 'state', payload: { kind: 'done', message: 42 } },
      },
    ].entries()) {
      const id = `invalid-${index}`
      const path = f.pathOf(id)
      await mkdir(dirname(path), { recursive: true })
      const bytes = `${JSON.stringify({
        version: 1,
        sourceSessionId: id,
        latestSequence: 1,
        acknowledgedSequence: 0,
        isStreaming: false,
        items: [item],
      })}\n`
      await writeFile(path, bytes)
      await assert.rejects(f.store.getSnapshots([{ sessionId: id }]), {
        code: 'STORAGE_READ_FAILED',
      })
      assert.equal(await readFile(path, 'utf8'), bytes)
    }
  } finally {
    await f.dispose()
  }
})
