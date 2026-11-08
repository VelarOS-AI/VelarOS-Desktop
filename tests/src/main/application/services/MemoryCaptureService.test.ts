// 使用真实记忆库与原子账本验证重启、重试、删除、账号和开关边界。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'
import { createMemoryStore, type MemoryStoreApi } from '@velaros-ai/velaros/memory'

import {
  type MemoryCaptureOptions,
  MemoryCaptureService,
} from '@main/application/services/MemoryCaptureService'
import type { MemoryCaptureState, MemoryExtraction } from '@main/domain/rules/MemoryCaptureRules'
import { MemoryCaptureStore } from '@main/infrastructure/storage/MemoryCaptureStore'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

interface Fixture {
  service: MemoryCaptureService
  options: MemoryCaptureOptions
  path: string
  memories: MemoryStoreApi
  state: { enabled: boolean; account: string; generation: number; now: number }
}

function candidate(quote: string, id = 'reply-style'): MemoryExtraction {
  return {
    summary: '用户要求答复先给结论；下一步继续验证。',
    memories: [
      {
        id,
        type: 'feedback',
        title: '回复方式',
        description: '回复时先给结论',
        content: '用户偏好先给结论。',
        evidence: { quote },
      },
    ],
  }
}

async function fixture(
  extract: MemoryCaptureOptions['extract'] = async () => candidate('任务归档材料')
): Promise<Fixture> {
  const root = await mkdtemp(join(tmpdir(), 'desktop-memory-capture-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const state = { enabled: true, account: 'account-a', generation: 0, now: 1_800_000_000_000 }
  const path = join(root, 'capture.json')
  const memories = createMemoryStore({ root: join(root, 'memories') })
  const options: MemoryCaptureOptions = {
    store: new MemoryCaptureStore(path),
    memories,
    enabled: () => state.enabled,
    account: () => state.account,
    assertAccess: () => {
      const generation = state.generation
      return () => {
        if (generation !== state.generation) throw new AppError('AUTH', 'Session changed')
      }
    },
    now: () => state.now,
    extract,
  }
  const service = new MemoryCaptureService(options)
  cleanups.push(() => service.close())
  return { service, options, path, memories, state }
}

function task(id = 'message-1', completedTurns = 16) {
  return {
    sessionId: 'session-a',
    taskId: id,
    after: 0,
    through: 20,
    completedTurns,
    inputs: [],
    dataDir: '/archive',
    messageId: `answer:${id}`,
  }
}

async function enqueue(f: Fixture, id = 'message-1'): Promise<void> {
  const source = task(id)
  const capture = await f.service.bind('project:a', 'session-a')
  await capture({ task: source })
  await f.service.acknowledgeTask('session-a', [source.messageId])
  f.state.now += 3000
}

test('durable input survives restart, produces evidence and a session-only summary, and deduplicates replay', async () => {
  const f = await fixture()
  await enqueue(f)
  await f.service.close()
  const restarted = new MemoryCaptureService({
    ...f.options,
    store: new MemoryCaptureStore(f.path),
  })
  cleanups.push(() => restarted.close())
  await restarted.processPending()
  const [saved] = await f.memories.scope('project:a').list()
  assert.match(saved!.content, /session-a\/message-1/)
  assert.match(saved!.content, /材料说明：任务归档材料/)
  assert.equal((await restarted.scope('project:a', 'session-a').list()).length, 2)
  assert.equal((await restarted.scope('project:a', 'another-session').list()).length, 1)
  assert.equal((await restarted.scope('project:b', 'session-a').list()).length, 0)
  await enqueue({ ...f, service: restarted })
  await restarted.processPending()
  assert.equal((await f.memories.scope('project:a').list())[0]!.revision, saved!.revision)
})

test('invalid memory deletion cannot change the capture ledger or hide existing memories', async () => {
  const f = await fixture()
  await enqueue(f)
  await f.service.processPending()
  const before = await readFile(f.path)
  const entries = await f.service.scope('project:a', 'session-a').list()
  assert.equal(entries.length, 2)

  for (const input of [
    { id: '../reply-style' },
    { id: 'CON' },
    { id: 'reply-style', expectedRevision: 'not-a-revision' },
  ]) {
    await assert.rejects(f.service.scope('project:a').remove(input), { code: 'VALIDATION' })
    assert.deepEqual(await readFile(f.path), before)
    assert.deepEqual(await f.service.scope('project:a', 'session-a').list(), entries)
  }
})

test('failures persist attempts and backoff across restart without advancing the receipt', async () => {
  const f = await fixture(async () => {
    throw new AppError('INTERNAL', 'offline')
  })
  await enqueue(f)
  await f.service.processPending()
  const pending = JSON.parse(await readFile(f.path, 'utf8'))
  assert.equal(pending.jobs[0].attempts, 1)
  assert.equal(pending.receipts.length, 0)
  await f.service.close()
  let calls = 0
  const restarted = new MemoryCaptureService({
    ...f.options,
    store: new MemoryCaptureStore(f.path),
    extract: async (input) => {
      calls += 1
      return candidate(input.source.task.taskId)
    },
  })
  cleanups.push(() => restarted.close())
  await restarted.processPending()
  assert.equal(calls, 0)
  f.state.now = pending.jobs[0].retryAt
  await restarted.processPending()
  assert.equal(calls, 1)
  assert.equal((await f.memories.scope('project:a').list()).length, 1)
})

test('a persisted extraction plan repairs a crash after memory write without a second write or model call', async () => {
  const f = await fixture()
  await enqueue(f)
  class FailingCommitStore extends MemoryCaptureStore {
    private failed = false
    public override transact<T>(
      operation: (state: MemoryCaptureState) => Promise<T> | T
    ): Promise<T> {
      return super.transact(async (state) => {
        const result = await operation(state)
        if (!this.failed && state.receipts.length) {
          this.failed = true
          throw new AppError('INTERNAL', 'crash before checkpoint')
        }
        return result
      })
    }
  }
  const failing = new MemoryCaptureService({ ...f.options, store: new FailingCommitStore(f.path) })
  cleanups.push(() => failing.close())
  await failing.processPending()
  const [saved] = await f.memories.scope('project:a').list()
  assert.ok(saved)
  const pending = JSON.parse(await readFile(f.path, 'utf8'))
  assert.ok(pending.jobs[0].plan)
  f.state.now = pending.jobs[0].retryAt
  const restarted = new MemoryCaptureService({
    ...f.options,
    store: new MemoryCaptureStore(f.path),
    extract: async () => {
      throw new Error('must reuse the durable plan')
    },
  })
  cleanups.push(() => restarted.close())
  await restarted.processPending()
  assert.equal((await f.memories.scope('project:a').list())[0]!.revision, saved.revision)
  assert.equal(JSON.parse(await readFile(f.path, 'utf8')).jobs.length, 0)
})

test('deletion fences a late extraction even if it uses a new id, clears summary and survives restart', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const f = await fixture(async () => {
    entered.resolve()
    await release.promise
    return candidate('任务归档材料', 'reworded-preference')
  })
  await f.memories.scope('project:a').save({
    id: 'reply-style',
    type: 'feedback',
    title: '回复',
    description: '回复',
    content: '先给结论',
  })
  await enqueue(f)
  const processing = f.service.processPending()
  await entered.promise
  await f.service.scope('project:a').remove({ id: 'reply-style' })
  release.resolve()
  await processing
  assert.deepEqual(await f.service.scope('project:a', 'session-a').list(), [])
  await f.service.close()
  const restarted = new MemoryCaptureService({
    ...f.options,
    store: new MemoryCaptureStore(f.path),
  })
  cleanups.push(() => restarted.close())
  await restarted.processPending()
  assert.deepEqual(await f.memories.scope('project:a').list(), [])
})

test('disabled memory collects nothing, starts nothing, but an in-flight extraction may finish', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const f = await fixture(async (input) => {
    entered.resolve()
    await release.promise
    return candidate(input.source.task.taskId)
  })
  f.state.enabled = false
  await enqueue(f, 'ignored')
  await f.service.processPending()
  f.state.enabled = true
  await enqueue(f)
  const processing = f.service.processPending()
  await entered.promise
  f.state.enabled = false
  await enqueue(f, 'also-ignored')
  release.resolve()
  await processing
  assert.equal((await f.memories.scope('project:a').list()).length, 1)
  const state = JSON.parse(await readFile(f.path, 'utf8'))
  assert.equal(state.jobs.length, 0)
  assert.equal(state.receipts.length, 1)
})

