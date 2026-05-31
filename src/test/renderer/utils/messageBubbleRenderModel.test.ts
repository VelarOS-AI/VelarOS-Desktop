/**
 * @test-meta
 * title: 气泡渲染模型
 * summary: 渲染层 · 工具函数：验证气泡渲染模型的核心行为与回归场景。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildMessageRenderSegments,
  getVisibleMessageBlocks,
  hasVisibleSegmentContent,
  messageSegmentHasSupersededPlanUpdate,
  shouldAutoCollapseThinkingSegment,
} from '../../../renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import {
  buildToolRenderSegments,
  isToolActivitySummaryExcludedToolCall,
  type ToolActivitySummaryExclusionPredicate,
} from '../../../renderer/src/utils/tool/toolCallRenderGrouping.utils'
import type { ChatMessage, ContentBlock, ToolCallBlock } from '../../../shared/types'

function createToolBlock(toolName: string, id: string): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args: {},
  }
}

function createLatestPlanPredicate(
  latestPlanUpdateToolCallId: string
): ToolActivitySummaryExclusionPredicate {
  return (block) => {
    if (block.toolName === 'update_plan') {
      return block.toolCallId === latestPlanUpdateToolCallId
    }

    return isToolActivitySummaryExcludedToolCall(block)
  }
}

test('message render segments fold superseded plan updates and leave the latest plan visible', () => {
  const latestPlanUpdateToolCallId = 'plan-2'
  const isToolActivitySummaryExcludedToolCall = createLatestPlanPredicate(
    latestPlanUpdateToolCallId
  )
  const blocks: ContentBlock[] = [
    createToolBlock('update_plan', 'plan-1'),
    createToolBlock('read_file', 'read-1'),
    createToolBlock('update_plan', 'plan-2'),
  ]
  const toolSegments = buildToolRenderSegments(blocks, undefined, {
    isToolActivitySummaryExcludedToolCall,
  })
  const messageSegments = buildMessageRenderSegments(toolSegments, {
    isToolActivitySummaryExcludedToolCall,
  })

  assert.equal(messageSegments.length, 2)
  assert.equal(messageSegments[0]?.kind, 'activity-group')
  assert.deepEqual(
    messageSegments[0]?.kind === 'activity-group'
      ? messageSegments[0].blocks.map((block) => block.toolCallId)
      : [],
    ['plan-1', 'read-1']
  )
  assert.equal(messageSegments[1]?.kind, 'segment')
  assert.equal(
    messageSegments[1]?.kind === 'segment' &&
      messageSegments[1].segment.kind === 'block' &&
      messageSegments[1].segment.block.type === 'tool-call'
      ? messageSegments[1].segment.block.toolCallId
      : null,
    latestPlanUpdateToolCallId
  )
  assert.equal(
    messageSegmentHasSupersededPlanUpdate(messageSegments[0], latestPlanUpdateToolCallId),
    true
  )
  assert.equal(
    messageSegmentHasSupersededPlanUpdate(messageSegments[1], latestPlanUpdateToolCallId),
    false
  )
})

test('thinking segments auto-collapse once visible text has started', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
    {
      type: 'text',
      text: 'Here is the answer.',
    },
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, true), true)
  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, false), true)
})

test('thinking segments stay expanded while streaming before visible text starts', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, true), false)
  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, false), true)
})

test('unknown persisted structured blocks are not treated as visible text', () => {
  const legacyBlock = {
    type: 'plugin-enable-suggestion',
    suggestion: { id: 'legacy' },
  } as any

  assert.equal(
    hasVisibleSegmentContent({
      kind: 'block',
      block: legacyBlock,
      key: 'legacy',
    }),
    false
  )
})

test('blocking user action cards suppress stale assistant prose in the same message', () => {
  const message: ChatMessage = {
    id: 'msg-user-action-card',
    role: 'assistant',
    blocks: [
      {
        type: 'user-action-card',
        card: {
          id: 'user-action-card:browser',
          title: '需要开启浏览器插件',
          description: '打开 B 站需要 Browser Use 插件支持。',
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
        },
      },
      {
        type: 'text',
        text: '请先开启浏览器插件，开启后我会立即为你打开 B 站。',
      },
    ],
    timestamp: 1,
  }

  const visibleBlocks = getVisibleMessageBlocks(message, false)

  assert.equal(visibleBlocks.length, 1)
  assert.equal(visibleBlocks[0]?.type, 'user-action-card')
})
