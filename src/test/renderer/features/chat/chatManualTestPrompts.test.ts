/**
 * @test-meta
 * title: 聊天手动测试提示词
 * summary: 渲染层 · 功能：验证聊天手动测试提示词的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  ChatManualSmokeTestConfig,
  ChatManualTestPrompts,
} from '../../../../renderer/src/features/chat/models/chatManualTestPrompts'

test('chat manual smoke prompt registry keeps stable unique entries for the debug composer menu', () => {
  const ids = new Set<string>()

  for (const entry of ChatManualSmokeTestConfig) {
    assert.notEqual(entry.id, '')
    assert.equal(ids.has(entry.id), false)
    ids.add(entry.id)
    assert.notEqual(entry.title.trim(), '')
    assert.notEqual(entry.prompt.trim(), '')
    assert.notEqual(entry.scope.trim(), '')
    assert.notEqual(entry.useWhen.trim(), '')
    assert.notEqual(entry.expectedResult.trim(), '')
  }

  assert.deepEqual(
    ChatManualTestPrompts,
    ChatManualSmokeTestConfig.map(({ id, title, description, prompt }) => ({
      id,
      title,
      description,
      prompt,
    }))
  )
})
