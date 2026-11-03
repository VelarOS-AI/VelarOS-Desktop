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
