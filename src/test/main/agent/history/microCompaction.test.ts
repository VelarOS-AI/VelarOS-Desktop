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
  buildToolPayloadRefsForProviderMessages,
  enforceConversationScopedToolResultBudget,
  enforceOversizedUserTextSafetyValve,
  InMemoryContextPayloadStore,
  sanitizeModelHistory,
} from '@velaros/agent-runtime'

function createToolResultMessage(
  toolCallId: string,
  value: string,
  outputType: 'text' | 'error-text' = 'text',
  toolName = 'tool_find'
): ModelMessage {
  return {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId,
        toolName,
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

function readToolResultValue(history: ModelMessage[], index: number): string {
  const message = history[index] as { content: Array<{ output: { value: string } }> }
  return message.content[0].output.value
}

function isMicroCompactedValue(value: string): boolean {
  try {
    return JSON.parse(value).__contextRef === 'micro-compacted-tool-result'
  } catch {
    return false
  }
}

test('distill_context 消化边界立即折叠边界前的工具结果并保护蒸馏便签', () => {
  const distillValue = JSON.stringify({
    distilled: true,
    facts: ['折叠逻辑在 microCompaction.ts:169'],
    note: '开始实现常驻注册',
  })
  const history: ModelMessage[] = [
    { role: 'user', content: 'turn-1' },
    // 边界前 3 条读取结果：即使在 keep 窗口内也应立即折叠。
    createToolResultMessage('call_read_1', `read-1-${'x'.repeat(200)}`),
    createToolResultMessage('call_read_2', `read-2-${'x'.repeat(200)}`),
    createToolResultMessage('call_fail', 'error: not found', 'error-text'),
    createToolResultMessage('call_distill', distillValue, 'text', 'distill_context'),
    // 边界后 2 条：受 keep 窗口正常保护。
    createToolResultMessage('call_after_1', `after-1-${'y'.repeat(200)}`),
    createToolResultMessage('call_after_2', `after-2-${'y'.repeat(200)}`),
  ]

  const result = enforceConversationScopedToolResultBudget(history, 6)

  // 边界前的成功结果被折叠（哪怕总数远小于 keep=6）。
  assert.ok(isMicroCompactedValue(readToolResultValue(result.history, 1)))
  assert.ok(isMicroCompactedValue(readToolResultValue(result.history, 2)))
  // 失败结果仍保持可见。
  assert.equal(readToolResultValue(result.history, 3), 'error: not found')
  // 蒸馏便签全文保留。
  assert.equal(readToolResultValue(result.history, 4), distillValue)
  // 边界后的结果不受影响。
  assert.ok(readToolResultValue(result.history, 5).includes('after-1'))
  assert.ok(readToolResultValue(result.history, 6).includes('after-2'))
})

test('多次 distill 时旧便签仍受保护且边界取最后一次', () => {
  const firstDistill = JSON.stringify({ distilled: true, facts: ['fact-1'] })
  const secondDistill = JSON.stringify({ distilled: true, facts: ['fact-2'] })
  const history: ModelMessage[] = [
    { role: 'user', content: 'turn-1' },
    createToolResultMessage('call_distill_1', firstDistill, 'text', 'distill_context'),
    createToolResultMessage('call_mid', `mid-${'x'.repeat(200)}`),
    createToolResultMessage('call_distill_2', secondDistill, 'text', 'distill_context'),
    createToolResultMessage('call_after', `after-${'y'.repeat(200)}`),
  ]

  const result = enforceConversationScopedToolResultBudget(history, 6)

  assert.equal(readToolResultValue(result.history, 1), firstDistill)
  assert.ok(isMicroCompactedValue(readToolResultValue(result.history, 2)))
  assert.equal(readToolResultValue(result.history, 3), secondDistill)
  assert.ok(readToolResultValue(result.history, 4).includes('after-'))
})

test('没有 distill 时 keep 窗口行为保持不变', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'turn-1' },
    createToolResultMessage('call_1', `payload-1-${'x'.repeat(200)}`),
    createToolResultMessage('call_2', `payload-2-${'x'.repeat(200)}`),
  ]

  const result = enforceConversationScopedToolResultBudget(history, 6)
  assert.equal(result.compactedCount, 0)
  assert.equal(result.changedMessages, 0)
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

test('sanitizeModelHistory preserves aggregate budgeted tool results through payload refs', async () => {
  const store = new InMemoryContextPayloadStore()
  const originalPayload = `{"rows":"old-0-${'x'.repeat(7_400)}"}`
  const history: ModelMessage[] = [
    ...Array.from({ length: 40 }, (_item, index) =>
      createToolResultMessage(
        `call_old_${index}`,
        index === 0 ? originalPayload : `{"rows":"old-${index}-${'x'.repeat(7_400)}"}`
      )
    ),
    ...Array.from({ length: 20 }, (_item, index) =>
      createToolResultMessage(`call_recent_${index}`, `{"ok":${index}}`)
    ),
  ]
  const refs = await buildToolPayloadRefsForProviderMessages({
    sessionId: 'session-aggregate',
    messages: history,
    store,
  })
  const storedPayloadRef = refs.call_old_0
  assert.ok(storedPayloadRef)

  const result = sanitizeModelHistory(history, {
    skipConversationScopedToolCompaction: true,
    skipOversizedUserTextSafetyValve: true,
    toolResultPayloadRefs: refs,
  } as any)

  assert.ok(result.toolResultsTruncated >= 1)
  const toolMessage = result.history[0] as { content: Array<{ output: { value: string } }> }
  const parsed = JSON.parse(toolMessage.content[0]!.output.value)
  assert.equal(parsed.__truncated, undefined)
  assert.equal(parsed.__contextRef, 'tool-payload-ref')
  assert.equal(parsed.payloadRef, storedPayloadRef)
  assert.deepEqual(parsed.retrieval, {
    tool: 'recall_context',
    args: {
      ref: storedPayloadRef,
      refKind: 'payload-ref',
      reason: 'need full historical tool result',
      maxChars: 8_000,
    },
  })

  const records = await store.listForSession('session-aggregate')
  const stored = records.find((record) => record.payloadRef === storedPayloadRef)
  assert.equal(stored?.serializedResult, originalPayload)
})
