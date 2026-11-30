import type { MemoryReadResult } from '@velaros/ipc'
import { expect, mock, test } from 'bun:test'

import {
  memoryWorkflow,
  prepareMemoryContext,
} from '../../../../../src/main/application/runtime/MemoryContext'

function result(status: 'completed' | 'skipped' = 'completed'): MemoryReadResult {
  return {
    provider: 'mem0',
    source: 'current-scope',
    status,
    records:
      status === 'skipped'
        ? []
        : [
            {
              reference: { source: 'current-scope', id: 'decision' },
              title: '项目约定',
              content: '组件使用现有设计变量。',
              description: '',
              tags: [],
              type: 'work',
              updatedAt: null,
            },
          ],
  }
}

test('记忆工作树按当前提供方交付写入与回执操作', () => {
  expect(memoryWorkflow(undefined, 'zh')).toEqual([])
  const local = memoryWorkflow({ provider: 'local' }, 'zh')
  expect(local.map(({ stage, use }) => [stage, use?.operation])).toEqual([
    ['orient', 'recall'],
    ['execute', 'remember'],
    ['execute', 'remove'],
  ])
  const save = local.find(({ id }) => id === 'remember')
  expect(save?.when).toContain('用户要求记住')
  expect(save?.guidance).toContain('completed')
  const cloud = memoryWorkflow(
    {
      provider: 'mem0',
      status: async () => ({
        provider: 'mem0',
        source: 'test',
        status: 'processing',
        references: [],
      }),
    },
    'en'
  )
  const status = cloud.find(({ id }) => id === 'status')
  expect(status?.stage).toBe('verify')
  expect(status?.use?.operation).toBe('status')
  expect(status?.guidance).toContain('report it as accepted')
})

test('有记忆绑定时按当前任务预取，未绑定或空输入没有召回', async () => {
  const recall = mock(async (_query: string, _signal?: AbortSignal) => result())
  const signal = new AbortController().signal
  expect(await prepareMemoryContext(undefined, '页面任务', signal)).toBeNull()
  expect(await prepareMemoryContext({ recall }, '   ', signal)).toBeNull()
  expect(recall).not.toHaveBeenCalled()
  const context = await prepareMemoryContext({ recall }, '  页面任务  ', signal)
  expect(recall).toHaveBeenCalledTimes(1)
  expect(recall.mock.calls[0]?.[0]).toBe('页面任务')
  expect(context).toContain('组件使用现有设计变量。')
})

test('预取失败或超时不会阻止本轮，超时终止提供方等待', async () => {
  const signal = new AbortController().signal
  const recall = mock(async () => result('skipped'))
  expect(await prepareMemoryContext({ recall }, '任务', signal)).toBeNull()
  expect(recall).toHaveBeenCalledTimes(1)
  const pending = mock(async (_query: string, lookupSignal?: AbortSignal) => {
    // 夹具忽略取消，断言宿主仍会及时结束等待。
    expect(lookupSignal).toBeDefined()
    return new Promise<MemoryReadResult>(() => {})
  })
  expect(await prepareMemoryContext({ recall: pending }, '任务', signal)).toBeNull()
  expect(pending.mock.calls[0]?.[1]?.aborted).toBe(true)
})

test('预取限制查询与注入量，用户取消继续向调用方传播', async () => {
  const controller = new AbortController()
  const recall = mock(async (_query: string, _signal?: AbortSignal) => ({
    ...result(),
    records: Array.from({ length: 20 }, (_, index) => ({
      ...result().records[0]!,
      title: `条目${index}`,
      content: 'x'.repeat(3000),
    })),
  }))
  const context = await prepareMemoryContext({ recall }, 'q'.repeat(5000), controller.signal)
  expect(recall.mock.calls[0]?.[0]).toHaveLength(600)
  expect(context?.match(/x/gu)).toHaveLength(6000)
  controller.abort()
  await expect(prepareMemoryContext({ recall }, '任务', controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
})
