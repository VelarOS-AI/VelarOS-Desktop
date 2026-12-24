import { type ConversationCommandOutputProjection } from '@velaros-ai/host-runtime/ConversationContracts'
import { isConversationCommandOutputProjection } from '@velaros-ai/host-runtime/ConversationGuards'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ActTurnTrace } from '@velaros-ai/velaros/contracts'

import { ConversationCommandOutputMaxChars } from '@velaros-ai/host-runtime/ConversationContracts'
import { ConversationCommandOutputBoard } from '@velaros-ai/host-runtime/ConversationCommandOutput'

const Execution = '11111111-1111-4111-8111-111111111111'

type Invocation = ActTurnTrace['invocations'][number]

function invocation(index: number, status: Invocation['summary']['status']): Invocation {
  return {
    id: `${Execution}:${index}`,
    executionId: Execution,
    chars: 0,
    body: '',
    truncated: false,
    summary: {
      moduleId: 'velaros:shell',
      operation: 'run',
      status,
      effect: 'committed',
      input: '{}',
      output: '',
      inputTruncated: false,
      outputTruncated: false,
    },
  }
}

function trace(invocations: Invocation[]): ActTurnTrace {
  return {
    sessionId: 's',
    turnId: 'turn-1',
    runId: 'run-1',
    turn: 0,
    repair: 0,
    timing: { observationMs: null, contextMs: null, modelMs: null, firstTextMs: null },
    modelAccounting: {
      status: 'unknown',
      outcome: null,
      finishReason: null,
      error: null,
      usage: {
        coverage: 'unknown',
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
      },
    },
    request: {
      ref: { sessionId: 's', id: 'r0' },
      sequence: 0,
      title: 'model-request',
      chars: 2,
      body: '{}',
      truncated: false,
      sources: [],
    },
    requestSummary: null,
    response: null,
    decision: null,
    records: [],
    executions: [],
    observation: { registration: null, run: null },
    agents: [],
    invocations,
    nextTurnId: null,
    snapshotVersion: 1,
    gaps: [],
  }
}

function write(board: ConversationCommandOutputBoard, index: number, text: string): void {
  board.write({
    sessionId: 's',
    executionId: Execution,
    invocationId: `${Execution}:${index}`,
    text,
  })
}

void test('output waits for its script card, then goes out as plain text of the running call', () => {
  const emitted: ConversationCommandOutputProjection[] = []
  let card: Nullable<string> = null
  const board = new ConversationCommandOutputBoard(
    (payload) => emitted.push(payload),
    () => card
  )

  write(board, 1, '\u001b[32mresolving\u001b[0m\n10%\r55%')
  board.settle(trace([invocation(1, 'pending')]))
  assert.deepEqual(emitted, [])

  card = 'script-card'
  write(board, 1, '\r100%\n')
  board.settle(trace([invocation(1, 'pending')]))
  assert.deepEqual(emitted, [{ id: 'script-card', text: 'resolving\n100%\n' }])

  // 同一段执行换了一次调用：从头记；上一次调用有了结果不影响这一次。
  write(board, 2, 'test 1/3\n')
  board.settle(trace([invocation(1, 'succeeded'), invocation(2, 'pending')]))
  assert.deepEqual(emitted.at(-1), { id: 'script-card', text: 'test 1/3\n' })

  // 这一次也有了结果：清掉；收尾时没有挂着的就不再发。
  board.settle(trace([invocation(1, 'succeeded'), invocation(2, 'failed')]))
  assert.deepEqual(emitted.at(-1), { id: 'script-card', text: '' })
  const count = emitted.length
  board.close()
  write(board, 3, 'late\n')
  assert.equal(emitted.length, count)
})

void test('closing the run clears output still on a card, and new chunks flush on their own', async () => {
  const emitted: ConversationCommandOutputProjection[] = []
  const board = new ConversationCommandOutputBoard(
    (payload) => emitted.push(payload),
    () => 'script-card'
  )

  write(board, 1, 'building\n')
  await new Promise((resolve) => setTimeout(resolve, 260))
  assert.deepEqual(emitted, [{ id: 'script-card', text: 'building\n' }])

  board.close()
  assert.deepEqual(emitted.at(-1), { id: 'script-card', text: '' })
})

void test('command output accepts the host preview limit and rejects longer notices', () => {
  const text = 'a'.repeat(ConversationCommandOutputMaxChars)
  assert.ok(isConversationCommandOutputProjection({ id: Execution, text }))
  assert.equal(isConversationCommandOutputProjection({ id: Execution, text: text + '!' }), false)
})
