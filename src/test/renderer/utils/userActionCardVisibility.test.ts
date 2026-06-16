/**
 * @test-meta
 * title: 操作卡片可见性
 * summary: 渲染层 · 工具函数：验证操作卡片可见性的核心行为与回归场景。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { beforeEach, test } from 'bun:test'

import type { UserActionCard } from '@velaros/core/types'

import { shouldRenderUserActionCard } from '../../../renderer/src/components/chat/conversation/tools/userActionCardVisibility'
import { consumedUserActionCardDisplayMode } from '../../../renderer/src/utils/chat/userActionCard.utils'
import {
  markUserActionCardConsumed,
  markUserActionCardTimedOut,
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

function createCard(overrides: Partial<UserActionCard> = {}): UserActionCard {
  return {
    id: 'card-browser',
    title: '开启 Browser Use',
    description: '当前任务需要浏览器插件。',
    tone: 'warning',
    icon: 'plugin',
    blocking: true,
    actions: [
      {
        kind: 'enable_prompt_features',
        label: '开启插件',
        icon: 'plugin',
        promptFeatures: ['browser'],
      },
    ],
    createdAt: 1,
    ...overrides,
  }
}

test('shouldRenderUserActionCard keeps inactive blocking cards visible', () => {
  assert.equal(shouldRenderUserActionCard(createCard(), 'session-1', []), true)
  assert.equal(shouldRenderUserActionCard(createCard(), 'session-1', ['other-card']), true)
  assert.equal(shouldRenderUserActionCard(createCard(), 'session-1', ['card-browser']), true)
})

test('shouldRenderUserActionCard keeps non-blocking cards visible', () => {
  assert.equal(shouldRenderUserActionCard(createCard({ blocking: false }), 'session-1', []), true)
})

test('shouldRenderUserActionCard hides active non-blocking dock cards from transcript', () => {
  const card = createCard({ id: 'card-active-dock', blocking: false })

  assert.equal(shouldRenderUserActionCard(card, 'session-active-dock', [card.id]), false)
})

test('shouldRenderUserActionCard hides consumed cards when display mode is hide', () => {
  if (consumedUserActionCardDisplayMode !== 'hide') return

  const card = createCard()
  markUserActionCardConsumed('session-consumed', card.id)
  assert.equal(shouldRenderUserActionCard(card, 'session-consumed', []), false)
})

test('shouldRenderUserActionCard keeps timed out cards visible in their original message', () => {
  const card = createCard({ id: 'card-timeout-visible' })
  markUserActionCardTimedOut('session-timeout-visible', card.id)
  markUserActionCardConsumed('session-timeout-visible', card.id)

  assert.equal(shouldRenderUserActionCard(card, 'session-timeout-visible', []), true)
})
