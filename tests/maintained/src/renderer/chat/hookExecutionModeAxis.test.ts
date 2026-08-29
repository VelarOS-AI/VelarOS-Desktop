import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { resolveHookExecutionModes } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/hookExecutionModeAxis.pure'

void describe('hook 执行模式轴', () => {
  void test('省略执行模式时沿用会话粘性', () => {
    assert.deepEqual(resolveHookExecutionModes({ session: { goalMode: false, planMode: true } }), [
      'plan',
    ])
  })

  void test('显式执行模式完整覆盖会话粘性', () => {
    assert.deepEqual(
      resolveHookExecutionModes({
        executionModes: ['goal'],
        session: { goalMode: false, planMode: true },
      }),
      ['goal']
    )
  })

  void test('空数组显式关闭全部模式', () => {
    assert.deepEqual(
      resolveHookExecutionModes({
        executionModes: [],
        session: { goalMode: true, planMode: true },
      }),
      []
    )
  })
})
