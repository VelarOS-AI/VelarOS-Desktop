import { describe, expect, test } from 'bun:test'
import '../../../packages/core/src/extensions'

import type { ContentBlock } from '../../../packages/core/src/types'
import {
  buildMessageRenderSegments,
  getProcessedActivitySummaryBoundaryIndex,
} from '../../renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import { buildToolRenderSegments } from '../../renderer/src/utils/tool/toolCallRenderGrouping.utils'

function makeToolCallBlock(id: string): Extract<ContentBlock, { type: 'tool-call' }> {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName: 'read_file',
    args: {},
    result: { ok: true },
    isRunning: false,
    startedAt: 100,
    finishedAt: 200,
  }
}

const finalTextBlock: Extract<ContentBlock, { type: 'text' }> = {
  type: 'text',
  text: '完成。',
}

const memorySaveCardBlock: Extract<ContentBlock, { type: 'memory-save-card' }> = {
  type: 'memory-save-card',
  jobId: 'memory-job-1',
  trigger: 'model',
  savedAt: 300,
  memory: {
    id: 'memory-1',
    kind: 'session',
    title: '保存的记忆',
    summary: '保存了本轮上下文。',
    source: {
      sessionId: 'session-1',
      messageId: 'assistant-1',
    },
    tags: [],
    updatedAt: 300,
  },
}

describe('message bubble render model', () => {
  test('keeps the processed activity boundary when a memory save card is appended after final text', () => {
    const segments = buildMessageRenderSegments(
      buildToolRenderSegments([makeToolCallBlock('tool-1'), finalTextBlock, memorySaveCardBlock])
    )

    expect(segments.map((segment) => segment.kind)).toEqual([
      'activity-group',
      'segment',
      'segment',
    ])
    expect(getProcessedActivitySummaryBoundaryIndex(segments)).toBe(1)
  })
})
