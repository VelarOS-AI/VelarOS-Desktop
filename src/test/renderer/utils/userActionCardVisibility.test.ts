/**
 * @test-meta
 * title: 操作卡片可见性
 * summary: 渲染层 · 工具函数：验证操作卡片可见性的核心行为与回归场景。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { markUserActionCardConsumed } from '../../../renderer/src/components/chat/conversation/tools/userActionCardConsumption.pure'
import { consumedUserActionCardDisplayMode } from '../../../renderer/src/components/chat/conversation/tools/userActionCardConsumedDisplay.pure'
import { shouldRenderUserActionCard } from '../../../renderer/src/components/chat/conversation/tools/userActionCardVisibility'
import type { UserActionCard } from '../../../shared/types'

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

test('shouldRenderUserActionCard hides consumed cards when display mode is hide', () => {
  if (consumedUserActionCardDisplayMode !== 'hide') {
    return
  }

  const card = createCard()
  markUserActionCardConsumed('session-consumed', card.id)
  assert.equal(shouldRenderUserActionCard(card, 'session-consumed', []), false)
})
