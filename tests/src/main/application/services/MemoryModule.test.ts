import type { MemoryInput } from '@velaros/ipc'
import { expect, test } from 'bun:test'

import type { OperationContext, OperationModuleDefinition } from '@velaros-ai/velaros/kernel'

import { createMemoryModule } from '../../../../../src/main/application/services/MemoryModule'
import type { MemoryBinding } from '../../../../../src/main/domain/types/MemoryTypes'

function callContext(module: OperationModuleDefinition, sessionId: string): OperationContext {
  return {
    invocation: {
      id: `invocation-${sessionId}`,
      sessionId,
      executionId: `execution-${sessionId}`,
      binding: module.binding,
      operation: 'recall',
      input: {},
      inputFingerprint: 'test',
      requestFingerprint: 'test',
    },
    signal: new AbortController().signal,
    recordEffect: () => {},
    attach: () => {},
  }
}

test('记忆按真实执行会话路由，匿名子任务不借用父任务人员绑定', async () => {
  const reads: string[] = []
  const writes: Array<{ owner: string; input: MemoryInput }> = []
  function memory(owner: string): MemoryBinding {
    return {
      provider: 'local',
      source: owner,
      recall: async () => {
        reads.push(owner)
        return { provider: 'local', source: owner, status: 'completed', records: [] }
      },
      list: async () => ({ provider: 'local', source: owner, status: 'completed', records: [] }),
      remember: async (input) => {
        writes.push({ owner, input })
        return { provider: 'local', source: owner, status: 'completed', references: [] }
      },
      remove: async () => ({
        provider: 'local',
        source: owner,
        status: 'completed',
        references: [],
      }),
    }
  }
  const memories = new Map([
    ['main', memory('lin')],
    ['child', memory('jiang')],
  ])
  const module = createMemoryModule('conversation', (id) => memories.get(id))
  for (const id of ['main', 'child'])
    await module.operations.recall.run({ query: '项目约定' }, callContext(module, id))
  await expect(
    module.operations.recall.run({ query: '父任务记忆' }, callContext(module, 'anonymous'))
  ).rejects.toMatchObject({ code: 'UNAVAILABLE' })
  expect(reads).toEqual(['lin', 'jiang'])
  await module.operations.remember.run(
    { content: '当前人员的项目经验', origin: { sessionId: 'main' } },
    callContext(module, 'child')
  )
  expect(writes).toEqual([
    {
      owner: 'jiang',
      input: { content: '当前人员的项目经验', origin: { sessionId: 'child' } },
    },
  ])
})
