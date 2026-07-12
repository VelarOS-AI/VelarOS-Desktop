import { describe, expect, test } from 'bun:test'

import { ToolCallDeduper } from '../../../packages/agent-runtime/src/coding/tool-dedupe'

// 锁死:update_plan 去重指纹必须含 lifecycle/complete_step——只看 plan 会把
// 「同计划+收尾」「同计划+完成某步」误拦成"重复计划更新"(真机踩过,铁律7)。

const PLAN = [
  { step: '实现', status: 'completed' },
  { step: '验证', status: 'completed' },
]

function makeDeduper() {
  return new ToolCallDeduper({} as ConstructorParameters<typeof ToolCallDeduper>[0])
}

describe('update_plan 去重指纹语义', () => {
  test('完全相同的 plan-only 重复提交仍被拦(原始刷屏场景)', () => {
    const deduper = makeDeduper()
    deduper.recordIdempotentToolCall('update_plan', { plan: PLAN })
    const message = deduper.getRepeatedIdempotentToolCallMessage('update_plan', { plan: PLAN })
    expect(message).toContain('重复计划更新')
  })

  test('同计划 + lifecycle:completed 收尾 → 不拦(显式收尾意图)', () => {
    const deduper = makeDeduper()
    deduper.recordIdempotentToolCall('update_plan', { plan: PLAN })
    const message = deduper.getRepeatedIdempotentToolCallMessage('update_plan', {
      plan: PLAN,
      lifecycle: 'completed',
    })
    expect(message).toBeFalsy()
  })

  test('同计划 + complete_step → 不拦(显式完成意图)', () => {
    const deduper = makeDeduper()
    deduper.recordIdempotentToolCall('update_plan', { plan: PLAN })
    const message = deduper.getRepeatedIdempotentToolCallMessage('update_plan', {
      plan: PLAN,
      complete_step: 2,
    })
    expect(message).toBeFalsy()
  })

  test('只换 explanation 的重复提交仍被拦(纯注释不改变语义)', () => {
    const deduper = makeDeduper()
    deduper.recordIdempotentToolCall('update_plan', { plan: PLAN, explanation: '第一次' })
    const message = deduper.getRepeatedIdempotentToolCallMessage('update_plan', {
      plan: PLAN,
      explanation: '换个说法再交一遍',
    })
    expect(message).toContain('重复计划更新')
  })
})
