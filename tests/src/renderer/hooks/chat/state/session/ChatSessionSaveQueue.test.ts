import { expect, test } from 'bun:test'

import { ChatSessionSaveQueue } from '../../../../../../../src/renderer/src/hooks/chat/state/session/ChatSessionSaveQueue'

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

test('同一轮一千次保存请求只生成一次最新快照', async () => {
  const writes: string[] = []
  const queue = new ChatSessionSaveQueue(
    async (id) => {
      writes.push(id)
    },
    () => {}
  )
  for (let i = 0; i < 1000; i++) queue.request('a')
  await settle()
  expect(writes).toEqual(['a'])
})

test('写入期间的请求合并为一次最新状态补写且不阻塞其他会话', async () => {
  const gate = Promise.withResolvers<void>()
  const writes: string[] = []
  let version = 1
  const queue = new ChatSessionSaveQueue(
    async (id) => {
      writes.push(`${id}:${version}`)
      if (writes.length === 1) await gate.promise
    },
    () => {}
  )
  queue.request('a')
  await settle()
  version = 2
  for (let i = 0; i < 1000; i++) queue.request('a')
  queue.request('b')
  await settle()
  expect(writes).toEqual(['a:1', 'b:2'])
  gate.resolve()
  await settle()
  expect(writes).toEqual(['a:1', 'b:2', 'a:2'])
})

test('失败会上报且后续请求仍可保存，不自动无限重试', async () => {
  const errors: unknown[] = []
  let calls = 0
  const queue = new ChatSessionSaveQueue(
    async () => {
      calls++
      if (calls === 1) throw new Error('write failed')
    },
    (error) => {
      errors.push(error)
    }
  )
  queue.request('a')
  await settle()
  expect(calls).toBe(1)
  expect(errors).toHaveLength(1)
  queue.request('a')
  await settle()
  expect(calls).toBe(2)
})

test('显式等待覆盖在途写入后的最新状态，最后一次写入失败会传回调用方', async () => {
  const gate = Promise.withResolvers<void>()
  let version = 1
  const saved: number[] = []
  const errors: unknown[] = []
  const queue = new ChatSessionSaveQueue(
    async () => {
      saved.push(version)
      if (saved.length === 1) await gate.promise
      if (version === 3) throw new Error('write failed')
    },
    (error) => errors.push(error)
  )
  queue.request('a')
  await settle()
  version = 2
  let complete = false
  const flush = queue.flush('a').then(() => {
    complete = true
  })
  await settle()
  expect(complete).toBe(false)
  gate.resolve()
  await flush
  expect(saved).toEqual([1, 2])
  version = 3
  await expect(queue.flush('a')).rejects.toThrow('write failed')
  expect(errors).toHaveLength(1)
})
