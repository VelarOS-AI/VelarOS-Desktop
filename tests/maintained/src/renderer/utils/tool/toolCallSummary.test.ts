import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  type ConversationTranslator,
  getToolActivitySummary,
  getToolDetailItems,
  getToolDetailSummary,
} from '@velaros-ai/ui/conversation'

const TestTranslator: ConversationTranslator = {
  lookupMessage: (_locale, key) =>
    key === 'tools.toolNames.tooling:read' ? '读取技能' : null,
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
      '读取技能 · html-artifact-output'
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
