/**
 * @test-meta
 * title: 已消费用户动作卡展示策略
 * summary: 验证内部 displayMode 常量驱动的隐藏/禁用分支。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { beforeEach, test } from 'bun:test'

import {
  consumedUserActionCardDisplayMode,
  isUserActionCardTimedOut,
  markUserActionCardTimedOut,
  shouldForceDisableConsumedUserActionCard,
  shouldHideConsumedUserActionCard,
} from '../../../renderer/src/utils/chat/userActionCard.utils'

const fakeStorage = new Map<string, string>()
const fakeLocalStorage = {
  getItem: (key: string) => fakeStorage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    fakeStorage.set(key, value)
  },
  removeItem: (key: string) => {
    fakeStorage.delete(key)
  },
}
const globals = globalThis as Record<string, unknown>

beforeEach(() => {
  fakeStorage.clear()
  if (!globals.window) {
    globals.window = { localStorage: fakeLocalStorage }
    return
  }

  ;(globals.window as Record<string, unknown>).localStorage = fakeLocalStorage
})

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

test('timed out user action cards stay visible but read-only', () => {
  const sessionId = 'session-timeout-consumed-display'
  const cardId = 'card-timeout-consumed-display'

  markUserActionCardTimedOut(sessionId, cardId)

  assert.equal(isUserActionCardTimedOut(sessionId, cardId), true)
  assert.equal(shouldHideConsumedUserActionCard(true, true), false)
  assert.equal(shouldForceDisableConsumedUserActionCard(true, true), true)
})
