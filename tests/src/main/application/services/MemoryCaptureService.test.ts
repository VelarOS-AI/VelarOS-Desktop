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
  extract: MemoryCaptureOptions['extract'] = async (input) => candidate(input.source.text)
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

async function enqueue(f: Fixture, id = 'message-1', text = '以后回复先给结论。'): Promise<void> {
  await f.service.capture('project:a', 'session-a', {
    id,
    role: 'user',
    text,
    outcome: 'submitted',
  })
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
  assert.match(saved!.content, /原文：以后回复先给结论/)
  assert.equal((await restarted.scope('project:a', 'session-a').list()).length, 2)
  assert.equal((await restarted.scope('project:a', 'another-session').list()).length, 1)
  assert.equal((await restarted.scope('project:b', 'session-a').list()).length, 0)
  await restarted.capture('project:a', 'session-a', {
    id: 'message-1',
    role: 'user',
    text: '以后回复先给结论。',
    outcome: 'submitted',
  })
  await restarted.processPending()
  assert.equal((await f.memories.scope('project:a').list())[0]!.revision, saved!.revision)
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
      return candidate(input.source.text)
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
  const f = await fixture(async (input) => {
    entered.resolve()
    await release.promise
    return candidate(input.source.text, 'reworded-preference')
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
    return candidate(input.source.text)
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
    return candidate(input.source.text)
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
    return candidate(input.source.text)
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

test('completed tasks require more than fifteen turns and frontend settlement', async () => {
  let calls = 0
  const f = await fixture(async () => {
    calls++
    return candidate('任务归纳而非逐字引用')
  })
  const capture = await f.service.bind('project:a', 'session-a')
  const task = {
    sessionId: 'session-a',
    taskId: 'task-a',
    after: 0,
    through: 20,
    completedTurns: 15,
    inputs: [],
    dataDir: '/archive',
    messageId: 'answer',
  }
  await capture({ id: 'short', role: 'assistant', text: '短任务', outcome: 'completed', task })
  await f.service.processPending()
  assert.equal(calls, 0)
  await capture({
    id: 'long',
    role: 'assistant',
    text: '长任务',
    outcome: 'completed',
    task: { ...task, completedTurns: 16, messageId: 'conversation:legacy-run:legacy-turn' },
  })
  await f.service.processPending()
  assert.equal(calls, 0)
  await f.service.acknowledgeTask('session-a', ['other'])
  await f.service.processPending()
  assert.equal(calls, 0)
  await f.service.acknowledgeTask('session-a', ['conversation:run:legacy-run'])
  f.state.now += 3000
  await f.service.processPending()
  assert.equal(calls, 1)
  assert.equal((await f.memories.scope('project:a').list()).length, 1)
  await f.service.acknowledgeTask('session-a', ['conversation:run:legacy-run'])
  f.state.now += 3000
  await f.service.processPending()
  assert.equal(calls, 1)
})

test('a bound run cannot enqueue late answers under another account or a new login generation', async () => {
  const f = await fixture(async (input) => ({ summary: input.source.text, memories: [] }))
  const capture = await f.service.bind('project:a', 'session-a')
  const answer = {
    id: 'answer',
    role: 'assistant' as const,
    text: '旧账号的回答',
    task: {
      sessionId: 'session-a',
      taskId: 'task-a',
      after: 0,
      through: 20,
      completedTurns: 16,
      inputs: [],
      dataDir: '/archive',
      messageId: 'answer',
    },
    outcome: 'completed',
  }
  f.state.account = 'account-b'
  f.state.generation += 1
  await capture(answer)
  await f.service.processPending()
  assert.deepEqual(await f.service.scope('project:a', 'session-a').list(), [])
  f.state.account = 'account-a'
  await assert.rejects(capture(answer), /Session changed/)
  const next = await f.service.bind('project:a', 'session-a')
  await next({ ...answer, id: 'new-answer', text: '当前登录的回答' })
  await f.service.acknowledgeTask('session-a', ['answer'])
  f.state.now += 3000
  await f.service.processPending()
  assert.equal(
    (await f.service.scope('project:a', 'session-a').list())[0]?.content,
    '当前登录的回答'
  )
})

test('the same session does not carry a summary across sites or accounts', async () => {
  const summaries: string[] = []
  const f = await fixture(async (input) => {
    summaries.push(input.previousSummary)
    return { summary: input.source.text, memories: [] }
  })
  const capture = (scope: string, id: string) =>
    f.service.capture(scope, 'browser-session', {
      id,
      role: 'user',
      text: id,
      outcome: 'submitted',
    })
  await capture('site:a.example', 'site-a-context')
  await f.service.processPending()
  await capture('site:b.example', 'site-b-context')
  await f.service.processPending()
  assert.deepEqual(summaries, ['', ''])
  await capture('site:b.example', 'same-site-context')
  await f.service.processPending()
  assert.equal(summaries.at(-1), 'site-b-context')
  f.state.account = 'account-b'
  f.state.generation += 1
  assert.deepEqual(await f.service.scope('site:b.example', 'browser-session').list(), [])
  await capture('site:b.example', 'new-account-context')
  await f.service.processPending()
  assert.equal(summaries.at(-1), '')
})

test('legacy summaries without account ownership are neither recalled nor extraction context', async () => {
  const f = await fixture(async (input) => {
    assert.equal(input.previousSummary, '')
    return { summary: '当前摘要', memories: [] }
  })
  await f.options.store.transact((state) => {
    state.summaries['session-a'] = {
      scope: 'project:a',
      text: '归属不明的旧摘要',
      updatedAt: '2026-01-01',
    }
  })
  assert.deepEqual(await f.service.scope('project:a', 'session-a').list(), [])
  await enqueue(f)
  await f.service.processPending()
  assert.equal((await f.service.scope('project:a', 'session-a').list())[0]?.content, '当前摘要')
})

test('a corrupt ledger fails closed instead of erasing deletion fences', async () => {
  const f = await fixture()
  await writeFile(f.path, '{broken')
  await assert.rejects(enqueue(f))
  assert.equal(await readFile(f.path, 'utf8'), '{broken')
})

test('long input is split without dropping characters, and an empty extraction still advances progress', async () => {
  const observed: string[] = []
  const f = await fixture(async (input) => {
    observed.push(input.source.text)
    return { summary: '', memories: [] }
  })
  const source = '一'.repeat(30_000)
  await enqueue(f, 'long', source)
  await f.service.processPending()
  assert.equal(observed.join(''), source)
  const state = JSON.parse(await readFile(f.path, 'utf8'))
  assert.equal(state.jobs.length, 0)
  assert.equal(state.receipts.length, 3)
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
    return candidate(input.source.text)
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
    seen.push(input.source.sourceId)
    if (fail) throw new AppError('INTERNAL', 'offline')
    return { summary: input.source.text, memories: [] }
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

test('common credentials are redacted before entering the durable ledger or model input', async () => {
  const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123456789'
  const f = await fixture(async (input) => {
    assert.ok(!input.source.text.includes(secret))
    return { summary: '', memories: [] }
  })
  await enqueue(f, 'credential', `api_key=${secret}`)
  assert.ok(!(await readFile(f.path, 'utf8')).includes(secret))
  await f.service.processPending()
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

test('an old run cannot enqueue its answer after deletion and repopulate the session summary', async () => {
  const f = await fixture(async (input) => ({
    summary: input.source.text,
    memories: [],
  }))
  const capture = await f.service.bind('project:a', 'session-a')
  await f.service.remove('project:a', { id: 'reply-style' })
  await capture({
    id: 'late-answer',
    role: 'assistant',
    text: '旧回答仍提到了被删除的信息',
    outcome: 'completed',
  })
  await f.service.processPending()
  assert.deepEqual(await f.service.scope('project:a', 'session-a').list(), [])
  const next = await f.service.bind('project:a', 'session-a')
  await next({
    id: 'new-answer',
    role: 'assistant',
    text: '新的交接',
    outcome: 'completed',
    task: {
      sessionId: 'session-a',
      taskId: 'new-task',
      after: 0,
      through: 20,
      completedTurns: 16,
      inputs: [],
      dataDir: '/archive',
      messageId: 'new-answer',
    },
  })
  await f.service.acknowledgeTask('session-a', ['new-answer'])
  f.state.now += 3000
  await f.service.processPending()
  assert.equal((await f.service.scope('project:a', 'session-a').list())[0]!.content, '新的交接')
})

test('startup schedules persisted work without a caller explicitly draining the queue', async () => {
  const extracted = Promise.withResolvers<void>()
  const f = await fixture(async (input) => {
    extracted.resolve()
    return candidate(input.source.text)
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
    return candidate(input.source.text)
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
