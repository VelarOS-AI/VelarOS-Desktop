import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { ChatMessage, ToolCallBlock } from '@velaros-ai/core/types'

import {
  getVisibleMessageBlocks,
  partitionProcessedActivitySummarySegments,
  type MessageRenderSegment,
} from '../../../../../../apps/desktop/src/renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import { getLatestPlanToolCallId } from '../../../../../../apps/desktop/src/renderer/src/utils/tool/planToolBlock.utils'

function toolBlock(toolCallId: string, toolName: string): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId,
    toolName,
    args: {},
    result: {},
    isRunning: false,
  }
}

function toolSegment(block: ToolCallBlock): MessageRenderSegment {
  return {
    kind: 'segment',
    key: `tool:${block.toolCallId}`,
    segment: { kind: 'block', key: `tool:${block.toolCallId}`, block },
  }
}

function activitySegment(block: ToolCallBlock): MessageRenderSegment {
  return {
    kind: 'activity-group',
    key: `activity:${block.toolCallId}`,
    blocks: [block],
    segments: [{ kind: 'block', key: `tool:${block.toolCallId}`, block }],
  }
}

void describe('plan transcript presentation', () => {
  void test('keeps an already landed plan visible while only hiding the active dock snapshot', () => {
    const landedPlan = toolBlock('plan-landed', 'update_plan')
    const activePlan = toolBlock('plan-active', 'update_plan')
    const historicalMessage: ChatMessage = {
      id: 'historical-plan-message',
      role: 'assistant',
      timestamp: 1,
      blocks: [landedPlan],
    }
    const currentMessage: ChatMessage = {
      id: 'current-plan-message',
      role: 'assistant',
      timestamp: 2,
      blocks: [landedPlan, activePlan],
    }

    assert.deepEqual(
      getVisibleMessageBlocks(historicalMessage, true, {
        hiddenPlanToolCallId: activePlan.toolCallId,
      }),
      [landedPlan]
    )
    assert.deepEqual(
      getVisibleMessageBlocks(currentMessage, true, {
        hiddenPlanToolCallId: activePlan.toolCallId,
      }),
      [landedPlan]
    )
    assert.equal(getLatestPlanToolCallId(currentMessage.blocks), activePlan.toolCallId)
    assert.equal(getLatestPlanToolCallId(historicalMessage.blocks), landedPlan.toolCallId)
  })

  void test('extracts the final plan below one processed group without splitting tool activity', () => {
    const firstActivity = toolBlock('read-1', 'read_file')
    const finalPlan = toolBlock('plan-final', 'update_plan')
    const secondActivity = toolBlock('write-1', 'write_file')
    const summary: MessageRenderSegment = {
      kind: 'segment',
      key: 'text:summary',
      segment: { kind: 'block', key: 'text:summary', block: { type: 'text', text: '完成。' } },
    }
    const segments = [
      activitySegment(firstActivity),
      toolSegment(finalPlan),
      activitySegment(secondActivity),
      summary,
    ]

    const partition = partitionProcessedActivitySummarySegments(segments, 3)

    assert.deepEqual(
      partition.processedSegments.map((segment) => segment.key),
      ['activity:read-1', 'activity:write-1']
    )
    assert.deepEqual(
      partition.outsideSegments.map((segment) => segment.key),
      ['tool:plan-final']
    )
    assert.deepEqual(
      partition.trailingSegments.map((segment) => segment.key),
      ['text:summary']
    )
  })
})
