/**
 * @test-meta
 * title: 已消费用户动作卡展示策略
 * summary: 验证内部 displayMode 常量驱动的隐藏/禁用分支。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  consumedUserActionCardDisplayMode,
  shouldForceDisableConsumedUserActionCard,
  shouldHideConsumedUserActionCard,
} from '../../../renderer/src/components/chat/conversation/tools/userActionCardConsumedDisplay.pure'

test('consumedUserActionCardDisplayMode defaults to hide', () => {
  assert.equal(consumedUserActionCardDisplayMode, 'hide')
})

test('shouldHideConsumedUserActionCard follows internal display mode', () => {
  assert.equal(shouldHideConsumedUserActionCard(false), false)
  assert.equal(shouldHideConsumedUserActionCard(true), consumedUserActionCardDisplayMode === 'hide')
})

test('shouldForceDisableConsumedUserActionCard follows internal display mode', () => {
  assert.equal(shouldForceDisableConsumedUserActionCard(false), false)
  assert.equal(
    shouldForceDisableConsumedUserActionCard(true),
    consumedUserActionCardDisplayMode === 'disable'
  )
})