test('deleting a session rejects late results and prevents new queued input for the deleted session', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const f = await fixture(async (input) => {
    entered.resolve()
    await release.promise
    return candidate(input.source.task.taskId)
  })
  await enqueue(f)
  const processing = f.service.processPending()
  await entered.promise
  await f.service.deleteSession('session-a')
  release.resolve()
  await processing
  await enqueue(f, 'late-message')
  assert.equal(JSON.parse(await readFile(f.path, 'utf8')).jobs.length, 0)
  assert.deepEqual(await f.memories.scope('project:a').list(), [])
})

test('a changed account lease cannot commit and another account cannot process its pending work', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const f = await fixture(async (input) => {
    entered.resolve()
    await release.promise
    return candidate(input.source.task.taskId)
  })
  await enqueue(f)
  const processing = f.service.processPending()
  await entered.promise
  f.state.account = 'account-b'
  f.state.generation += 1
  release.resolve()
  await processing
  f.state.now += 60_000
  await f.service.processPending()
  assert.deepEqual(await f.memories.scope('project:a').list(), [])
  assert.equal(JSON.parse(await readFile(f.path, 'utf8')).jobs.length, 1)
})

test('completed tasks require more than fifteen turns and the exact persisted message identity', async () => {
  let calls = 0
  const f = await fixture(async () => {
    calls++
    return candidate('任务归档材料')
  })
  const capture = await f.service.bind('project:a', 'session-a')
  await capture({ task: task('short', 15) })
  await f.service.processPending()
  assert.equal(calls, 0)
  await capture({ task: task('long') })
  await f.service.processPending()
  await f.service.acknowledgeTask('session-a', ['conversation:run:long'])
  f.state.now += 3000
  await f.service.processPending()
  assert.equal(calls, 0)
  await f.service.acknowledgeTask('session-a', ['answer:long'])
  f.state.now += 3000
  await f.service.processPending()
  assert.equal(calls, 1)
  await capture({ task: task('long') })
  await f.service.processPending()
  assert.equal(calls, 1)
})

