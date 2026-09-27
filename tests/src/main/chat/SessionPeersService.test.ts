import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { VelarHookListSessionsData } from '@velaros/ipc'

import { AppError } from '@velaros-ai/core/error'

import { type PeerTask, SessionPeersService } from '@main/application/services/SessionPeersService'
import type { ConversationRunOutcome } from '@main/domain/types/ConversationTypes'

/** 一个对话 f1：项目会话 p1（问话的）、浏览器会话 b1、系统会话 s1；另一个对话 f2 里有 x1。 */
const catalog: VelarHookListSessionsData = {
  folderCount: 2,
  folders: [
    {
      folderId: 'f1',
      title: '书店对账',
      activeMemberSessionId: 'p1',
      updatedAt: 1,
      archivedAt: null,
      members: [
        member('p1', 'project', '/work/shop', '项目开发'),
        member('b1', 'browser', null, '网页办公'),
        member('s1', 'system', null, '日常任务'),
      ],
    },
    {
      folderId: 'f2',
      title: '别的',
      activeMemberSessionId: 'x1',
      updatedAt: 1,
      archivedAt: null,
      members: [member('x1', 'system', null, '日常任务')],
    },
  ],
}

function member(sessionId: string, space: string, workspaceRoot: Nullable<string>, title: string) {
  return { sessionId, space, workspaceRoot, title, messageCount: 1, updatedAt: 1 }
}

/** 假运行时：哪些会话在跑、一轮收场的通知；假投递：记下交上去的消息。 */
function fixture() {
  const running = new Set<string>()
  const settled = new Set<(sessionId: string) => void>()
  const outcomes = new Set<(outcome: ConversationRunOutcome) => void>()
  const delivered: PeerTask[] = []
  let onDeliver: (task: PeerTask) => void = () => undefined
  const service = new SessionPeersService({
    catalog: async () => catalog,
    runtime: {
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
    deliver: async (task) => {
      onDeliver(task)
      delivered.push(task)
    },
    browserSite: (sessionId) => (sessionId === 'b1' ? 'https://shop.example.com/' : null),
  })
  return {
    service,
    running,
    delivered,
    onDeliver: (hook: (task: PeerTask) => void) => {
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

void test('list shows the sessions of the same conversation with their workspace, site and whether they run', async () => {
  const f = fixture()
  f.running.add('b1')
  assert.deepEqual(await f.service.list('p1'), [
    {
      id: 'p1',
      workspace: 'project',
      title: '项目开发',
      root: '/work/shop',
      site: null,
      running: false,
      self: true,
    },
    {
      id: 'b1',
      workspace: 'browser',
      title: '网页办公',
      root: null,
      site: 'https://shop.example.com/',
      running: true,
      self: false,
    },
    {
      id: 's1',
      workspace: 'system',
      title: '日常任务',
      root: null,
      site: null,
      running: false,
      self: false,
    },
  ])
  await assert.rejects(f.service.list('nobody'), { code: 'VALIDATION' })
})

void test('ask hands the task to a peer in the background and returns what its run said', async () => {
  const f = fixture()
  const asked = f.service.ask('p1', { to: 'b1', task: '查一下订单 42 的状态' }, signal())
  await flush()
  const [task] = f.delivered
  assert.equal(task!.sessionId, 'b1')
  assert.equal(task!.folderId, 'f1')
  assert.equal(task!.activate, false)
  assert.deepEqual(task!.peerOrigin, { sessionId: 'p1', title: '项目开发', folderId: 'f1' })
  assert.match(task!.message, /查一下订单 42 的状态/)
  assert.match(task!.message, /原样交回/)

  f.finish(task!, { answer: '订单 42 已发货' })
  assert.deepEqual(await asked, {
    session: 'b1',
    status: 'completed',
    answer: '订单 42 已发货',
    reason: null,
  })
  assert.deepEqual(f.listeners(), { settled: 0, outcomes: 0 })
})

void test('ask waits for a busy peer to finish its run before handing the task over', async () => {
  const f = fixture()
  f.running.add('s1')
  const asked = f.service.ask('p1', { to: 's1', task: '整理下载目录' }, signal())
  await flush()
  assert.equal(f.delivered.length, 0)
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

void test('ask can open a new session in the conversation: a browser one at a site, a project one at a root', async () => {
  const f = fixture()
  const browser = f.service.ask(
    'p1',
    { workspace: 'browser', site: 'https://shop.example.com/', task: '下单' },
    signal()
  )
  await flush()
  const [task] = f.delivered
  assert.match(task!.sessionId, /^session-\d+-p[0-9a-f]{8}$/)
  assert.equal(task!.space, 'browser')
  assert.equal(task!.browserSiteUrl, 'https://shop.example.com/')
  assert.equal(task!.activate, false)
  f.finish(task!, { answer: '好了' })
  assert.equal((await browser).session, task!.sessionId)

  await assert.rejects(f.service.ask('p1', { workspace: 'project', task: '看看' }, signal()), {
    code: 'VALIDATION',
  })
  await assert.rejects(f.service.ask('p1', { task: '没说交给谁' }, signal()), {
    code: 'VALIDATION',
  })
  await assert.rejects(f.service.ask('p1', { to: 'x1', task: '别的对话的' }, signal()), {
    code: 'VALIDATION',
  })
  await assert.rejects(f.service.ask('p1', { to: 'p1', task: '交给自己' }, signal()), {
    code: 'VALIDATION',
  })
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

void test('tell delivers to an idle peer at once and queues for a busy one without making the caller wait', async () => {
  const f = fixture()
  assert.deepEqual(await f.service.tell('p1', { to: 's1', message: '我先走了' }, signal()), {
    session: 's1',
    status: 'delivered',
  })
  assert.match(f.delivered[0]!.message, /velaros:sessions 的 tell/)

  f.running.add('b1')
  assert.deepEqual(await f.service.tell('p1', { to: 'b1', message: '顺便看看库存' }, signal()), {
    session: 'b1',
    status: 'queued',
  })
  assert.equal(f.delivered.length, 1)
  f.settle('b1')
  await flush()
  assert.equal(f.delivered.length, 2)
  assert.equal(f.delivered[1]!.sessionId, 'b1')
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
