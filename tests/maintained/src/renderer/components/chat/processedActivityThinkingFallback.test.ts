import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  getProcessedActivitySummaryBoundaryIndex,
  partitionProcessedActivitySummarySegments,
  shouldUseProcessedActivitySummaryBoundary,
  type MessageRenderSegment,
} from '../../../../../../apps/desktop/src/renderer/src/components/chat/conversation/models/messageBubbleRenderModel'

function textSegment(key: string, text: string): MessageRenderSegment {
  return {
    kind: 'segment',
    key,
    segment: { kind: 'block', key, block: { type: 'text', text } },
  }
}

function thinkingSegment(key: string, text: string): MessageRenderSegment {
  return {
    kind: 'segment',
    key,
    segment: { kind: 'block', key, block: { type: 'thinking', text } },
  }
}

void describe('processed activity trailing thinking fallback', () => {
  void test('only enables the fallback after the run has fully completed', () => {
    assert.equal(
      shouldUseProcessedActivitySummaryBoundary({
        isStreaming: true,
        runMarker: { status: 'completed', turnKind: 'assistant' },
      }),
      false
    )
    assert.equal(
      shouldUseProcessedActivitySummaryBoundary({
        isStreaming: false,
        runMarker: { status: 'running', turnKind: 'assistant' },
      }),
      false
    )
    assert.equal(
      shouldUseProcessedActivitySummaryBoundary({
        isStreaming: false,
        runMarker: { status: 'completed', turnKind: 'assistant' },
      }),
      true
    )
  })

  void test('moves thinking leaked below the final response back into processed activity', () => {
    const earlierThinking = thinkingSegment('thinking:earlier', '先检查已有结果。')
    const summary = textSegment('text:summary', '结论：验证通过。')
    const leakedThinking = thinkingSegment('thinking:leaked', '补完刚才被中断的总结。')
    const segments = [earlierThinking, summary, leakedThinking]

    const boundary = getProcessedActivitySummaryBoundaryIndex(segments)
    const partition = partitionProcessedActivitySummarySegments(segments, boundary)

    assert.equal(boundary, 1)
    assert.deepEqual(
      partition.processedSegments.map((segment) => segment.key),
      ['thinking:earlier', 'thinking:leaked']
    )
    assert.deepEqual(
      partition.trailingSegments.map((segment) => segment.key),
      ['text:summary']
    )
  })

  void test('creates the same processed fallback when the leaked thinking is the only activity', () => {
    const summary = textSegment('text:summary', '已完成。')
    const leakedThinking = thinkingSegment('thinking:leaked', '迟到的思考过程。')
    const segments = [summary, leakedThinking]

    const boundary = getProcessedActivitySummaryBoundaryIndex(segments)
    const partition = partitionProcessedActivitySummarySegments(segments, boundary)

    assert.equal(boundary, 0)
    assert.deepEqual(
      partition.processedSegments.map((segment) => segment.key),
      ['thinking:leaked']
    )
    assert.deepEqual(
      partition.trailingSegments.map((segment) => segment.key),
      ['text:summary']
    )
  })
})
