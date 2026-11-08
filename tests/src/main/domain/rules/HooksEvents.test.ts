import assert from 'node:assert/strict'
import { test } from 'node:test'

import { summarizeHookStatePayload } from '../../../../../src/main/domain/rules/HooksEvents'

void test('Hook 状态摘要保留当前阶段、输入回执和运行结果的身份', () => {
  assert.deepEqual(summarizeHookStatePayload({ kind: 'phase', teamPhase: 'executing' }), {
    kind: 'phase',
    teamPhase: 'executing',
  })
  assert.deepEqual(summarizeHookStatePayload({ kind: 'input-applied', inputId: 'input-1' }), {
    kind: 'input-applied',
    inputId: 'input-1',
  })
  assert.deepEqual(summarizeHookStatePayload({ kind: 'done', goalStatus: 'complete' }), {
    kind: 'done',
    goalStatus: 'complete',
  })
  assert.deepEqual(summarizeHookStatePayload({ kind: 'turn-start', turn: 2 }), {
    kind: 'turn-start',
    turn: 2,
  })
})

void test('Hook 错误摘要限制说明长度，不复制错误上下文', () => {
  assert.deepEqual(
    summarizeHookStatePayload({
      kind: 'error',
      message: 'x'.repeat(300),
      context: { large: 'body' },
    }),
    { kind: 'error', message: `${'x'.repeat(200)}…` }
  )
})
