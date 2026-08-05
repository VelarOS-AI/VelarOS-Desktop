import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  type ConversationTranslator,
  getToolActivitySummary,
  getToolDetailItems,
  getToolDetailSummary,
} from '@velaros-ai/ui/conversation'

// 工具名翻译层已删（2026-08-05：界面直出原始工具名），摘要标题就是 toolName 本身。
const TestTranslator: ConversationTranslator = {
  lookupMessage: () => null,
  translate: (_locale, key) => (key === 'common.shortListSeparator' ? '、' : key),
}

void describe('tool call summaries', () => {
  void test('shows the requested skill name on tooling:read cards', () => {
    const block = {
      toolName: 'tooling:read',
      args: { ids: ['skill:html-artifact-output'], detail: 'full' },
      isRunning: false,
    }

    assert.equal(
      getToolDetailSummary(block, undefined, 'zh-CN', TestTranslator),
      'html-artifact-output'
    )
    assert.equal(
      getToolActivitySummary(block, 'zh-CN', undefined, TestTranslator),
      'tooling:read · html-artifact-output'
    )
    assert.deepEqual(getToolDetailItems(block, undefined, 'zh-CN', TestTranslator), [
      'html-artifact-output',
    ])
  })

  void test('keeps multiple skill names visible without the skill page prefix', () => {
    const block = {
      toolName: 'tooling:read',
      args: {
        ids: ['skill:html-artifact-output', 'skill:global:coding-style'],
      },
    }

    assert.equal(
      getToolDetailSummary(block, undefined, 'zh-CN', TestTranslator),
      'html-artifact-output、global:coding-style'
    )
    assert.deepEqual(getToolDetailItems(block, undefined, 'zh-CN', TestTranslator), [
      'html-artifact-output',
      'global:coding-style',
    ])
  })
})
