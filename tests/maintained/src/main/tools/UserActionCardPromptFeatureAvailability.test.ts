import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatPromptFeatureId, ToolCategoryId } from '@velaros-ai/agent/protocol'

import {
  buildUserActionCards,
  enablePromptFeatureActions,
  getUnavailablePromptFeatureActions,
} from '../../../../../src/main/tools/collections/builtin/UserActionCard'
import type { ToolContext } from '../../../../../src/main/tools/ToolTypes'

function buildOfficePluginCard() {
  const result = buildUserActionCards({
    cards: [
      {
        id: 'office-plugin',
        title: '开启 Office',
        description: '需要 Office Mod。',
        tone: 'warning',
        icon: 'plugin',
        blocking: true,
        actions: [
          {
            kind: 'enable_prompt_features',
            label: '批准',
            promptFeatures: ['office'],
            disableAfterClick: true,
          },
        ],
      },
    ],
  })
  if (!result.ok) assert.fail(`动作卡构建失败：${result.reason}`)
  return result.cards
}

function createContext(isAvailable: (feature: ChatPromptFeatureId) => boolean) {
  const categoryWrites: ToolCategoryId[][] = []
  const featureWrites: ChatPromptFeatureId[][] = []
  const ctx = {
    promptFeatures: { isAvailable },
    codingSession: {
      getEnabledPromptFeatures: () => ['widget'] as ChatPromptFeatureId[],
      enableToolCategories: (categories: ToolCategoryId[]) => {
        categoryWrites.push(categories)
        return categories
      },
      enablePromptFeatures: (features: ChatPromptFeatureId[]) => {
        featureWrites.push(features)
        return ['widget', ...features] as ChatPromptFeatureId[]
      },
    },
  } as unknown as ToolContext
  return { ctx, categoryWrites, featureWrites }
}

void describe('interaction:show_action_cards prompt feature availability', () => {
  void test('rejects Office feature and performs no writes when Office Mod is inactive', () => {
    const cards = buildOfficePluginCard()
    const { ctx, categoryWrites, featureWrites } = createContext(() => false)

    assert.deepEqual(getUnavailablePromptFeatureActions(cards, ctx), ['office'])
    assert.deepEqual(
      enablePromptFeatureActions(
        cards,
        [
          {
            cardId: 'office-plugin',
            actionKind: 'enable_prompt_features',
            approved: true,
          },
        ],
        ctx
      ),
      ['widget']
    )
    assert.deepEqual(categoryWrites, [])
    assert.deepEqual(featureWrites, [])
  })

  void test('enables Office category and feature when Office Mod is active', () => {
    const cards = buildOfficePluginCard()
    const { ctx, categoryWrites, featureWrites } = createContext(() => true)

    assert.deepEqual(getUnavailablePromptFeatureActions(cards, ctx), [])
    assert.deepEqual(
      enablePromptFeatureActions(
        cards,
        [
          {
            cardId: 'office-plugin',
            actionKind: 'enable_prompt_features',
            approved: true,
          },
        ],
        ctx
      ),
      ['widget', 'office']
    )
    assert.deepEqual(categoryWrites, [['office', 'interaction']])
    assert.deepEqual(featureWrites, [['office']])
  })
})
