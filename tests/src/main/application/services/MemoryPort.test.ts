import { expect, test } from 'bun:test'

import { memoryPort } from '../../../../../src/main/application/services/MemoryPort'
import type { MemoryBinding } from '../../../../../src/main/domain/types/MemoryTypes'

test('人员适配端口传递真实会话、已有引用与云端回执', async () => {
  const signal = new AbortController().signal
  const binding: MemoryBinding = {
    provider: 'mem0',
    source: 'person-binding',
    recall: async () => ({
      provider: 'mem0',
      source: 'person-binding',
      status: 'skipped',
      records: [],
    }),
    list: async () => ({
      provider: 'mem0',
      source: 'person-binding',
      status: 'completed',
      records: [],
    }),
    remember: async (input, receivedSignal, options) => {
      expect(input).toEqual({ content: '周报约定', origin: { sessionId: 'actual-session' } })
      expect(receivedSignal).toBe(signal)
      expect(options).toEqual({
        reference: { source: 'person-binding', id: 'existing' },
        requestId: 'call',
      })
      return { provider: 'mem0', source: 'person-binding', status: 'accepted', references: [] }
    },
    remove: async (ref) => ({
      provider: 'mem0',
      source: 'person-binding',
      status: 'completed',
      removed: true,
      references: [ref],
    }),
  }
  const port = memoryPort(binding, 'actual-session')
  expect(port.explicitRecall).toBe(true)
  await expect(port.recall('周报', signal)).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(
    (await port.save({ text: '周报约定', id: 'existing', requestId: 'call' }, signal)).status
  ).toBe('pending')
  expect(await port.remove('existing', signal)).toEqual({
    status: 'completed',
    id: 'existing',
    removed: true,
  })
})
