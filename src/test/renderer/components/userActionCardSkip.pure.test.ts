/**
 * @test-meta
 * title: 用户动作卡跳过按钮
 * summary: 渲染层 · 无拒绝动作时展示跳过。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { cardHasRejectAction } from '../../../renderer/src/components/chat/conversation/tools/userActionCardSkip.pure'
import type { UserActionCardAction } from '../../../shared/types'

function entry(kind: UserActionCardAction['kind']): { action: UserActionCardAction; key: string } {
  return {
    key: kind,
    action: { kind, label: kind } as UserActionCardAction,
  }
}

test('cardHasRejectAction detects reject actions only', () => {
  assert.equal(cardHasRejectAction([entry('submit_input')]), false)
  assert.equal(cardHasRejectAction([entry('acknowledge'), entry('reject')]), true)
})
