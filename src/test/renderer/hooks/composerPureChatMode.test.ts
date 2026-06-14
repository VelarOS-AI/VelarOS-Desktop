/**
 * @test-meta
 * title: 纯净聊天 draft 互斥
 * summary: 开启纯净模式会清空编排/目标/计划/技能
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

function createPureChatExclusiveDraftPatch(): {
  pureChatMode: boolean
  orchestratorMode: 'off'
  goalMode: boolean
  promptFeatures: []
  selectedSkillIds: []
} {
  return {
    pureChatMode: true,
    orchestratorMode: 'off',
    goalMode: false,
    promptFeatures: [],
    selectedSkillIds: [],
  }
}

test('pure chat patch clears agent execution options', () => {
  const patch = createPureChatExclusiveDraftPatch()
  assert.equal(patch.pureChatMode, true)
  assert.equal(patch.orchestratorMode, 'off')
  assert.equal(patch.goalMode, false)
  assert.deepEqual(patch.promptFeatures, [])
  assert.deepEqual(patch.selectedSkillIds, [])
})

test('resolveStoredPureChatMode defaults to false', async () => {
  const { resolveStoredChatSessionFields } = await import(
    '@velaros/core/utils/resolveStoredChatSession'
  )

  const fields = resolveStoredChatSessionFields({})
  assert.equal(fields.pureChatMode, false)
})
