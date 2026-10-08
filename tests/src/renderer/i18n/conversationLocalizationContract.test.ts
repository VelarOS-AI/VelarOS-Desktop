import '@/runtime/conversation/createDesktopConversationLocalization'

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  canonicalConversationMessageKeys,
  getToolActivityGroupSummary,
} from '@velaros-ai/ui/conversation'
import type { ToolCallBlock } from '@velaros-ai/ui/conversation/contracts'

import { readMessage } from '@/i18n/core/i18n.shared'

function toolBlock(toolCallId: string, toolName: string, result?: unknown): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId,
    toolName,
    args: {},
    result,
  }
}

void describe('conversation localization host contract', () => {
  void test('resolves the shared typed manifest in both locales', () => {
    assert.ok(
      canonicalConversationMessageKeys.length > 300,
      'shared conversation manifest unexpectedly found too few keys'
    )

    for (const locale of ['zh-CN', 'en-US'] as const) {
      for (const key of canonicalConversationMessageKeys) {
        assert.notEqual(readMessage(locale, key), key, `${locale} is missing ${key}`)
      }
    }
  })

  void test('layers Desktop product copy over the shared catalog', () => {
    assert.equal(readMessage('en-US', 'chat.placeholder'), 'Ask VelarOS Desktop…')
    assert.equal(readMessage('zh-CN', 'status.completed'), '本次执行已结束')
  })

  void test('renders the redesigned activity summary without leaking translation keys', () => {
    const blocks = [
      toolBlock('search', 'project:search'),
      toolBlock('read', 'project:read', { snapshot: { path: '/workspace/package.json' } }),
      toolBlock('generic', 'memory:get'),
    ]

    assert.equal(
      getToolActivityGroupSummary(blocks, 'zh-CN'),
      '已探索 1 个文件，进行了 1 次搜索，调用了 1 次工具'
    )
    assert.equal(
      getToolActivityGroupSummary(blocks, 'en-US'),
      'explored 1 file, 1 search, called 1 tool'
    )
  })
})