test('a bound run cannot enqueue under another account or a new login generation', async () => {
  const f = await fixture(async (input) => ({ summary: input.source.task.taskId, memories: [] }))
  const capture = await f.service.bind('project:a', 'session-a')
  f.state.account = 'account-b'
  f.state.generation++
  await capture({ task: task('old') })
  assert.deepEqual(await f.service.scope('project:a', 'session-a').list(), [])
  f.state.account = 'account-a'
  await assert.rejects(capture({ task: task('old') }), /Session changed/)
  await enqueue(f, 'current')
  await f.service.processPending()
  assert.equal((await f.service.scope('project:a', 'session-a').list())[0]?.content, 'current')
})

test('session summaries remain scoped to the current site and account', async () => {
  const f = await fixture(async (input) => ({ summary: input.source.task.taskId, memories: [] }))
  const source = task('site-a')
  const capture = await f.service.bind('site:a.example', 'session-a')
  await capture({ task: source })
  await f.service.acknowledgeTask('session-a', [source.messageId])
  f.state.now += 3000
  await f.service.processPending()
  assert.equal((await f.service.scope('site:a.example', 'session-a').list())[0]?.content, 'site-a')
  assert.deepEqual(await f.service.scope('site:b.example', 'session-a').list(), [])
  f.state.account = 'account-b'
  assert.deepEqual(await f.service.scope('site:a.example', 'session-a').list(), [])
})

test('a ledger with a summary missing account ownership is rejected', async () => {
  const f = await fixture()
  const broken = {
    version: 1,
    sequence: 0,
    jobs: [],
    receipts: [],
    deletedSessions: [],
    barriers: {},
    tombstones: {},
    summaries: {
      'session-a': { scope: 'project:a', text: 'unknown owner', updatedAt: '2026-01-01' },
    },
  }
  const bytes = JSON.stringify(broken)
  await writeFile(f.path, bytes)
  await assert.rejects(enqueue(f))
  assert.equal(await readFile(f.path, 'utf8'), bytes)
})

test('a corrupt ledger fails closed instead of erasing deletion fences', async () => {
  const f = await fixture()
  await writeFile(f.path, '{broken')
  await assert.rejects(enqueue(f))
  assert.equal(await readFile(f.path, 'utf8'), '{broken')
})

