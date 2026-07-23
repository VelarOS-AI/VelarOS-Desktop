import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  getToolActivitySummary,
  getToolDetailItems,
  getToolDetailSummary,
} from '../../../../../../apps/desktop/src/renderer/src/utils/tool/toolCallSummary.utils'

void describe('tool call summaries', () => {
  void test('shows the requested skill name on tool_read cards', () => {
    const block = {
      toolName: 'tool_read',
      args: { ids: ['skill:html-artifact-output'], detail: 'full' },
      isRunning: false,
    }

    assert.equal(getToolDetailSummary(block, undefined, 'zh-CN'), 'html-artifact-output')
    assert.equal(getToolActivitySummary(block, 'zh-CN'), '读取技能 · html-artifact-output')
    assert.deepEqual(getToolDetailItems(block, undefined, 'zh-CN'), ['html-artifact-output'])
  })

  void test('keeps multiple skill names visible without the skill page prefix', () => {
    const block = {
      toolName: 'tool_read',
      args: {
        ids: ['skill:html-artifact-output', 'skill:global:coding-style'],
      },
    }

    assert.equal(
      getToolDetailSummary(block, undefined, 'zh-CN'),
      'html-artifact-output、global:coding-style'
    )
    assert.deepEqual(getToolDetailItems(block, undefined, 'zh-CN'), [
      'html-artifact-output',
      'global:coding-style',
    ])
  })
})
