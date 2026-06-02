/**
 * @test-meta
 * title: 用户动作卡图标推断
 * summary: 渲染层 · 按操作类型推断带语义的左侧图标。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveUserActionCardVisualIcon,
  userActionCardVisualIconClassName,
} from '../../../renderer/src/components/chat/conversation/tools/userActionCardIcon.pure'
import type { UserActionCard } from '../../../shared/types'

function createCard(overrides: Partial<UserActionCard> = {}): UserActionCard {
  return {
    id: 'card-1',
    title: '标题',
    description: '描述',
    tone: 'info',
    icon: 'info',
    blocking: true,
    actions: [],
    createdAt: 1,
    ...overrides,
  }
}

test('resolveUserActionCardVisualIcon keeps explicit non-info icons', () => {
  assert.equal(resolveUserActionCardVisualIcon(createCard({ icon: 'memory' })), 'memory')
})

test('resolveUserActionCardVisualIcon maps actions to distinct visuals', () => {
  assert.equal(
    resolveUserActionCardVisualIcon(
      createCard({
        actions: [{ kind: 'enable_prompt_features', label: '开启', promptFeatures: ['browser'] }],
      })
    ),
    'plugin'
  )
  assert.equal(
    resolveUserActionCardVisualIcon(
      createCard({
        actions: [{ kind: 'submit_form', label: '提交' }],
      })
    ),
    'tool'
  )
  assert.equal(
    resolveUserActionCardVisualIcon(
      createCard({
        title: '需要项目路径',
        description: '请输入本地项目的绝对路径',
        actions: [
          {
            kind: 'submit_input',
            label: '提交',
            input: { required: true },
          },
        ],
      })
    ),
    'workspace'
  )
  assert.equal(
    resolveUserActionCardVisualIcon(
      createCard({
        title: '补充说明',
        description: '请描述你的偏好',
        actions: [
          {
            kind: 'submit_input',
            label: '提交',
            input: { required: true },
          },
        ],
      })
    ),
    'input'
  )
})

test('userActionCardVisualIconClassName maps every visual icon to a css token', () => {
  assert.equal(userActionCardVisualIconClassName('plugin'), 'cardIconPlugin')
  assert.equal(userActionCardVisualIconClassName('input'), 'cardIconInput')
})
