/**
 * @test-meta
 * title: 模型输出截断自动续写
 * summary: 长度或重复保护截断会进入续写，内容过滤等结束原因不会被自动绕过。
 * area: packages
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

const packagePath = new URL('../../../../packages/agent-runtime/dist/index.js', import.meta.url)

function finishDiagnostic(normalizedFinishReason) {
  return {
    code: 'provider-finish-reason',
    message: 'provider stopped',
    details: {
      finishReason: normalizedFinishReason,
      normalizedFinishReason,
      finishReasons: [normalizedFinishReason],
      rawFinishReasons: [],
    },
  }
}

test('length and repetition truncation are recoverable', async () => {
  const { isRecoverableOutputTruncationDiagnostic } = await import(packagePath.href)

  assert.equal(isRecoverableOutputTruncationDiagnostic(finishDiagnostic('length')), true)
  assert.equal(
    isRecoverableOutputTruncationDiagnostic(finishDiagnostic('repetition_truncation')),
    true
  )
  assert.equal(isRecoverableOutputTruncationDiagnostic(finishDiagnostic('content_filter')), false)
})

test('truncation recovery uses a dedicated error and continuation prompt', async () => {
  const {
    buildOutputTruncationContinuationPrompt,
    createOutputTruncationError,
    isOutputTruncationError,
  } = await import(packagePath.href)
  const error = createOutputTruncationError(finishDiagnostic('length'), {
    model: 'test-model',
    turn: 3,
  })
  const prompt = buildOutputTruncationContinuationPrompt(true)

  assert.equal(error.code, 'MODEL_OUTPUT_TRUNCATED')
  assert.equal(isOutputTruncationError(error), true)
  assert.equal(error.context.source, 'stream-output-truncated')
  assert.match(prompt, /Continue exactly from the cutoff point/u)
  assert.match(prompt, /without repeating/u)
})

test('stream consumer preserves partial text when provider finishes by length', async () => {
  const { StreamConsumer } = await import(packagePath.href)
  const consumer = new StreamConsumer({})
  const textDeltas = []
  let interruptedPartial = null
  const fullStream = {
    async *[Symbol.asyncIterator]() {
      yield { type: 'text-delta', id: 'text-1', text: '已经输出的前半段' }
      yield {
        type: 'finish',
        finishReason: 'other',
        rawFinishReason: 'max_tokens',
        totalUsage: { outputTokens: 4096 },
      }
    },
  }

  await assert.rejects(
    consumer.consumeAssistantStream(
      fullStream,
      {
        turn: 1,
        hasToolUse: false,
        accumulatedText: '',
        hasVisibleOutput: false,
      },
      {
        abortSignal: new AbortController().signal,
        executor: { enqueue: () => undefined },
        events: {
          emitReasoningDelta: () => undefined,
          emitTextDelta: (text) => textDeltas.push(text),
          emitToolStart: () => undefined,
        },
        model: 'test-model',
        onInterruptedPartial: (partial) => {
          interruptedPartial = partial
        },
      }
    ),
    (error) => error?.code === 'MODEL_OUTPUT_TRUNCATED'
  )

  assert.deepEqual(textDeltas, ['已经输出的前半段'])
  assert.deepEqual(interruptedPartial?.assistantContent, [
    { type: 'text', text: '已经输出的前半段' },
  ])
  assert.equal(interruptedPartial?.hasPendingToolCalls, false)
})
