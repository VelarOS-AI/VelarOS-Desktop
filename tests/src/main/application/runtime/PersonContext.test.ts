import type { Person, PersonMemoryReadResult } from '@velaros/ipc'
import { expect, mock, test } from 'bun:test'

import { preparePersonContext } from '../../../../../src/main/application/runtime/PersonContext'
import { createPersonTemplateFixture } from '../../../../fixtures/personTemplate'

const PersonFixture: Person = {
  id: 'person-context-test',
  name: '林澈',
  specialty: '前端开发',
  description: '实现页面。',
  tags: [],
  templateId: 'frontend-profile',
  templateVersion: 1,
  createdAt: 0,
  configuration: createPersonTemplateFixture().configuration,
}

function recallResult(status: 'completed' | 'skipped' = 'completed'): PersonMemoryReadResult {
  return {
    provider: 'mem0',
    source: 'current-person',
    status,
    records:
      status === 'skipped'
        ? []
        : [
            {
              reference: { source: 'current-person', id: 'decision' },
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

test('匿名执行不读取人员记忆，人员执行使用当前任务预取并装配自己的上下文', async () => {
  const recall = mock(async () => recallResult())
  const signal = new AbortController().signal
  expect(await preparePersonContext({ memory: { recall }, query: '页面任务', signal })).toEqual([])
  expect(recall).not.toHaveBeenCalled()
  const context = await preparePersonContext({
    person: PersonFixture,
    memory: { recall },
    query: '  页面任务  ',
    signal,
  })
  expect(recall).toHaveBeenCalledTimes(1)
  expect(recall).toHaveBeenCalledWith('页面任务', signal)
  expect(context.join('\n')).toContain(PersonFixture.name)
  expect(context.join('\n')).toContain(PersonFixture.specialty)
  expect(context.join('\n')).toContain(PersonFixture.description)
  expect(context.join('\n')).toContain(PersonFixture.configuration.instructions)
  expect(context.join('\n')).toContain('组件使用现有设计变量。')
})

test('故障跳过保留技能与偏好，相关记忆不会阻止基础上下文装配', async () => {
  const signal = new AbortController().signal
  const base = await preparePersonContext({ person: PersonFixture, query: '', signal })
  const recall = mock(async () => recallResult('skipped'))
  expect(
    await preparePersonContext({ person: PersonFixture, memory: { recall }, query: '任务', signal })
  ).toEqual(base)
  expect(recall).toHaveBeenCalledTimes(1)
})

test('自动记忆上下文与检索请求保持有界，取消不发布迟到记忆', async () => {
  const controller = new AbortController()
  const recall = mock(async (_query: string, _signal?: AbortSignal) => ({
    ...recallResult(),
    records: Array.from({ length: 20 }, (_, index) => ({
      ...recallResult().records[0],
      title: `条目${index}`,
      content: 'x'.repeat(3000),
    })),
  }))
  const result = await preparePersonContext({
    person: PersonFixture,
    memory: { recall },
    query: 'q'.repeat(5000),
    signal: controller.signal,
  })
  expect(recall.mock.calls[0][0]).toHaveLength(2000)
  expect(result.join('\n').match(/x/gu)).toHaveLength(6000)
  controller.abort()
  await expect(
    preparePersonContext({
      person: PersonFixture,
      memory: { recall },
      query: '任务',
      signal: controller.signal,
    })
  ).rejects.toMatchObject({ name: 'AbortError' })
})
