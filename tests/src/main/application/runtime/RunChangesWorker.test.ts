import { EventEmitter } from 'node:events'

import { expect, test } from 'bun:test'
import type { Worker, WorkerOptions } from 'node:worker_threads'

import { createWorkerRunChanges } from '@main/application/runtime/RunChangesWorker'
import type { ConversationRunChangesProjection } from '@shared/conversation/ConversationRunChanges'

class FakeWorker extends EventEmitter {
  public threadId = 1
  public readonly posted: unknown[] = []
  public terminated = 0

  public postMessage(message: unknown): void {
    this.posted.push(message)
  }

  public terminate(): Promise<number> {
    this.terminated += 1
    this.threadId = -1
    queueMicrotask(() => this.emit('exit', 0))
    return Promise.resolve(0)
  }

  public reply(message: unknown): void {
    this.emit('message', message)
  }
}

function trackWith(fake: FakeWorker) {
  const runChanges = createWorkerRunChanges(
    (_options: WorkerOptions) => fake as unknown as Worker,
    '/runtime'
  )
  return runChanges.beginMany('session', [{ root: '/repo', rootPath: '/repo' }])
}

void test('worker 以 JSON 文本回传投影，主进程解析后返回结果', async () => {
  const fake = new FakeWorker()
  const track = trackWith(fake)
  const ready = track.ready(
    new AbortController().signal,
    async () => {
      throw new Error('unused')
    },
    { dataDir: '/data', binding: {} as never }
  )
  const readyMessage = fake.posted[0] as { id: number }
  fake.reply(JSON.stringify({ id: readyMessage.id }))
  await ready
  const finish = track.finish('run-1', true)
  const finishMessage = fake.posted.at(-1) as { id: number }
  const projection: ConversationRunChangesProjection = {
    runId: 'run-1',
    capturedAt: 1,
    projects: [
      {
        root: '/repo',
        omittedFiles: 0,
        error: null,
        files: [
          {
            root: '/repo',
            path: 'a.ts',
            status: 'modified' as const,
            additions: 1,
            deletions: 1,
            binary: false,
            patches: ['@@ -1 +1 @@\n-a\n+b'],
            patchOmitted: false,
            statsOmitted: false,
          },
        ],
      },
    ],
  }
  fake.reply(JSON.stringify({ id: finishMessage.id, value: projection }))
  expect(await finish).toEqual(projection)
  expect(fake.terminated).toBe(0)
})

void test('dispose 等 worker 自行退出，超时才强制终止', async () => {
  const fake = new FakeWorker()
  const track = trackWith(fake)
  const ready = track.ready(
    new AbortController().signal,
    async () => {
      throw new Error('unused')
    },
    { dataDir: '/data', binding: {} as never }
  )
  fake.reply(JSON.stringify({ id: (fake.posted[0] as { id: number }).id }))
  await ready
  const disposing = track.dispose?.()
  const disposeMessage = fake.posted.at(-1) as { id: number }
  fake.reply(JSON.stringify({ id: disposeMessage.id }))
  queueMicrotask(() => {
    fake.threadId = -1
    fake.emit('exit', 0)
  })
  await disposing
  expect(fake.terminated).toBe(0)
})

void test('取消时先摘掉消息监听再终止 worker', async () => {
  const fake = new FakeWorker()
  const track = trackWith(fake)
  const controller = new AbortController()
  const ready = track.ready(
    controller.signal,
    async () => {
      throw new Error('unused')
    },
    { dataDir: '/data', binding: {} as never }
  )
  await Promise.resolve()
  controller.abort()
  await expect(ready).rejects.toThrow()
  expect(fake.terminated).toBe(1)
  expect(fake.listenerCount('message')).toBe(0)
})