test('a task archive is queued once and an empty extraction advances its receipt', async () => {
  let calls = 0
  const f = await fixture(async () => {
    calls++
    return { summary: '', memories: [] }
  })
  await enqueue(f)
  await enqueue(f)
  await f.service.processPending()
  await enqueue(f)
  await f.service.processPending()
  assert.equal(calls, 1)
  const state = JSON.parse(await readFile(f.path, 'utf8'))
  assert.equal(state.jobs.length, 0)
  assert.equal(state.receipts.length, 1)
})

test('manual updates during extraction cause a fresh extraction instead of stale overwrite', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let calls = 0
  const f = await fixture(async (input) => {
    calls += 1
    if (calls === 1) {
      entered.resolve()
      await release.promise
    } else assert.equal(input.existing[0]!.content, '用户手工修正')
    return candidate(input.source.task.taskId)
  })
  await enqueue(f)
  const processing = f.service.processPending()
  await entered.promise
  await f.service.scope('project:a').save({
    id: 'reply-style',
    type: 'feedback',
    title: '回复',
    description: '回复',
    content: '用户手工修正',
  })
  release.resolve()
  await processing
  assert.equal((await f.memories.scope('project:a').list())[0]!.content, '用户手工修正')
  f.state.now += 60_000
  await f.service.processPending()
  assert.equal(calls, 2)
  assert.match((await f.memories.scope('project:a').list())[0]!.content, /记忆提交/)
})

test('a failed earlier increment holds later increments of that session until retry', async () => {
  const seen: string[] = []
  let fail = true
  const f = await fixture(async (input) => {
    seen.push(input.source.task.taskId)
    if (fail) throw new AppError('INTERNAL', 'offline')
    return { summary: input.source.task.taskId, memories: [] }
  })
  await enqueue(f, 'first')
  await enqueue(f, 'second')
  await f.service.processPending()
  await f.service.processPending()
  assert.deepEqual(seen, ['first'])
  fail = false
  f.state.now += 60_000
  await f.service.processPending()
  assert.deepEqual(seen, ['first', 'first', 'second'])
})

test('credentials in extracted candidates are excluded before memory commit', async () => {
  const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123456789'
  const f = await fixture(async () => candidate(secret))
  await enqueue(f)
  await f.service.processPending()
  assert.ok(!(await readFile(f.path, 'utf8')).includes(secret))
  assert.deepEqual(await f.memories.scope('project:a').list(), [])
})

test('shutdown aborts extraction, keeps its durable input, and prevents late commits', async () => {
  const entered = Promise.withResolvers<void>()
  const f = await fixture(async (_input, signal) => {
    entered.resolve()
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      })
    )
    return { summary: '', memories: [] }
  })
  await enqueue(f)
  const processing = f.service.processPending()
  await entered.promise
  await f.service.close()
  await processing
  assert.equal(JSON.parse(await readFile(f.path, 'utf8')).jobs.length, 1)
  assert.deepEqual(await f.memories.scope('project:a').list(), [])
})

test('repeated shutdown cancellation preserves the whole job and its retry budget across restart', async () => {
  let entered = Promise.withResolvers<void>()
  const f = await fixture(async (_input, signal) => {
    entered.resolve()
    await new Promise<void>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    )
    return candidate('cancelled input')
  })
  await enqueue(f)
  const original = JSON.parse(await readFile(f.path, 'utf8'))
  let service = f.service
  for (let attempt = 0; attempt < 2; attempt += 1) {
    entered = Promise.withResolvers<void>()
    const processing = service.processPending()
    await entered.promise
    await service.close()
    await processing
    assert.deepEqual(JSON.parse(await readFile(f.path, 'utf8')), original)
    const restarted = new MemoryCaptureService({
      ...f.options,
      store: new MemoryCaptureStore(f.path),
    })
    cleanups.push(() => restarted.close())
    service = restarted
  }
  const resumed = new MemoryCaptureService({
    ...f.options,
    store: new MemoryCaptureStore(f.path),
    extract: async () => candidate('resumed input'),
  })
  cleanups.push(() => resumed.close())
  await resumed.processPending()
  const completed = JSON.parse(await readFile(f.path, 'utf8'))
  assert.equal(completed.jobs.length, 0)
  assert.equal(completed.receipts.length, 1)
  assert.equal((await f.memories.scope('project:a').list()).length, 1)
})

