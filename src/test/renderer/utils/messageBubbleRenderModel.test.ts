import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildMessageRenderSegments,
  messageSegmentHasSupersededPlanUpdate,
  shouldAutoCollapseThinkingSegment,
} from '../../../renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import {
  buildToolRenderSegments,
  isToolActivitySummaryExcludedToolCall,
  type ToolActivitySummaryExclusionPredicate,
} from '../../../renderer/src/utils/tool/toolCallRenderGrouping.utils'
import type { ContentBlock, ToolCallBlock } from '../../../shared/types'

import '../../../shared/extensions'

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
