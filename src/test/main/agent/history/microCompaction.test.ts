/**
 * @test-meta
 * title: History Micro Compaction
 * summary: 主进程 · Agent：验证 conversation 级 micro-compact 与超大 user 正文安全阀。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  enforceConversationScopedToolResultBudget,
  enforceOversizedUserTextSafetyValve,
  sanitizeModelHistory,
} from '@velaros/agent-runtime'

function createToolResultMessage(
  toolCallId: string,
  value: string,
  outputType: 'text' | 'error-text' = 'text'
): ModelMessage {
  return {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId,
        toolName: 'tool_find',
        output: { type: outputType, value },
      },
    ],
  }
}

test('enforceConversationScopedToolResultBudget keeps recent tool results per conversation', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'turn-1' },
    ...Array.from({ length: 8 }, (_, index) =>
      createToolResultMessage(`call_${index + 1}`, `payload-${index + 1}-${'x'.repeat(200)}`)
    ),
    { role: 'user', content: 'turn-2' },
    createToolResultMessage('call_recent', `payload-recent-${'y'.repeat(200)}`),
  ]

  const result = enforceConversationScopedToolResultBudget(history, 2)
  assert.ok(result.compactedCount >= 6)

  const firstToolMessage = result.history[1]
  assert.equal(firstToolMessage.role, 'tool')
  assert.ok(Array.isArray(firstToolMessage.content))
  const firstPart = firstToolMessage.content[0] as { output: { value: string } }
  const parsed = JSON.parse(firstPart.output.value)
  assert.equal(parsed.__contextRef, 'micro-compacted-tool-result')
  assert.equal(parsed.retrieval.tool, 'recall_context')
  assert.deepEqual(parsed.retrieval.args, {
    ref: 'call_1',
    refKind: 'tool-payload',
    reason: 'need full historical tool result',
    maxChars: 8_000,
  })

  const recentPart = (result.history.at(-1) as { content: Array<{ output: { value: string } }> })
    .content[0]
  assert.ok(recentPart.output.value.includes('payload-recent'))
})

test('enforceConversationScopedToolResultBudget keeps error tool results visible', () => {
  const errorValue = `error: build failed\n${'diagnostic '.repeat(120)}`
  const history: ModelMessage[] = [
    { role: 'user', content: 'turn-1' },
    createToolResultMessage('call_error', errorValue, 'error-text'),
    ...Array.from({ length: 4 }, (_, index) =>
      createToolResultMessage(`call_${index + 1}`, `payload-${index + 1}-${'x'.repeat(200)}`)
    ),
  ]

  const result = enforceConversationScopedToolResultBudget(history, 1)
  assert.ok(result.compactedCount > 0)

  const errorPart = (result.history[1] as { content: Array<{ output: { value: string } }> })
    .content[0]
  assert.equal(errorPart.output.value, errorValue)

  const compactedSuccess = (result.history[2] as { content: Array<{ output: { value: string } }> })
    .content[0]
  const parsed = JSON.parse(compactedSuccess.output.value)
  assert.equal(parsed.__contextRef, 'micro-compacted-tool-result')
})

test('enforceOversizedUserTextSafetyValve truncates giant user messages', () => {
  const history: ModelMessage[] = [{ role: 'user', content: 'x'.repeat(60_000) }]

  const result = enforceOversizedUserTextSafetyValve(history, 10_000)
  assert.equal(result.truncatedCount, 1)
  assert.ok(isString(result.history[0]?.content))
  assert.ok((result.history[0]?.content as string).includes('originalLength=60000'))
  assert.ok((result.history[0]?.content as string).length < 60_000)
})

test('sanitizeModelHistory applies micro-compact and user text safety valve', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'u'.repeat(60_000) },
    ...Array.from({ length: 10 }, (_, index) =>
      createToolResultMessage(`call_${index}`, `{"rows":"${'z'.repeat(300)}"}`)
    ),
  ]

  const result = sanitizeModelHistory(history)
  assert.ok(result.changedMessages > 0)

  const userContent = result.history[0]?.content
  assert.ok(isString(userContent))
  assert.ok(userContent.includes('originalLength=60000'))
})
