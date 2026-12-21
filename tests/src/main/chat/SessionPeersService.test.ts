import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { VelarHookListSessionsData } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { type PeerTask, SessionPeersService } from '@main/application/services/SessionPeersService'
import type { ConversationRunOutcome } from '@main/domain/types/ConversationTypes'

/** 一个对话 f1：项目会话 p1（问话的）、浏览器会话 b1、系统会话 s1；另一个对话 f2 里有 x1。 */
const catalog: VelarHookListSessionsData = {
  sessions: [],
  folderCount: 2,
  folders: [
    {
      folderId: 'f1',
      title: '书店对账',
      updatedAt: 1,
      archivedAt: null,
      members: [member('p1', '项目开发'), member('b1', '网页办公'), member('s1', '日常任务')],
    },
    {
      folderId: 'f2',
      title: '别的',
      updatedAt: 1,
      archivedAt: null,
      members: [member('x1', '日常任务')],
    },
  ],
}

function member(sessionId: string, title: string) {
  return { sessionId, title, messageCount: 1, updatedAt: 1 }
}

/** 假运行时：哪些会话在跑、一轮收场的通知；假投递：记下交上去的消息。 */
function fixture(loadCatalog = async (): Promise<VelarHookListSessionsData> => catalog) {
  const running = new Set<string>()
  const settled = new Set<(sessionId: string) => void>()
  const outcomes = new Set<(outcome: ConversationRunOutcome) => void>()
  const delivered: PeerTask[] = []
  const queued: PeerTask[] = []
  let onDeliver: (task: PeerTask, signal: AbortSignal) => void | Promise<void> = () => undefined
  const service = new SessionPeersService({
    catalog: loadCatalog,
    runtime: {
      taskBrief: async (id) => ({
        summary: id,
        objective: '查账',
        completed: [],
        remaining: [],
        blockers: [],
        artifacts: [],
      }),
      recentTasks: async (id) => [{ summary: id, startedAt: 1, stale: false, status: 'completed' }],
      isRunning: (sessionId) => running.has(sessionId),
      subscribeRunSettled: (listener) => {
        settled.add(listener)
        return () => settled.delete(listener)
      },
      subscribeRunOutcome: (listener) => {
        outcomes.add(listener)
        return () => outcomes.delete(listener)
      },
    },
    guide: async (task, signal) => {
      signal.throwIfAborted()
      if (!running.has(task.sessionId))
        throw new AppError('UNAVAILABLE', '没有可接收引导的活动运行')
      queued.push(task)
    },
    deliver: async (task, signal) => {
      signal.throwIfAborted()
      if (task.queued) {
        queued.push(task)
        return
      }
      await onDeliver(task, signal)
      signal.throwIfAborted()
      delivered.push(task)
    },
  })
  return {
    service,
    running,
    delivered,
    queued,
    onDeliver: (hook: (task: PeerTask, signal: AbortSignal) => void | Promise<void>) => {
      onDeliver = hook
    },
    settle: (sessionId: string) => {
      running.delete(sessionId)
      for (const listener of [...settled]) listener(sessionId)
    },
    finish: (task: PeerTask, outcome: Partial<ConversationRunOutcome>) => {
      for (const listener of [...outcomes])
        listener({
          sessionId: task.sessionId,
          messageId: task.messageId,
          status: 'completed',
          answer: '',
          reason: null,
          ...outcome,
        })
    },
    listeners: () => ({ settled: settled.size, outcomes: outcomes.size }),
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const signal = () => new AbortController().signal

void test('list spans the visible directory and reports identity, title and live execution state', async () => {
  const f = fixture()
  f.running.add('b1')
  assert.deepEqual(await f.service.list('p1'), [
    {
      id: 'p1',
      recentTasks: [{ summary: 'p1', startedAt: 1, stale: false, status: 'completed' }],
      title: '项目开发',
      running: false,
      self: true,
    },
    {
      id: 'b1',
      recentTasks: [{ summary: 'b1', startedAt: 1, stale: false, status: 'completed' }],
      title: '网页办公',
      running: true,
      self: false,
    },
    {
      id: 's1',
      recentTasks: [{ summary: 's1', startedAt: 1, stale: false, status: 'completed' }],
      title: '日常任务',
      running: false,
      self: false,
    },
    { id: 'x1', recentTasks: [], title: '日常任务', running: false, self: false },
  ])
  assert.deepEqual(await f.service.list('nobody'), [])
  assert.equal((await f.service.forSession('p1').brief('b1'))?.summary, 'b1')
  assert.equal(await f.service.forSession('p1').brief('x1'), null)
})

void test('an independent conversation is listed without a fabricated folder', async () => {
  const f = fixture(async () => ({
    ...catalog,
    sessions: [member('root', '独立会话')],
  }))
  const peers = await f.service.list('root')
  assert.deepEqual(
    peers.map(({ id }) => id),
    ['root', 'p1', 'b1', 's1', 'x1']
  )
  assert.deepEqual(
    peers.filter(({ self }) => self).map(({ id }) => id),
    ['root']
  )
})

void test('ask hands the task to a peer in the background and returns what its run said', async () => {
  const f = fixture()
  const asked = f.service.ask('p1', { to: 'b1', task: '查一下订单 42 的状态' }, signal())
  await flush()
  const [task] = f.delivered
  assert.equal(task!.sessionId, 'b1')
  assert.equal(task!.activate, false)
  assert.deepEqual(task!.peerOrigin, { sessionId: 'p1', title: '项目开发' })
  assert.match(task!.message, /查一下订单 42 的状态/)
  assert.match(task!.message, /等待本轮结果/)

  f.finish(task!, { answer: '订单 42 已发货' })
  assert.deepEqual(await asked, {
    session: 'b1',
    status: 'completed',
    answer: '订单 42 已发货',
    reason: null,
  })
  assert.equal(f.queued.length, 1)
  assert.equal(f.queued[0]!.sessionId, 'p1')
  assert.equal(f.queued[0]!.message, '订单 42 已发货')
  assert.equal(f.queued[0]!.peerOrigin.sessionId, 'b1')
  assert.equal(f.queued[0]!.messageId, `${task!.messageId}:answer`)
  assert.equal(f.delivered.length, 1)
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})

void test('ask waits for a busy peer to finish its run before handing the task over', async () => {
  const f = fixture()
  f.running.add('s1')
  const asked = f.service.ask('p1', { to: 's1', task: '整理下载目录' }, signal())
  await flush()
  assert.equal(f.delivered.length, 0)
  assert.equal(f.queued.length, 1)
  f.settle('s1')
  await flush()
  assert.equal(f.delivered.length, 1)
  f.finish(f.delivered[0]!, {
    status: 'waiting',
    answer: '要删哪几个？',
    reason: '任务等待新的输入。',
  })
  assert.equal((await asked).status, 'waiting')
})

void test('ask rejects absent identities and self targets without delivery', async () => {
  const f = fixture()
  await assert.rejects(f.service.ask('p1', { task: '没说交给谁' } as never, signal()), {
    code: 'VALIDATION',
  })
  await assert.rejects(f.service.ask('p1', { to: 'missing', task: '核验' }, signal()), {
    code: 'NOT_FOUND',
  })
  await assert.rejects(f.service.ask('p1', { to: 'p1', task: '交给自己' }, signal()), {
    code: 'VALIDATION',
  })
  assert.deepEqual(f.delivered, [])
  assert.deepEqual(f.queued, [])
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})

void test('ask can target a real session in another folder', async () => {
  const f = fixture()
  const pending = f.service.ask('p1', { to: 'x1', task: '交叉核验' }, signal())
  await flush()
  assert.equal(f.delivered[0]?.sessionId, 'x1')
  f.finish(f.delivered[0]!, { answer: '已核验' })
  assert.equal((await pending).answer, '已核验')
})

void test('independent sessions with identical titles can ask and guide by ID without folders', async () => {
  const f = fixture(async () => ({
    sessions: [member('source', '会话'), member('target', '会话')],
    folderCount: 0,
    folders: [],
  }))
  const source = f.service.forSession('source')
  assert.deepEqual(
    (await source.list()).filter((peer) => !peer.self).map(({ id }) => id),
    ['target']
  )

  const answer = source.ask({ to: 'target', task: '核对结果' }, signal())
  await flush()
  const [task] = f.delivered
  assert.equal(task?.sessionId, 'target')
  assert.equal(task?.peerOrigin.sessionId, 'source')
  f.running.add('target')
  assert.deepEqual(await source.tell({ to: 'target', message: '同时核对两项' }, signal()), {
    session: 'target',
    status: 'queued',
  })
  assert.equal(f.queued[0]?.sessionId, 'target')
  f.finish(task!, { answer: '两项均已核对' })
  assert.equal((await answer).answer, '两项均已核对')
  assert.equal(f.queued[1]?.sessionId, 'source')
})

void test('two sessions waiting on each other would deadlock: the second ask is refused', async () => {
  const f = fixture()
  const first = f.service.ask('p1', { to: 'b1', task: '先做这个' }, signal())
  await flush()
  // b1 这一轮在跑，又回头问 p1——p1 正在等 b1
  f.running.add('b1')
  f.running.add('p1')
  await assert.rejects(f.service.ask('b1', { to: 'p1', task: '回头问你' }, signal()), {
    code: 'CONFLICT',
  })
  f.finish(f.delivered[0]!, { answer: '做完了' })
  assert.equal((await first).answer, '做完了')
})

void test('stopping the asking run stops the waiting, and leaves no listeners behind', async () => {
  const f = fixture()
  const controller = new AbortController()
  const asked = f.service.ask('p1', { to: 'b1', task: '慢慢做' }, controller.signal)
  await flush()
  controller.abort(new AppError('EXECUTION_ABORTED', 'stopped'))
  await assert.rejects(asked, { code: 'EXECUTION_ABORTED' })
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})

void test('already cancelled calls and cancellation while loading the catalog cannot deliver', async () => {
  const loaded = Promise.withResolvers<VelarHookListSessionsData>()
  let reads = 0
  const f = fixture(async () => {
    reads += 1
    return loaded.promise
  })
  const controller = new AbortController()
  controller.abort(new AppError('CANCELLED', 'stopped'))
  await assert.rejects(f.service.ask('p1', { to: 'b1', task: 'cancelled' }, controller.signal), {
    code: 'CANCELLED',
  })
  await assert.rejects(
    f.service.tell('p1', { to: 'b1', message: 'cancelled' }, controller.signal),
    { code: 'CANCELLED' }
  )
  assert.equal(reads, 0)

  const pending = new AbortController()
  const asked = f.service.ask('p1', { to: 'b1', task: 'loading' }, pending.signal)
  const told = f.service.tell('p1', { to: 'b1', message: 'loading' }, pending.signal)
  pending.abort(new AppError('CANCELLED', 'stopped'))
  const rejected = [
    assert.rejects(asked, { code: 'CANCELLED' }),
    assert.rejects(told, { code: 'CANCELLED' }),
  ]
  loaded.resolve(catalog)
  await Promise.all(rejected)
  assert.deepEqual(f.delivered, [])
  assert.deepEqual(f.queued, [])
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})

void test('cancelling a busy peer wait releases all observers and never dispatches after settlement', async () => {
  const f = fixture()
  const controller = new AbortController()
  f.running.add('b1')
  const asked = f.service.ask('p1', { to: 'b1', task: 'waiting' }, controller.signal)
  await flush()
  assert.deepEqual(f.listeners(), { settled: 1, outcomes: 1 })
  const rejected = assert.rejects(asked, { code: 'CANCELLED' })
  controller.abort(new AppError('CANCELLED', 'stopped'))
  await rejected
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
  f.settle('b1')
  await flush()
  assert.equal(f.delivered.length, 0)

  const reverse = f.service.ask('b1', { to: 'p1', task: 'no stale edge' }, signal())
  await flush()
  f.finish(f.delivered[0]!, {})
  await reverse
})

void test('parallel asks to the same target retain each waiting edge until its own outcome', async () => {
  const f = fixture()
  const first = f.service.ask('p1', { to: 'b1', task: 'first' }, signal())
  const second = f.service.ask('p1', { to: 'b1', task: 'second' }, signal())
  await flush()
  assert.equal(f.delivered.length, 2)
  f.finish(f.delivered[0]!, {})
  await first
  await assert.rejects(f.service.ask('b1', { to: 'p1', task: 'cycle' }, signal()), {
    code: 'CONFLICT',
  })
  f.finish(f.delivered[1]!, {})
  await second
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})

void test('an outcome emitted during delivery is observed before the delivery acknowledgement', async () => {
  const f = fixture()
  f.onDeliver((task) => f.finish(task, { answer: 'fast' }))
  assert.equal((await f.service.ask('p1', { to: 'b1', task: 'fast' }, signal())).answer, 'fast')
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})

for (const earlyOutcome of [false, true]) {
  void test(`cancellation observes a stalled delivery and its late rejection (outcome=${earlyOutcome})`, async () => {
    const f = fixture()
    const entered = Promise.withResolvers<void>()
    const acknowledgement = Promise.withResolvers<void>()
    const controller = new AbortController()
    f.onDeliver((task, deliveredSignal) => {
      assert.equal(deliveredSignal, controller.signal)
      if (earlyOutcome) f.finish(task, { answer: 'already finished' })
      entered.resolve()
      return acknowledgement.promise
    })
    const asked = f.service.ask('p1', { to: 'b1', task: 'stalled' }, controller.signal)
    await entered.promise
    const rejected = assert.rejects(asked, { code: 'CANCELLED' })
    controller.abort(new AppError('CANCELLED', 'stopped'))
    await rejected
    assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
    acknowledgement.reject(new AppError('UNAVAILABLE', 'late delivery error'))
    await flush()
    assert.deepEqual(f.delivered, [])
    assert.deepEqual(f.queued, [])
  })
}

void test('a delivery lost to a peer that just got busy is retried once it is idle; other failures surface', async () => {
  const f = fixture()
  let attempts = 0
  f.onDeliver((task) => {
    attempts += 1
    if (attempts > 1) return
    // 正要交上去，别人刚好在 b1 上开了一轮
    f.running.add(task.sessionId)
    throw new AppError('VALIDATION', 'busy')
  })
  const asked = f.service.ask('p1', { to: 'b1', task: '再试' }, signal())
  await flush()
  assert.equal(attempts, 1)
  f.settle('b1')
  await flush()
  assert.equal(attempts, 2)
  f.finish(f.delivered[0]!, { answer: 'ok' })
  assert.equal((await asked).answer, 'ok')

  f.onDeliver(() => {
    throw new AppError('UNAVAILABLE', 'no window')
  })
  await assert.rejects(f.service.ask('p1', { to: 's1', task: '没窗口' }, signal()), {
    code: 'UNAVAILABLE',
  })
})

void test('tell uses the guidance queue and never submits again after settlement', async () => {
  const f = fixture()
  await assert.rejects(f.service.tell('p1', { to: 's1', message: '我先走了' }, signal()), {
    code: 'UNAVAILABLE',
  })
  f.running.add('b1')
  assert.deepEqual(await f.service.tell('p1', { to: 'b1', message: '顺便看看库存' }, signal()), {
    session: 'b1',
    status: 'queued',
  })
  assert.equal(f.queued.length, 1)
  assert.equal(f.queued[0]!.peerOrigin.sessionId, 'p1')
  assert.match(f.queued[0]!.message, /顺便看看库存/)
  assert.equal(f.delivered.length, 0)
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
  f.settle('b1')
  await flush()
  assert.equal(f.delivered.length, 0)
  assert.equal(f.queued.length, 1)
})

void test('a long answer comes back with its end, where the conclusion is', async () => {
  const f = fixture()
  const asked = f.service.ask('p1', { to: 's1', task: '写长文' }, signal())
  await flush()
  f.finish(f.delivered[0]!, { answer: `${'过程'.repeat(6_000)}结论：可以` })
  const { answer } = await asked
  assert.ok(answer.startsWith('…'))
  assert.ok(answer.endsWith('结论：可以'))
  assert.equal(answer.length, 8_001)
})

void test('bidirectional tell delivers only to each recipient with the opposite origin', async () => {
  const f = fixture()
  f.running.add('p1')
  f.running.add('b1')
  await f.service.tell('p1', { to: 'b1', message: 'A to B' }, signal())
  await f.service.tell('b1', { to: 'p1', message: 'B to A' }, signal())
  assert.deepEqual(
    f.queued.map((task) => [task.sessionId, task.peerOrigin.sessionId]),
    [
      ['b1', 'p1'],
      ['p1', 'b1'],
    ]
  )
  assert.notEqual(f.queued[0]!.messageId, f.queued[1]!.messageId)
  assert.equal(f.delivered.length, 0)
  const recovered = JSON.parse(JSON.stringify(f.queued)) as PeerTask[]
  assert.deepEqual(recovered, f.queued)
  assert.deepEqual(
    recovered.map((task) => task.peerOrigin.title),
    ['项目开发', '网页办公']
  )
})

void test('a queued task cannot start after its target leaves the directory', async () => {
  let current = catalog
  const f = fixture(async () => current)
  f.running.add('b1')
  const pending = f.service.ask('p1', { to: 'b1', task: 'read' }, signal())
  await flush()
  current = {
    ...catalog,
    folders: catalog.folders.map((folder) => ({
      ...folder,
      members: folder.members.filter((m) => m.sessionId !== 'b1'),
    })),
  }
  f.running.delete('b1')
  f.settle('b1')
  await assert.rejects(pending)
  assert.equal(f.delivered.length, 0)
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})