test('cancellation does not consume the remaining attempt after a real model failure', async () => {
  let calls = 0
  const entered = Promise.withResolvers<void>()
  const f = await fixture(async (_input, signal) => {
    calls += 1
    if (calls === 1) throw new AppError('NETWORK', 'offline')
    if (calls === 2) {
      entered.resolve()
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      )
    }
    return candidate('recovered input')
  })
  await enqueue(f)
  await f.service.processPending()
  const failed = JSON.parse(await readFile(f.path, 'utf8'))
  assert.equal(failed.jobs[0].attempts, 1)
  f.state.now = failed.jobs[0].retryAt
  const processing = f.service.processPending()
  await entered.promise
  await f.service.interrupt()
  await processing
  assert.deepEqual(JSON.parse(await readFile(f.path, 'utf8')), failed)
  await f.service.processPending()
  assert.equal(calls, 3)
  assert.equal(JSON.parse(await readFile(f.path, 'utf8')).jobs.length, 0)
})

test('an extractor that ignores shutdown cannot commit its late result or spend an attempt', async () => {
  const entered = Promise.withResolvers<void>()
  const late = Promise.withResolvers<MemoryExtraction>()
  const f = await fixture(async () => {
    entered.resolve()
    return late.promise
  })
  await enqueue(f)
  const original = JSON.parse(await readFile(f.path, 'utf8'))
  const processing = f.service.processPending()
  await entered.promise
  await f.service.close()
  await processing
  late.resolve(candidate('late input'))
  await late.promise
  await f.options.store.drain()
  assert.deepEqual(JSON.parse(await readFile(f.path, 'utf8')), original)
  assert.deepEqual(await f.memories.scope('project:a').list(), [])
})

test('provider aborts without host cancellation and real timeouts still follow the model failure budget', async () => {
  for (const error of [
    new DOMException('provider aborted', 'AbortError'),
    new AppError('TIMEOUT', 'model timed out'),
  ]) {
    const f = await fixture(async () => {
      throw error
    })
    await enqueue(f)
    await f.service.processPending()
    const state = JSON.parse(await readFile(f.path, 'utf8'))
    if (error instanceof AppError) {
      assert.equal(state.jobs.length, 0)
      assert.equal(state.receipts.length, 1)
    } else {
      assert.equal(state.jobs[0].attempts, 1)
      assert.equal(state.receipts.length, 0)
    }
  }
})

test('a deletion barrier rejects an old task while a new bound task can publish', async () => {
  const f = await fixture(async (input) => ({ summary: input.source.task.taskId, memories: [] }))
  const capture = await f.service.bind('project:a', 'session-a')
  await f.service.remove('project:a', { id: 'reply-style' })
  await capture({ task: task('old') })
  await f.service.processPending()
  assert.deepEqual(await f.service.scope('project:a', 'session-a').list(), [])
  await enqueue(f, 'new')
  await f.service.processPending()
  assert.equal((await f.service.scope('project:a', 'session-a').list())[0]?.content, 'new')
})

test('startup schedules persisted work without a caller explicitly draining the queue', async () => {
  const extracted = Promise.withResolvers<void>()
  const f = await fixture(async (input) => {
    extracted.resolve()
    return candidate(input.source.task.taskId)
  })
  await enqueue(f)
  f.service.start()
  await extracted.promise
  await f.service.processPending()
  assert.equal((await f.memories.scope('project:a').list()).length, 1)
})

test('a conflicting older topic is included on retry even outside the recent-memory window', async () => {
  let calls = 0
  const f = await fixture(async (input) => {
    calls += 1
    if (calls === 2) assert.ok(input.existing.some((entry) => entry.id === 'reply-style'))
    return candidate(input.source.task.taskId)
  })
  await f.memories.scope('project:a').save({
    id: 'reply-style',
    type: 'feedback',
    title: '旧偏好',
    description: '回复',
    content: '原有偏好',
  })
  for (let index = 0; index < 33; index += 1)
    await f.memories.scope('project:a').save({
      id: `recent-${index}`,
      type: 'reference',
      title: '近期资源',
      description: '资源',
      content: '其他主题',
    })
  await enqueue(f)
  await f.service.processPending()
  assert.equal(JSON.parse(await readFile(f.path, 'utf8')).jobs.length, 1)
  f.state.now += 60_000
  await f.service.processPending()
  assert.equal(calls, 2)
  assert.equal(JSON.parse(await readFile(f.path, 'utf8')).jobs.length, 0)
})
